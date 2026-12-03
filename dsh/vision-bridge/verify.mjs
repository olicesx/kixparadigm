// 用法：node verify.mjs <含 node_modules/@deepseek-ai/dsh 的目录>
//
// 在隔离 DSH_HOME 里把本插件装进 web profile、启动真实宿主，确认两个 HTTP 路由
// 真的注册上（404 = 没挂，200/400 = 挂上了）。不碰用户的 ~/.dsh，不需要凭据。

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const runtime = process.argv[2] && path.resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh')
if (!runtime || !fs.existsSync(runtime)) throw new Error('usage: node verify.mjs <runtime-dir>')
const bin = path.join(runtime, 'lib/bin.js')
const version = JSON.parse(fs.readFileSync(path.join(runtime, 'package.json'), 'utf8')).version

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vb-verify-')))
const ws = path.join(home, 'ws'); fs.mkdirSync(ws); execFileSync('git', ['init', '-q', ws])
const env = { ...process.env, DSH_HOME: path.join(home, 'home'), DSH_TELEMETRY: '0' }
fs.mkdirSync(env.DSH_HOME)
execFileSync(process.execPath, [bin, 'plugin', '--profile', 'web', 'add', HERE], { env, cwd: ws, stdio: 'ignore' })

const host = spawn(process.execPath, [bin, '--profile', 'web', '--no-open', '--port', '0'], { env, cwd: ws })
let log = ''
host.stdout.on('data', (c) => { log += c }); host.stderr.on('data', (c) => { log += c })
const deadline = Date.now() + 60000
while (!/dsh web: (http\S+)/.test(log) && Date.now() < deadline && host.exitCode === null) await new Promise((r) => setTimeout(r, 300))
const url = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/.exec(log)
assert.ok(url, `host did not start:\n${log}`)
const origin = new URL(url[1]).origin
await new Promise((r) => setTimeout(r, 1500))

let failed = 0
try {
  const login = await fetch(url[1], { redirect: 'manual' })
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  await login.body?.cancel()
  const post = (p, body) => fetch(origin + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) })

  const cap = await post('/api/dsh-vision-bridge/capabilities', { provider: 'x', model: 'y' })
  const capBody = await cap.json().catch(() => ({}))
  try { assert.equal(cap.status, 200); assert.ok('supportsImages' in capBody); console.log('ok   capabilities 路由已注册', JSON.stringify(capBody)) } catch (e) { failed++; console.log('FAIL capabilities:', e.message) }

  const desc = await post('/api/dsh-vision-bridge/describe', {})
  try { assert.notEqual(desc.status, 404); console.log(`ok   describe 路由已注册 (HTTP ${desc.status})`) } catch (e) { failed++; console.log('FAIL describe:', e.message) }
  await desc.body?.cancel()

  const missing = await post('/api/does-not-exist-xyz', {})
  try { assert.equal(missing.status, 404); console.log('ok   对照：未注册路由为 404') } catch (e) { failed++; console.log('FAIL 对照:', e.message) }
  await missing.body?.cancel()
} finally {
  host.kill(); await new Promise((r) => host.on('exit', r))
}
console.log(`dsh-vision-bridge @ DSH ${version}：${failed === 0 ? '全部通过' : failed + ' 项失败'}`)
if (failed) { console.log(home); process.exitCode = 1 } else fs.rmSync(home, { recursive: true, force: true })
