// kix-probe 的宿主移植：经宿主 shell 工具执行。
//
// 原实现直接 spawn Python，绕过会话的沙箱、审批与 kix-guards。这里把同一段
// Python 交给宿主的 bash/pwsh 工具，因此沿用会话的权限模式与全部门禁；
// 返回形状（stdout/stderr/exit_code/duration_ms/traced_peak_mb）不变。

'use strict'

const { randomUUID } = require('node:crypto')
const { executeOne } = require('./compat.js')

const TIMEOUT_MS = 60000
const DESCRIPTION =
  'Run a short Python snippet in a fresh process against the current workspace; returns stdout, stderr, exit code, and wall-clock duration, optionally peak memory. Runs under the session\'s shell sandbox. Use for isolated Python checks (memory/time probing, quick verification); for full shell commands use bash.'

const MEASURE_PREFIX = [
  'import sys as _s, tracemalloc as _t, atexit as _a',
  '_t.start()',
  '_a.register(lambda: _s.stderr.write("\\n[probe traced_peak_mb=%.1f]\\n" % (_t.get_traced_memory()[1] / 1e6)))',
  '',
].join('\n')

/** base64 传代码：任何引号/换行都不参与 shell 解析。 */
function probeCommand(code, measure, platform = process.platform) {
  const source = Buffer.from((measure ? MEASURE_PREFIX : '') + code, 'utf8').toString('base64')
  const bootstrap = `import base64;exec(compile(base64.b64decode('${source}').decode('utf-8'),'<probe>','exec'),{'__name__':'__main__'})`
  if (platform === 'win32') {
    return `$py = if (Test-Path venv/Scripts/python.exe) { 'venv/Scripts/python.exe' } else { 'python' }; $env:PYTHONPATH = (Get-Location).Path; & $py -c "${bootstrap}"`
  }
  return `py=python3; [ -x venv/bin/python ] && py=venv/bin/python; PYTHONPATH="$PWD" "$py" -c "${bootstrap}"`
}

/** 宿主 shell 结果 → probe 结果；非前台终态（拒绝/转后台）如实返回。 */
function probeResult(result, durationMs, measure) {
  if (result.isError) {
    const text = (result.content || []).filter((block) => block.type === 'text').map((block) => block.text).join('\n')
    return { ok: false, error: text || 'probe: shell call failed' }
  }
  const value = result.value
  if (!value || value.kind !== 'foreground') {
    return { ok: true, timed_out: true, exit_code: null, duration_ms: durationMs, stdout: '', stderr: 'probe: exceeded its time budget', ...(value && value.jobId ? { job_id: value.jobId } : {}) }
  }
  const stderr = value.stderr.text
  const out = {
    ok: true,
    exit_code: value.exitCode,
    duration_ms: durationMs,
    stdout: value.stdout.text.slice(-4000),
    stderr: stderr.slice(-1500),
    note: 'probe-' + randomUUID().slice(0, 8),
  }
  if (value.timedOut) out.timed_out = true
  if (value.aborted) out.aborted = true
  const peak = measure ? /\[probe traced_peak_mb=([0-9.]+)\]/.exec(stderr) : null
  if (peak) out.traced_peak_mb = Number(peak[1])
  return out
}

module.exports = {
  name: 'kix-probe',
  inject: ['tools'],
  apply(ctx) {
    ctx.tools.register({
      name: 'probe',
      description: DESCRIPTION,
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Python source to run.' },
          measure: { type: 'boolean', description: 'Also report traced peak memory of this run.' },
        },
        required: ['code'],
      },
      output: {
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const code = args && typeof args.code === 'string' ? args.code : ''
        if (!code.trim()) return { ok: false, error: 'empty code' }
        const measure = args.measure === true
        const startedAt = Date.now()
        const result = await executeOne(ctx.tools, {
          name: process.platform === 'win32' ? 'pwsh' : 'bash',
          arguments: { command: probeCommand(code, measure), description: 'Run probe snippet', timeoutMs: TIMEOUT_MS },
          agent: exec.agent,
          signal: exec.signal,
        }, exec)
        return probeResult(result, Date.now() - startedAt, measure)
      },
    })
  },
}

module.exports.__internals = { probeCommand, probeResult }
