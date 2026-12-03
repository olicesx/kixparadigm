// 用法：node test/e2e/desktop.mjs <已构建的 dsh-desktop-next 目录> [tarball]
//
// 用 DSH Desktop 自己的 profile 管理、打包 pnpm 与 Host 进程跑同一套场景：
// 安装路径与 Desktop 插件市场一致（dshmarket 的 runPlugin → 打包 pnpm），
// Host 由 DesktopHostProcess 启动。不开窗口，不碰用户的 ~/.dsh。

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { report } from './checks.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const desktop = process.argv[2] && path.resolve(process.argv[2])
if (!desktop || !fs.existsSync(path.join(desktop, 'lib/host-process.js'))) throw new Error('usage: node test/e2e/desktop.mjs <built dsh-desktop-next> [tarball]')
const target = process.argv[3] ? path.resolve(process.argv[3]) : path.resolve(HERE, '../../..', 'dsh-plugin')
const load = (file) => import(pathToFileURL(path.join(desktop, file)).href)
const require = createRequire(path.join(desktop, 'package.json'))
const { DesktopHostProcess } = await load('lib/host-process.js')
const { NEXT_PACKAGE, NextProfiles } = await load('lib/profiles.js')
const { bundledPnpmEntry, createPackageRunner } = await load('lib/extensions.js')

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kix-desktop-')))
const workspace = path.join(home, 'ws')
const outFile = path.join(home, 'out.json')
fs.mkdirSync(workspace)
execFileSync('git', ['init', '-q', workspace])

const manager = new NextProfiles(home)
const dir = manager.ensure('desktop')
fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), `storeDir: ${JSON.stringify(path.join(home, 'store'))}\n`)
const runner = createPackageRunner({
  command: process.execPath,
  args: ['--expose-internals', bundledPnpmEntry(NEXT_PACKAGE)],
  env: {
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: process.execPath,
    PATH: `${path.join(desktop, 'scripts', 'node-bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  },
}, dir)
const { createDesktopPluginRuntime } = await import(new URL('./lib/dsh-cli.js', pathToFileURL(require.resolve('dshmarket/package.json'))))
const installed = await createDesktopPluginRuntime(runner, dir, home).runPlugin('desktop', ['add', '--ignore-scripts', `file:${target}`])
assert.equal(installed.exitCode, 0, JSON.stringify(installed))
await runner.dispose()
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
assert.ok(manifest.dsh.profile.bundles.includes('dsh-plugin-kixparadigm'), 'Desktop 未激活 bundle')
console.log(`Desktop profile bundles: ${manifest.dsh.profile.bundles.join(', ')}`)

fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), `- insert:\n    - id: kix-e2e-driver\n      name: ${JSON.stringify(path.join(HERE, 'driver.mjs'))}\n`)
let log = ''
const host = new DesktopHostProcess(process.execPath, desktop, dir, undefined, {
  ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', KIX_E2E_OUT: outFile, KIX_E2E_WORKSPACE: workspace,
  // 入口取 Desktop 自己的 Host 冒烟夹具：把 OS 用户目录也隔离到临时 home。
}, undefined, undefined, undefined, path.join(desktop, 'scripts/fixtures/isolated-user-host.mjs'), (text) => { log += String(text) })
try {
  await host.start().catch((error) => { throw new Error(`Desktop Host 启动失败：${error.message}\n${log.slice(-4000)}`, { cause: error }) })
  const deadline = Date.now() + 300000
  while (!fs.existsSync(outFile) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 500))
  await new Promise((resolve) => setTimeout(resolve, 300))
} finally {
  await host.stop(true).catch(() => {})
}
assert.ok(fs.existsSync(outFile), `Desktop Host 未产出结果：\n${log.slice(-4000)}`)
const version = require('@deepseek-ai/dsh/package.json').version
const ok = report(`DSH Desktop Next Host（${version}）`, JSON.parse(fs.readFileSync(outFile, 'utf8')), workspace)
process.exitCode = ok ? 0 : 1
if (ok) fs.rmSync(home, { recursive: true, force: true })
else console.log(`记录：${outFile}`)
