// kix-members — 子代理成员的 persona 与工具面（替代 tool-subagent 行的 persona/toolFilter）。
//
// DSH 0.2.1 起 tool-subagent 拒绝 persona / toolFilter。宿主提供的 per-agent
// 初始化点是 agent/created：串行、被 await，所有监听器结束前子代理的首个输入
// 被扣住。这里在子代理自己的 scope 里登记 persona 段与工具限制——与宿主恢复
// 历史 descriptor 时做的登记同形（dsh-subagent applyChildOverrides），随子代理
// 释放。冷恢复同样触发 agent/created，因此续话的子代理保持原角色。
//
// 工具限制只是收窄「看得见」的面；真正的编排拒绝仍由 kix-cost 的 tools.guard
// 与宿主 maxDepth 承担。

'use strict'

const { listTools } = require('./compat.js')
const { tierOf, depthOf } = require('./tiers.js')

const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

/** 只保留该子代理当前真的能看到的名字：0.2.2 的 restrict 对未知名字抛错。 */
function visibleNames(tools, agent, names) {
  const visible = new Set(listTools(tools, agent).map((tool) => tool.name))
  return names.filter((name) => visible.has(name))
}

/** 该档子代理的 restrict 参数；无需裁剪 → undefined。 */
function restrictionFor(tools, agent, tier) {
  if (tier.allow) return { allow: visibleNames(tools, agent, tier.allow) }
  if (!tier.deny) return undefined
  // depth-1 可经 kix_capability_call 派 lite 取证，因此代理入口保留；
  // 直呼 subagent_lite 在 lite 被激活后仍可见，由 guard 判深度。
  const deny = visibleNames(tools, agent, tier.deny)
  return deny.length > 0 ? { deny } : undefined
}

module.exports = {
  name: 'kix-members',
  inject: ['tools'],
  apply(ctx, config) {
    const personas = (config && config.personas) || {}
    ctx.on('agent/created', async ({ agent }) => {
      if (depthOf(agent) < 1) return
      const tier = tierOf(agent)
      if (tier === undefined || tier.inherits) return
      const tools = agent.ctx.get('tools')
      const prompt = agent.ctx.get('systemPrompt')
      const persona = personas[tier.name]
      if (typeof persona === 'string' && persona !== '' && prompt !== undefined) {
        prompt.section({
          name: PERSONA_PREFIX_SECTION,
          order: prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
          text: persona,
        })
      }
      const restriction = tools === undefined ? undefined : restrictionFor(tools, agent, tier)
      if (restriction !== undefined) tools.restrict(restriction)
    })
  },
}

module.exports.__internals = { restrictionFor, visibleNames, PERSONA_PREFIX_SECTION }
