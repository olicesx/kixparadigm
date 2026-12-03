// 宿主适配层的单元测试：只测本包新增的逻辑，vendored 插件由上游 dsh/preset/plugins 的测试覆盖。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { listTools, executeOne } = require('../../dsh-plugin/dist/host/compat.js')
const { TIERS, tierOf, depthOf } = require('../../dsh-plugin/dist/host/tiers.js')
const members = require('../../dsh-plugin/dist/host/kix-members.js')
const cost = require('../../dsh-plugin/dist/host/kix-cost.js')
const route = require('../../dsh-plugin/dist/host/kix-route.js')
const { trackDelegations, isDelegation } = require('../../dsh-plugin/dist/host/delegations.js')
const probe = require('../../dsh-plugin/dist/host/kix-probe.js')

/** 最小 Cordis ctx：记录监听器，按注册序串行派发。 */
function fakeCtx(services = {}) {
  const listeners = new Map()
  return {
    tools: services.tools,
    logger: { info() {}, warn() {} },
    get: (name) => services[name],
    on(event, handler) { listeners.set(event, [...(listeners.get(event) || []), handler]) },
    effect() {},
    async emit(event, ...args) { for (const handler of listeners.get(event) || []) await handler(...args) },
    listeners,
  }
}

function fakeAgent({ id = 'child', parent = 'parent', depth = 1, maxTokens, selection, events = [], services = {} }) {
  let current = selection
  return {
    id,
    options: { maxTokens, subagentDepth: depth },
    session: { id, header: { parentSession: parent, delegationDepth: depth, origin: 'subagent' }, ownEvents: () => events },
    ctx: { get: (name) => services[name] },
    model: { current: () => current, select: (next) => { current = next } },
    steered: [],
    steer(message) { this.steered.push(message) },
  }
}

test('档位：每个委派工具的预算帽互不相同', () => {
  const caps = Object.values(TIERS).map((tier) => tier.maxTokens)
  assert.equal(new Set(caps).size, caps.length)
  // kix-cost 的原有判据仍成立
  assert.ok(TIERS.subagent_lite.maxTokens <= 8192)
  assert.ok(TIERS.subagent_thinker.maxTokens >= 98304)
})

test('tierOf：新建按运行时帽，冷恢复按首个请求头，根会话与未知帽不归档', () => {
  assert.equal(tierOf(fakeAgent({ maxTokens: 65534 })).name, 'subagent_reviewer')
  const header = (maxTokens) => ({ type: 'request/header', data: { header: { config: { maxTokens } } } })
  const resumed = fakeAgent({ events: [{ type: 'turn/start' }, header(65533), header(undefined)] })
  assert.equal(tierOf(resumed).name, 'subagent_qa')
  assert.equal(tierOf(fakeAgent({ events: [] })), undefined)
  assert.equal(tierOf(fakeAgent({ maxTokens: 12345 })), undefined)
  assert.equal(tierOf(fakeAgent({ depth: 0, maxTokens: 65534 })), undefined)
  assert.equal(depthOf({ options: {}, session: { header: { delegationDepth: 2 } } }), 2)
})

test('compat：两代 tools API', async () => {
  assert.deepEqual(listTools({ getAll: (scope) => [scope] }, 'a'), ['a'])
  assert.deepEqual(listTools({ schemas: (scope) => [scope] }, 'a'), ['a'])
  let input
  const deferred = []
  const tools = { async execute(batch) { input = batch; return { results: [{ result: { isError: false } }], additionalContexts: ['note'] } } }
  const result = await executeOne(tools, { name: 'read', arguments: { path: 'a' }, agent: 'agent' }, { deferContext: (context) => deferred.push(context) })
  assert.deepEqual(result, { isError: false })
  assert.deepEqual(deferred, ['note'])
  assert.equal(input.agent, 'agent')
  assert.equal(input.calls[0].type, 'tool-call')
  assert.deepEqual(JSON.parse(input.calls[0].arguments), { path: 'a' })
})

test('kix-members：persona 段与工具限制登记在子代理自己的 scope', async () => {
  const calls = { sections: [], restrictions: [] }
  const services = {
    tools: { getAll: () => ['read', 'bash', 'grep', 'glob', 'pwsh', 'subagent', 'workflow'].map((name) => ({ name })), restrict: (value) => calls.restrictions.push(value) },
    systemPrompt: { section: (value) => calls.sections.push(value), getSectionOrder: () => 0 },
  }
  const ctx = fakeCtx()
  members.apply(ctx, { personas: { subagent_reviewer: 'REVIEW', subagent_lite: 'LITE' } })
  await ctx.emit('agent/created', { agent: fakeAgent({ maxTokens: TIERS.subagent_reviewer.maxTokens, services }) })
  assert.equal(calls.sections[0].text, 'REVIEW')
  assert.equal(calls.sections[0].name, 'deployment:persona-prefix')
  assert.deepEqual(calls.restrictions[0], { deny: ['workflow', 'subagent'] }) // 只含可见的名字

  await ctx.emit('agent/created', { agent: fakeAgent({ maxTokens: TIERS.subagent_lite.maxTokens, services }) })
  assert.equal(calls.restrictions[1].allow.length, 4)

  await ctx.emit('agent/created', { agent: fakeAgent({ maxTokens: TIERS.subagent_fork.maxTokens, services }) })
  await ctx.emit('agent/created', { agent: fakeAgent({ depth: 0, services }) })
  assert.equal(calls.restrictions.length, 2, 'fork 与根会话不动')
})

const llmWith = (efforts, providers = ['deepseek-official', 'zai-x']) => ({
  listProviders: () => providers.map((id) => ({ id, name: id })),
  listModels: async (provider) => [{ provider, id: 'm', name: 'm', inputModalities: ['text'] }],
  resolveModelInfo: async () => ({ reasoning: { efforts: efforts.map((id) => ({ id })) } }),
})

test('kix-cost：按父会话派发的复杂度定 effort，只选模型支持的档', async () => {
  const guards = []
  const ctx = fakeCtx({ tools: { guard: (fn) => guards.push(fn) }, llm: llmWith(['off', 'high', 'max']) })
  cost.apply(ctx, {})
  const [preExecute] = ctx.listeners.get('tools/pre-execute')
  const dispatch = (prompt) => preExecute({ name: 'subagent', agent: { id: 'parent' }, arguments: { prompt } }, async () => ({ kind: 'allow' }))
  await dispatch('架构 根因 端到端分析')
  await dispatch('普通任务：实现功能')
  const deep = fakeAgent({ maxTokens: 65536, selection: { provider: 'deepseek-official', model: 'm' } })
  const plain = fakeAgent({ maxTokens: 65536, selection: { provider: 'deepseek-official', model: 'm' } })
  await ctx.emit('agent/created', { agent: deep, source: 'startup' })
  await ctx.emit('agent/created', { agent: plain, source: 'startup' })
  assert.equal(deep.model.current().reasoningEffort, 'max')
  assert.equal(plain.model.current().reasoningEffort, 'high')

  const resumed = fakeAgent({ maxTokens: 65536, selection: { provider: 'deepseek-official', model: 'm' } })
  await ctx.emit('agent/created', { agent: resumed, source: 'resume' })
  assert.equal(resumed.model.current().reasoningEffort, undefined, '冷恢复沿用已记录的选择')

  const denied = guards[0]({ name: 'subagent', agent: fakeAgent({ depth: 1 }), arguments: {} })
  assert.match(denied, /编排留主线程/)
  assert.equal(guards[0]({ name: 'subagent', agent: fakeAgent({ depth: 0 }), arguments: {} }), undefined)
})

test('kix-cost：被拒绝的派发不占复杂度队列', async () => {
  const ctx = fakeCtx({ tools: { guard() {} }, llm: llmWith(['off', 'high', 'max']) })
  cost.apply(ctx, {})
  const [preExecute] = ctx.listeners.get('tools/pre-execute')
  await preExecute({ name: 'subagent', agent: { id: 'parent' }, arguments: { prompt: '架构 根因' } }, async () => ({ kind: 'deny', reason: 'x' }))
  const agent = fakeAgent({ maxTokens: 65536, selection: { provider: 'deepseek-official', model: 'm' } })
  await ctx.emit('agent/created', { agent, source: 'startup' })
  assert.equal(agent.model.current().reasoningEffort, 'high')
})

test('kix-route：cross 选异厂商；无异厂商时抛错说明', async () => {
  const child = () => fakeAgent({ maxTokens: TIERS.subagent_cross.maxTokens, selection: { provider: 'deepseek-official', model: 'm' } })
  const ctx = fakeCtx({ llm: llmWith([]) })
  route.apply(ctx, {})
  const agent = child()
  await ctx.emit('agent/created', { agent, source: 'startup' })
  assert.equal(agent.model.current().provider, 'zai-x')

  const single = fakeCtx({ llm: llmWith([], ['deepseek-official']) })
  route.apply(single, {})
  await assert.rejects(single.emit('agent/created', { agent: child(), source: 'startup' }), /需要与主模型不同厂商/)
})

test('kix-route：402 熔断后换到下一家并告知父线程可续话', async () => {
  const parent = fakeAgent({ id: 'parent', depth: 0 })
  const ctx = fakeCtx({ llm: llmWith([], ['deepseek-official', 'zai-x', 'grok-y']), agents: { get: (id) => (id === 'parent' ? parent : undefined) } })
  route.apply(ctx, {})
  const agent = fakeAgent({ maxTokens: TIERS.subagent_cross.maxTokens, selection: { provider: 'deepseek-official', model: 'm' } })
  await ctx.emit('agent/created', { agent, source: 'startup' })
  const first = agent.model.current().provider
  const [onError] = ctx.listeners.get('agent/request-error')
  const failure = { code: 'QUOTA', status: 402, message: 'Insufficient Balance' }
  const action = await onError({ agent, turn: 1, step: 1, provider: first, failure }, async () => ({ kind: 'retry' }))
  assert.equal(action, undefined, '不重试同一失败路由')
  assert.notEqual(agent.model.current().provider, first)
  assert.match(parent.steered[0].content[0].text, /send_message/)

  // 熔断期内新派发的 cross 直接避开失败 provider
  const next = fakeAgent({ id: 'child-2', maxTokens: TIERS.subagent_cross.maxTokens, selection: { provider: 'deepseek-official', model: 'm' } })
  await ctx.emit('agent/created', { agent: next, source: 'startup' })
  assert.notEqual(next.model.current().provider, first)
})

test('kix-route：非档位、非 QUOTA 的失败交回宿主重试策略', async () => {
  const ctx = fakeCtx({ llm: llmWith([]) })
  route.apply(ctx, {})
  const [onError] = ctx.listeners.get('agent/request-error')
  const agent = fakeAgent({ maxTokens: 65536, selection: { provider: 'deepseek-official', model: 'm' } })
  const action = await onError({ agent, turn: 1, step: 1, provider: 'deepseek-official', failure: { code: 'SERVER', message: 'x' } }, async () => ({ kind: 'retry' }))
  assert.deepEqual(action, { kind: 'retry' })
})

test('delegations：只计直呼的委派，代理入口由内层计一次', () => {
  assert.equal(isDelegation({ name: 'subagent_reviewer' }), true)
  assert.equal(isDelegation({ name: 'subagent' }), true)
  assert.equal(isDelegation({ name: 'kix_capability_call', arguments: { tool: 'subagent_lite' } }), false)
  assert.equal(isDelegation({ name: 'list_subagent_models' }), false)
})

test('delegations：创建前失败的派发不让后续错位', async () => {
  const ctx = fakeCtx()
  const seen = []
  trackDelegations(ctx, (args) => args.description, (agent, value) => seen.push([agent.id, value]))
  const [pre] = ctx.listeners.get('tools/pre-execute')
  const [post] = ctx.listeners.get('tools/post-execute')
  const parent = { id: 'parent' }
  const call = (callId, description) => ({ name: 'subagent', callId, agent: parent, arguments: { description } })
  await pre(call('1', 'fails'), async () => ({ kind: 'allow' }))
  await post(call('1', 'fails'), { isError: true }, async () => undefined)
  await pre(call('2', 'denied'), async () => ({ kind: 'deny', reason: '' }))
  await pre(call('3', 'works'), async () => ({ kind: 'allow' }))
  await ctx.emit('agent/created', { agent: fakeAgent({ id: 'c' }), source: 'startup' })
  await ctx.emit('agent/created', { agent: fakeAgent({ id: 'd' }), source: 'startup' })
  assert.deepEqual(seen, [['c', 'works'], ['d', undefined]])
})

test('kix-budget：async 宿主下任一成功委派即完成交接（源码语义，不再靠构建期补丁）', () => {
  const budget = require('../../dsh-plugin/dist/plugins/kix-budget.js').__internals
  // 新宿主无 run_in_background；委派即卸载主线程 → 完成交接。
  assert.equal(budget.transitionCompletesHandoff({ name: 'subagent_dev', arguments: { description: 'd', prompt: 'p' } }), true)
  // 宿主主力委派工具必须在白名单里，否则 gate 激活期它会被当普通工具拒绝（kixdns 复盘：普通工具空转 4 次）
  assert.equal(budget.transitionCompletesHandoff({ name: 'subagent', arguments: { description: 'd', prompt: 'p' } }), true)
  assert.equal(budget.transitionCompletesHandoff({ name: 'subagent_cross', arguments: { description: 'd', prompt: 'p' } }), true)
  assert.equal(budget.transitionCompletesHandoff({ name: 'subagent_fork', arguments: { prompt: 'p' } }), true)
  assert.equal(budget.transitionCompletesHandoff({ name: 'kix_capability_call', arguments: { tool: 'subagent_lite', arguments: {} } }), true)
  assert.equal(budget.transitionCompletesHandoff({ name: 'create_goal', arguments: {} }), true)
  assert.equal(budget.transitionCompletesHandoff({ name: 'read', arguments: {} }), false)
})

test('kix-probe：代码经 base64 传入，结果形状不变', () => {
  const { probeCommand, probeResult } = probe.__internals
  const hostile = `print("a'b\`$(id)\\n")`
  for (const platform of ['linux', 'win32']) {
    const command = probeCommand(hostile, false, platform)
    assert.ok(!command.includes('$(id)'))
    assert.ok(command.includes(Buffer.from(hostile).toString('base64')))
  }
  const value = { kind: 'foreground', exitCode: 0, timedOut: false, aborted: false, stdout: { text: 'x' }, stderr: { text: '[probe traced_peak_mb=1.5]' } }
  const result = probeResult({ isError: false, value }, 12, true)
  assert.deepEqual([result.ok, result.exit_code, result.stdout, result.traced_peak_mb, result.duration_ms], [true, 0, 'x', 1.5, 12])
  assert.deepEqual(probeResult({ isError: true, content: [{ type: 'text', text: 'denied' }] }, 1, false), { ok: false, error: 'denied' })
  assert.equal(probeResult({ isError: false, value: { kind: 'promoted', jobId: 'bash-1' } }, 1, false).timed_out, true)
})
