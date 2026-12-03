// 子代理档位表：一个委派工具行 = 一个档位。
//
// 为什么用 maxTokens 识别档位：子代理创建时，宿主只把 agentOptions 带进
// 子会话（工具名、行配置都不带）。kix 原作已经用预算帽区分 lite（<=8192）与
// thinker（>=98K），这里把同一约定补全：每行的帽互不相同，帽本身就是档位标识。
// 同量级档位只差 1 token，预算语义不变。
//
// 冷恢复：宿主有意不恢复上一次激活的 maxTokens，因此恢复出来的子代理改读它
// 自己日志里的首个 request/header（首个请求带着当时的帽，持久化）。
//
// 不用「每个角色一个 agent preset」：那会在模式选择器里多出一排只供内部
// 派发的条目，而且子代理会挂到另一份插件实例上，review epoch 等父子共享
// 状态随之断开。

'use strict'

/** 编排与交互工具：子代理不该有的面（原作 tool-subagent 行的 toolFilter.deny）。 */
const ORCHESTRATION_TOOLS = Object.freeze([
  'exit_plan_mode', 'ask_user_question', 'workflow',
  'create_goal', 'update_goal', 'get_goal',
  'subagent', 'subagent_cross', 'subagent_thinker', 'subagent_vision', 'subagent_fork',
  'subagent_reviewer', 'subagent_qa', 'subagent_dev', 'list_subagent_models',
  // wait_agent 保留：depth-1 子代理可派 lite 取证，需要等它的结果。
  'interrupt_agent', 'send_message', 'list_agents',
  'kix_tool_activate', 'kix_tool_deactivate',
])

const LITE_SHELL = process.platform === 'win32' ? 'pwsh' : 'bash'

/**
 * key = 委派工具名。
 *   maxTokens  预算帽，同时是档位标识
 *   route      需要 kix-route 解析路由的档位
 *   deny/allow 该档子代理的工具面裁剪
 *   inherits   继承父会话上下文（fork）：不改工具面与 persona，保住前缀缓存
 */
const TIERS = Object.freeze({
  subagent: { maxTokens: 65536, deny: ORCHESTRATION_TOOLS },
  subagent_fork: { maxTokens: 65535, inherits: true },
  subagent_reviewer: { maxTokens: 65534, deny: ORCHESTRATION_TOOLS },
  subagent_qa: { maxTokens: 65533, deny: ORCHESTRATION_TOOLS },
  subagent_dev: { maxTokens: 65532, deny: ORCHESTRATION_TOOLS },
  subagent_cross: { maxTokens: 65531, deny: ORCHESTRATION_TOOLS, route: 'cross' },
  subagent_thinker: { maxTokens: 131072, deny: ORCHESTRATION_TOOLS, route: 'thinker' },
  subagent_lite: { maxTokens: 8192, allow: ['read', 'grep', 'glob', LITE_SHELL] },
  subagent_vision: { maxTokens: 4096, deny: ORCHESTRATION_TOOLS, route: 'vision' },
})

const TIER_BY_BUDGET = new Map(Object.entries(TIERS).map(([name, tier]) => [tier.maxTokens, { name, ...tier }]))

/** 委派深度：运行时标记与持久化 header 取大（与宿主 delegationDepthOf 同口径）。 */
function depthOf(agent) {
  const runtime = Number(agent && agent.options && agent.options.subagentDepth) || 0
  const header = Number(agent && agent.session && agent.session.header && agent.session.header.delegationDepth) || 0
  return Math.max(runtime, header)
}

/** 会话自有日志里首个请求的输出帽（不含继承自父会话的前缀）。 */
function recordedBudget(session) {
  const first = session.ownEvents().find((event) => event.type === 'request/header')
  return first === undefined ? undefined : first.data.header.config.maxTokens
}

const recorded = new WeakMap() // 恢复出来的 agent -> 帽；日志只增，首个请求不变

/** 子代理所属档位；根会话与非 kix 委派（如 workflow 的 worker）→ undefined。 */
function tierOf(agent) {
  if (depthOf(agent) < 1) return undefined
  let budget = agent.options && agent.options.maxTokens
  if (budget === undefined) {
    if (!recorded.has(agent)) {
      const found = recordedBudget(agent.session)
      if (found === undefined) return undefined
      recorded.set(agent, found)
    }
    budget = recorded.get(agent)
  }
  return TIER_BY_BUDGET.get(budget)
}

module.exports = { TIERS, ORCHESTRATION_TOOLS, depthOf, tierOf }
