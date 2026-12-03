// 宿主 API 适配：DSH 0.2.2（executor 一代）与 0.2.3（registry root 一代）。
//
// vendored 的 kix 插件写于 0.1.x–0.2.0 的 tools API（schemas()/单调用 execute()）。
// 差异只在这里消化，插件逻辑不感知宿主版本。

'use strict'

const { randomUUID } = require('node:crypto')

/**
 * 列出某个 scope 可见的工具定义（{name, description, parameters}）。
 * 0.2.3 起 schemas() 移除，改为 getAll()。
 */
function listTools(tools, scope) {
  if (typeof tools.getAll === 'function') return tools.getAll(scope)
  return tools.schemas(scope)
}

/**
 * 执行单个工具调用。0.2.1-rc.2 起 tools.execute 只接受批次。
 * 批次外带的 additionalContexts（被代理工具的提醒）经 exec.deferContext 回到
 * 外层结果，否则会被静默丢弃。
 * @param {object} call - { name, arguments, agent?, signal? }
 * @param {object} [exec] - 外层工具的执行上下文（提供 deferContext）
 */
async function executeOne(tools, call, exec) {
  const batch = await tools.execute({
    calls: [{
      type: 'tool-call',
      id: 'kix-' + randomUUID(),
      name: call.name,
      arguments: JSON.stringify(call.arguments ?? {}),
    }],
    signal: call.signal ?? new AbortController().signal,
    ...(call.agent === undefined ? {} : { agent: call.agent }),
  })
  if (exec && typeof exec.deferContext === 'function') {
    for (const context of batch.additionalContexts ?? []) exec.deferContext(context)
  }
  return batch.results[0].result
}

/** 插件注入的 user 消息（v4+ 会话格式：source.kind = plugin:<name>）。 */
function notice(plugin, text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'plugin:' + plugin, form: 'notice', summary: text.slice(0, 100) },
  }
}

module.exports = { listTools, executeOne, notice }
