// kix-route 的宿主移植：档位路由 + provider 熔断。
//
// 原实现：行里钉哨兵模型名 kix-route:<tier>，再在 agent/request 里改写路由。
// 两处都被新宿主堵死——哨兵过不了派发前的路由校验（严格适配器报
// UNKNOWN_MODEL，原作靠给宿主打补丁绕过），agent/request 也不得再改 provider/model。
//
// 现实现：不用哨兵、不打补丁。行只带预算帽（见 tiers.js），子代理创建时
// （agent/created，首步之前、被宿主 await）按实时目录解析路由并
// agent.model.select()。档位核心能力缺失时抛错 → 子代理创建失败，原因随
// 工具结果回到父模型（角色不可用比假独立性好）。
//
// failover：一步之内的路由已冻结，不能原地换厂商重试。改为熔断失败 provider、
// 给该子代理选好下一条健康路由，并把「可 send_message 续话」告知父线程。

'use strict'

const { __internals: route } = require('../plugins/kix-route.js')
const { __internals: cost } = require('../plugins/kix-cost.js')
const { __internals: hostCost } = require('./kix-cost.js')
const { notice } = require('./compat.js')
const { depthOf, tierOf } = require('./tiers.js')

async function resolveTier(llm, tier, parentProvider, signal, prefs, isHealthy) {
  if (tier === 'cross') return route.resolveCrossRoute(llm, parentProvider, signal, prefs, isHealthy)
  if (tier === 'vision') return route.resolveVisionRoute(llm, signal, prefs, isHealthy)
  return route.resolveThinkerRoute(llm, signal, prefs, isHealthy)
}

function tierFailText(tier, parentProvider, llm) {
  const registered = route.registeredProviders(llm)
  if (tier === 'cross') return route.crossFailText(parentProvider, registered)
  if (tier === 'vision') return route.visionFailText(registered)
  return route.thinkerFailText()
}

/** 失败通知正文：vendored 文案去掉原地 failover 计数（新宿主不存在该动作）。 */
function failureText(incident, entry, healthy) {
  return route.availabilityFeedbackText(incident, entry, healthy, 0, 0)
    .replace(/[;；]?\s*cross 自动 failover 已用 0\/0 次。?/, '。')
}

module.exports = {
  name: 'kix-route',
  apply(ctx, config) {
    const prefs = route.mergePreferences(config)
    const health = route.createProviderHealthCache(config && config.providerCircuitTtlMs)
    const parentProviders = new WeakMap() // child agent -> 父厂商（cross 取反的输入）
    const notified = new WeakSet()

    ctx.on('agent/created', async ({ agent, source, signal }) => {
      if (source !== 'startup' || depthOf(agent) < 1) return
      const tier = tierOf(agent)
      const selection = agent.model.current()
      const llm = ctx.get('llm')
      if (selection === undefined || llm === undefined) return
      const wanted = tier && tier.route
      if (wanted === undefined && health.isHealthy(selection.provider)) return

      let hit
      try {
        hit = wanted === undefined
          ? await route.resolveFallbackRoute(llm, signal, prefs, health.isHealthy)
          : await resolveTier(llm, wanted, selection.provider, signal, prefs, health.isHealthy)
      } catch (error) {
        if (!error || error.probe !== true) throw error
        throw new Error(`kix-route: ${wanted || 'fallback'} 路由探测失败（模型目录暂不可达），请稍后重试。底层错误：${error.message}`)
      }
      if (hit === undefined && wanted === 'thinker' && health.isHealthy(selection.provider)) {
        // thinker 无同族路由：角色仍成立（大预算深思考），沿用父路由。
        ctx.logger?.warn?.('kix-route: thinker 未解析到 deepseek 系路由，沿用父会话路由')
        hit = { provider: selection.provider, model: selection.model }
      }
      if (hit === undefined) {
        throw new Error(wanted === undefined
          ? route.providerCircuitFailText(selection.provider, health, route.registeredProviders(llm))
          : tierFailText(wanted, selection.provider, llm))
      }
      if (wanted === 'cross') parentProviders.set(agent, selection.provider)
      const effort = await hostCost.supportedEffort(
        llm, hit.provider, hit.model, cost.decideEffort(hit.provider, agent.options.maxTokens), signal,
      )
      agent.model.select({
        provider: hit.provider,
        model: hit.model,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      })
    })

    // prepend：先于宿主 llm-retry 观察首轮可用性失败。
    ctx.on('agent/request-error', async (payload, next) => {
      try {
        const incident = route.availabilityIncidentOf(payload)
        if (incident === undefined) return next()
        const { agent } = incident
        const tier = tierOf(agent)
        const isCross = Boolean(tier && tier.route === 'cross')
        const isQuota = incident.failure.code === 'QUOTA' || incident.failure.status === 402
        if (!isCross && !isQuota) return next()

        const entry = health.markFailure(incident.provider, incident.failure)
        const llm = ctx.get('llm')
        let hop
        if (isCross && llm !== undefined) {
          try {
            hop = await route.resolveCrossRoute(llm, parentProviders.get(agent) ?? incident.provider, payload.signal, prefs, health.isHealthy)
          } catch (error) {
            ctx.logger?.warn?.(`kix-route: cross 备用路由探测失败：${error && error.message}`)
          }
        }
        if (hop !== undefined) agent.model.select({ provider: hop.provider, model: hop.model })
        if (!notified.has(agent)) {
          notified.add(agent)
          const parentId = agent.session.header.parentSession
          const parent = parentId === undefined ? undefined : ctx.get('agents')?.get(parentId)
          const healthy = llm === undefined ? [] : route.registeredProviders(llm)
            .filter((provider) => health.isHealthy(provider) && provider !== incident.provider)
          const resume = hop === undefined
            ? ''
            : ` 已为该子代理选定备用路由 ${hop.provider}/${hop.model}；若此视角仍是信息缺口，可 send_message 让它继续，或重新派发。`
          parent?.steer(notice('kix-route', failureText(incident, entry, healthy) + resume))
        }
        return undefined // 不重试同一失败路由
      } catch (error) {
        ctx.logger?.warn?.(`kix-route: 处理 provider 失败事件出错：${error && error.message}`)
        return next()
      }
    }, { prepend: true })
  },
}

module.exports.__internals = { failureText, resolveTier, tierFailText }
