// 用法：node test/e2e/run.mjs <含 node_modules/@deepseek-ai/dsh 的目录>
//
// 在隔离的 DSH_HOME 里把本包装进 web profile，启动真实宿主跑 driver 场景，
// 再对记录逐条断言。不触碰用户的 ~/.dsh。需要 PATH 上有 pnpm。

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { report } from './checks.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_DIR = path.resolve(HERE, '../../..', 'dsh-plugin')
const runtime = process.argv[2] && path.resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh')
if (!runtime || !fs.existsSync(runtime)) throw new Error('usage: node test/e2e/run.mjs <runtime-dir>')
const target = process.argv[3] ? path.resolve(process.argv[3]) : PACKAGE_DIR // 目录或 tarball
const version = JSON.parse(fs.readFileSync(path.join(runtime, 'package.json'), 'utf8')).version
const bin = path.join(runtime, 'lib/bin.js')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kix-e2e-')))
const workspace = path.join(root, 'ws')
const outFile = path.join(root, 'out.json')
fs.mkdirSync(workspace)
const env = { ...process.env, DSH_HOME: path.join(root, 'home'), DSH_TELEMETRY: '0', KIX_E2E_OUT: outFile, KIX_E2E_WORKSPACE: workspace }
fs.mkdirSync(env.DSH_HOME)
const run = (...args) => execFileSync(process.execPath, [bin, ...args], { env, cwd: workspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

execFileSync('git', ['init', '-q', workspace])
run('plugin', '--profile', 'web', 'add', target)

const host = spawn(process.execPath, [bin, '--profile', 'web', '--patch', path.join(HERE, 'overlay.yml'), '--no-open', '--port', '0'], { env, cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
host.stdout.on('data', (chunk) => { log += chunk })
host.stderr.on('data', (chunk) => { log += chunk })
const exited = new Promise((resolve) => host.on('exit', resolve))
const deadline = Date.now() + 300000
while (!fs.existsSync(outFile) && Date.now() < deadline && host.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 500))
await new Promise((resolve) => setTimeout(resolve, 300))
host.kill()
await exited
assert.ok(fs.existsSync(outFile), `宿主未产出结果：\n${log}`)
const out = JSON.parse(fs.readFileSync(outFile, 'utf8'))

process.exitCode = report(`DSH ${version}`, out, workspace) ? 0 : 1
if (process.exitCode === 0) fs.rmSync(root, { recursive: true, force: true })
else console.log(`记录：${outFile}`)
