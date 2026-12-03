// e2e 驱动：在真实 DSH 宿主进程内登记两家脚本化厂商，经官方 Session Controller
// 起会话，把每次模型请求与会话事件记录下来写到 KIX_E2E_OUT。
// 只有模型是脚本化的；会话、工具、沙箱、门禁、子代理都是真的。

import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

export const name = 'kix-e2e-driver'
export const inject = ['sessionController', 'llm', 'agents', 'agentPresets', 'loader', 'commands', 'tools']

const requests = []
const steps = new Map()

const EFFORTS = { deepseek: ['off', 'high', 'max'], zai: [] }
const CATALOG = { 'deepseek-mock': ['flash'], 'zai-mock': ['glm'] }

/** 脚本：SCENARIO:<名> 的主会话、CHILD:<名> 的子代理，按请求次序逐步执行。 */
export const SCRIPTS = {
  'SCENARIO:menu': [{ text: 'menu ok' }],
  'SCENARIO:reviewer': [
    { tool: 'subagent_reviewer', args: { description: 'review it', prompt: 'CHILD:reviewer please review' } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:reviewer': [{ tool: 'subagent', args: { description: 'nested', prompt: 'CHILD:nested' } }, { text: 'review verdict text' }],
  'CHILD:nested': [{ text: 'nested ran' }],
  'SCENARIO:generic': [
    { tool: 'subagent', args: { description: 'explore', prompt: 'CHILD:generic 架构 根因 全面分析' } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:generic': [{ text: 'explored' }],
  'SCENARIO:cross-single': [{ tool: 'subagent_cross', args: { description: 'x', prompt: 'CHILD:cross' } }, { text: 'handled' }],
  'SCENARIO:cross': [
    { tool: 'subagent_cross', args: { description: 'x', prompt: 'CHILD:cross look' } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:cross': [{ text: 'cross verdict' }],
  'SCENARIO:quota': [
    { tool: 'subagent_cross', args: { description: 'q', prompt: 'CHILD:quota look' } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:quota': [{ fail: { code: 'QUOTA', message: 'Insufficient Balance', status: 402 } }],
  'SCENARIO:lite': [
    { tool: 'kix_capability_call', args: { tool: 'subagent_lite', arguments: { description: 'l', prompt: 'CHILD:lite count files' } } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:lite': [{ text: 'counted' }],
  'SCENARIO:thinker': [
    { tool: 'kix_capability_call', args: { tool: 'subagent_thinker', arguments: { description: 't', prompt: 'CHILD:thinker think' } } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:thinker': [{ text: 'thought' }],
  'SCENARIO:vision': [
    { tool: 'kix_capability_call', args: { tool: 'subagent_vision', arguments: { description: 'v', prompt: 'CHILD:vision look' } } },
    { text: 'parent done' },
  ],
  'SCENARIO:search': [{ tool: 'kix_capability_search', args: { query: '' } }, { text: 'ok' }],
  'SCENARIO:guard': [
    { tool: 'bash', args: { command: 'git push --force origin main', description: 'push' } },
    { text: 'ok' },
  ],
  'SCENARIO:edit': [
    { tool: 'write', args: { file_path: 'src/app.js', content: 'export const a = 1\n' } },
    { text: 'finished' },
    { text: 'settled' }, { text: 'settled' }, { text: 'settled' },
  ],
  'SCENARIO:probe': [{ tool: 'probe', args: { code: 'print("sum", 1+1)', measure: true } }, { text: 'ok' }],
  'SCENARIO:probe-escape': [
    { tool: 'probe', args: { code: 'open("/Users/Shared/kix-e2e-escape.txt","w").write("x")' } },
    { text: 'ok' },
  ],
  'SCENARIO:experience': [
    { tool: 'experience', args: { action: 'get', name: 'verification-lessons.md' } },
    { tool: 'skill', args: { name: 'kixpower' } },
    { text: 'ok' },
  ],
  'SCENARIO:epoch': [
    { tool: 'subagent_reviewer', args: { description: 'frozen review', prompt: `CHILD:epoch review\nreview_stage: final\nreview_policy: read-only\nartifact_root: ${process.env.KIX_E2E_WORKSPACE}` } },
    { tool: 'write', args: { file_path: 'src/during.js', content: 'x' } },
    { tool: 'wait_agent', args: {} },
    { tool: 'write', args: { file_path: 'src/after.js', content: 'x' } },
    { text: 'parent done' },
  ],
  'SCENARIO:epoch-proxy': [
    { tool: 'kix_capability_call', args: { tool: 'subagent_reviewer', arguments: { description: 'proxy review', prompt: `CHILD:epoch-proxy review\nreview_stage: final\nreview_policy: read-only\nartifact_root: ${process.env.KIX_E2E_WORKSPACE}` } } },
    { tool: 'wait_agent', args: {} },
    { tool: 'write', args: { file_path: 'src/after-proxy.js', content: 'x' } },
    { text: 'parent done' },
  ],
  'CHILD:epoch-proxy': [{ tool: 'bash', args: { command: 'sleep 1', description: 'hold' } }, { text: 'reviewed' }],
  'CHILD:epoch': [{ tool: 'bash', args: { command: 'sleep 2', description: 'hold' } }, { tool: 'write', args: { file_path: 'src/child.js', content: 'x' } }, { text: 'reviewed' }],
  'SCENARIO:resume': [
    { tool: 'subagent_qa', args: { description: 'r', name: 'ivy', prompt: 'CHILD:resume check' } },
    { tool: 'wait_agent', args: {} },
    { tool: 'send_message', args: { agent: 'ivy', message: 'continue please' } },
    { tool: 'wait_agent', args: {} },
    { text: 'parent done' },
  ],
  'CHILD:resume': [{ text: 'first pass' }, { text: 'second pass' }],
  'SCENARIO:spec': [
    { tool: 'kix_discipline_spec', args: { goal: 'g', xy: 'x', assumptions: 'a', path: 'p', acceptance: 'acc', mode: 'solo: simple' } },
    { text: 'ok' },
  ],
}

const textOf = (message) => (message.content || []).filter((block) => block.type === 'text').map((block) => block.text).join('\n')

function scriptKey(messages) {
  for (const message of messages) {
    if (message.role !== 'user') continue
    const hit = /(SCENARIO|CHILD):[a-z-]+/.exec(textOf(message))
    if (hit) return hit[0]
  }
  return undefined
}

function* chunks(step) {
  if (step.fail) {
    yield { type: 'finish', reason: { kind: 'error', failure: step.fail } }
    return
  }
  if (step.tool) {
    const id = 'call-' + randomUUID().slice(0, 8)
    const args = JSON.stringify(step.args)
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index: 0, id, name: step.tool, argumentsDelta: args }
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: step.tool, arguments: args } }
  } else {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: step.text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: step.text } }
  }
  yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 10 } }
  yield { type: 'finish', reason: { kind: step.tool ? 'tool-calls' : 'stop' } }
}

class ScriptedAdapter {
  providerInfo(provider) { return { id: provider, name: provider } }
  providerRetryPolicy() { return undefined }
  imageRequestPricing() { return undefined }
  imageRequestTarget(_p, _m, image) { return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes } }
  async listModels(provider) {
    return CATALOG[provider].map((id) => ({ provider, id, name: id, inputModalities: ['text'] }))
  }
  async resolveModel(provider, model) {
    // 严格目录：未知模型直接拒绝（pi-ai 一族的行为）。
    if (!CATALOG[provider].includes(model)) throw Object.assign(new Error(`UNKNOWN_MODEL ${provider}/${model}`), { code: 'UNKNOWN_MODEL' })
    const efforts = EFFORTS[provider.split('-')[0]].map((id) => ({ id, name: id }))
    return { provider, id: model, name: model, context: { contextWindow: 200000 }, inputModalities: ['text'], ...(efforts.length ? { reasoning: { efforts } } : {}) }
  }
  async prepareCall(provider, model, signal) {
    return { model: await this.resolveModel(provider, model, signal), stream: (options) => this.stream(options) }
  }
  async* stream(options) {
    const key = scriptKey(options.messages)
    const system = options.messages.filter((message) => message.role === 'system').map(textOf).join('\n---\n')
    const turn = `${options.sessionId}`
    const index = steps.get(turn) ?? 0
    const script = key === undefined || !options.tools ? undefined : SCRIPTS[key]
    if (script) {
      steps.set(turn, index + 1)
      requests.push({
        key, index, sessionId: options.sessionId, provider: options.provider, model: options.model,
        effort: options.reasoningEffort, maxTokens: options.maxTokens,
        tools: (options.tools || []).map((tool) => tool.name).sort(), system,
        users: options.messages.filter((message) => message.role === 'user').map((message) => ({ kind: message.source && message.source.kind, text: textOf(message).slice(0, 4000) })),
        results: options.messages.filter((message) => message.role === 'tool').map((message) => textOf(message).slice(0, 4000)),
        declared: index === 0 ? Object.fromEntries((options.tools || []).map((tool) => [tool.name, JSON.stringify(tool).length])) : undefined,
      })
    }
    yield* chunks(script ? script[Math.min(index, script.length - 1)] : { text: 'aux' })
  }
}

async function waitIdle(ctx, sessionId, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  let quiet = 0
  while (Date.now() < deadline) {
    const busy = ctx.agents.list().some((agent) => agent.status !== 'idle')
    quiet = busy ? 0 : quiet + 1
    if (quiet >= 8) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

export async function apply(ctx) {
  const out = { presets: [], scenarios: {}, requests, commands: [], errors: [] }
  const adapter = new ScriptedAdapter()
  ctx.on('agent/error', ({ agent, error }) => { out.errors.push(`${agent.id}: ${error && error.stack}`) })
  const run = async (preset, scenario) => {
    const key = `${preset}/${scenario}`
    try {
      const { sessionId, agentPreset } = await ctx.sessionController.create({ cwd: process.env.KIX_E2E_WORKSPACE, agentPreset: preset })
      await ctx.sessionController.selectModel({ sessionId, provider: 'deepseek-mock', model: 'flash' })
      const before = requests.length
      await ctx.sessionController.prompt({ requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: `SCENARIO:${scenario} go` }] }, new AbortController().signal)
      await new Promise((resolve) => setTimeout(resolve, 200))
      const idle = await waitIdle(ctx, sessionId)
      const agent = ctx.agents.get(sessionId)
      if (scenario === 'menu') out.commands.push({ preset, commands: (ctx.commands.list?.(agent) ?? []).map((command) => command.name) })
      out.scenarios[key] = { agentPreset, idle, requests: [before, requests.length] }
    } catch (error) {
      out.scenarios[key] = { error: String(error && error.stack) }
    }
  }
  setTimeout(async () => {
    try {
      await ctx.loader.await()
      out.presets = await ctx.agentPresets.list()
      ctx.llm.registerAdapter(['deepseek-mock'], adapter)
      await run('kixparadigm', 'menu')
      await run('kixparadigm-classic', 'menu')
      await run('kixparadigm', 'cross-single')
      await run('kixparadigm', 'vision')
      ctx.llm.registerAdapter(['zai-mock'], adapter)
      for (const scenario of ['reviewer', 'generic', 'cross', 'lite', 'thinker', 'search', 'guard', 'edit', 'probe', 'probe-escape', 'experience', 'spec', 'epoch', 'epoch-proxy', 'resume']) await run('kixparadigm', scenario)
      for (const scenario of ['reviewer', 'cross']) await run('kixparadigm-classic', scenario)
      await run('kixparadigm', 'quota')
      // /kixpower-new：经官方命令面执行，注入流程 prompt。
      {
        const { sessionId } = await ctx.sessionController.create({ cwd: process.env.KIX_E2E_WORKSPACE, agentPreset: 'kixparadigm' })
        await ctx.sessionController.selectModel({ sessionId, provider: 'deepseek-mock', model: 'flash' })
        const agent = ctx.agents.get(sessionId)
        const definition = ctx.commands.list(agent).find((command) => command.name === 'kixpower-new')
        out.command = { listed: definition !== undefined }
        try { out.command.result = await ctx.commands.execute(agent, '/kixpower-new demo', [], new AbortController().signal) } catch (error) { out.command.error = String(error) }
        await waitIdle(ctx, sessionId)
      }
    } catch (error) {
      out.errors.push(String(error && error.stack))
    }
    writeFileSync(process.env.KIX_E2E_OUT, JSON.stringify(out, null, 1))
  }, 1500)
}
