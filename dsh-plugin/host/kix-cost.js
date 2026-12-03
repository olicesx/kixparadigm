// kix-cost 的宿主移植：编排 guard + 子代理思考强度。
//
// 原实现在 agent/request 里改 reasoningEffort。0.2.2 起该瀑布不得改
// provider/model/effort（宿主抛错，整轮失败），改用官方入口
// agent.model.select()，时机 = agent/created（首步选型之前）。
// 判档规则（预算分层 + 复杂度分类）原样复用 vendored 纯函数。

'use strict'

const { __internals: cost } = require('../plugins/kix-cost.js')
const { trackDelegations } = require('./delegations.js')
const { depthOf, tierOf } = require('./tiers.js')

/** 按路由能力校验后的 effort；能力表缺失或不含该档 → undefined（交给适配器默认）。 */
async function supportedEffort(llm, provider, model, wanted, signal) {
  if (wanted === undefined) return undefined
  try {
    const efforts = cost.effortIdsOf(await llm.resolveModelInfo(provider, model, signal))
    return efforts.includes(wanted) ? wanted : undefined
  } catch {
    return undefined
  }
}

module.exports = {
  name: 'kix-cost',
  inject: ['tools'],
  apply(ctx, config) {
    const effortVendor = (config && typeof config.effortVendor === 'string' && config.effortVendor) || cost.DEFAULT_EFFORT_VENDOR

    ctx.tools.guard((exec) => {
      const agent = exec && exec.agent
      if (agent === undefined) return undefined
      return cost.isChildOrchestrationCall(exec.name, { subagentDepth: depthOf(agent) }, exec.arguments)
        ? cost.CHILD_ORCHESTRATION_DENY_REASON
        : undefined
    })

    // 父会话派发时按 prompt 判复杂度，子代理创建时取用；只存派生结论，不存 prompt。
    const classify = (args) => (typeof args.prompt === 'string' ? cost.classifyComplexity(args.prompt) : undefined)
    trackDelegations(ctx, classify, async (agent, profile, signal) => {
      const tier = tierOf(agent)
      if (tier !== undefined && tier.route !== undefined) return // 路由档由 kix-route 一并定 effort
      const selection = agent.model.current()
      const llm = ctx.get('llm')
      if (selection === undefined || llm === undefined) return
      let efforts
      try {
        efforts = cost.effortIdsOf(await llm.resolveModelInfo(selection.provider, selection.model, signal))
      } catch {
        return // 能力未知：不改 effort
      }
      const wanted = cost.adaptiveEffort(profile, selection.provider, agent.options.maxTokens, efforts, effortVendor)
      if (wanted === undefined || wanted === selection.reasoningEffort || !efforts.includes(wanted)) return
      agent.model.select({ provider: selection.provider, model: selection.model, reasoningEffort: wanted })
    })
  },
}

module.exports.__internals = { supportedEffort }
