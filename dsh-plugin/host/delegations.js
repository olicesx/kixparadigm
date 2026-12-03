// 派发 → 子代理的对应：父会话放行一次委派时登记，子代理创建时按先后取用。
//
// 宿主的 agent/created 只给出父会话 id，不给发起它的 callId，所以用每个父会话的
// 先进先出队列。委派工具返回时按 callId 清掉没被取用的登记（创建前就失败的派发），
// 队列不会错位累积。

'use strict'

const { depthOf } = require('./tiers.js')

/** 直呼的委派工具。经 kix_capability_call 的派发其内层会再过一遍工具管线，只在内层计一次。 */
function isDelegation(exec) {
  return /^subagent(?:_|$)/.test(String((exec && exec.name) || ''))
}

/**
 * @param {object} ctx - 插件 ctx（preset scope）
 * @param {(args: object) => unknown} project - 从调用参数派生要带给子代理的值（不存原文）
 * @param {(agent: object, value: unknown) => unknown} onCreated - 新建子代理时回调；可返回 Promise
 */
function trackDelegations(ctx, project, onCreated) {
  const pending = new Map() // parentId -> { callId, value }[]

  const discard = (parentId, callId) => {
    const rest = (pending.get(parentId) || []).filter((entry) => entry.callId !== callId)
    if (rest.length === 0) pending.delete(parentId)
    else pending.set(parentId, rest)
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (isDelegation(exec) && exec.agent && decision && decision.kind === 'allow') {
      const entry = { callId: exec.callId, value: project(exec.arguments || {}) }
      pending.set(exec.agent.id, [...(pending.get(exec.agent.id) || []), entry])
    }
    return decision
  })
  ctx.on('tools/post-execute', async (exec, _result, next) => {
    if (isDelegation(exec) && exec.agent) discard(exec.agent.id, exec.callId)
    return next()
  })
  ctx.on('agent/created', ({ agent, source, signal }) => {
    if (source !== 'startup' || depthOf(agent) < 1) return undefined
    const parentId = agent.session.header.parentSession
    const [entry] = pending.get(parentId) || []
    if (entry !== undefined) discard(parentId, entry.callId)
    return onCreated(agent, entry && entry.value, signal)
  })
}

module.exports = { trackDelegations, isDelegation }
