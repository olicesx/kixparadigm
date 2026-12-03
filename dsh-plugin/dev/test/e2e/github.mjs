// 用法：node test/e2e/github.mjs <已构建的 dsh-desktop-next 目录> <github-tree-url>
//
// 用 DSH Desktop 自己的插件安装路径（dshmarket runPlugin + 打包 pnpm）装一个
// GitHub 子目录地址，看它在插件自带预构建 dist 的情况下是否放行。不碰真机 profile。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const desktop = path.resolve(process.argv[2])
const url = process.argv[3]
const load = (f) => import(pathToFileURL(path.join(desktop, f)).href)
const require = createRequire(path.join(desktop, 'package.json'))
const { NEXT_PACKAGE, NextProfiles } = await load('lib/profiles.js')
const { bundledPnpmEntry, createPackageRunner } = await load('lib/extensions.js')

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kix-gh-')))
const manager = new NextProfiles(home)
const dir = manager.ensure('desktop')
fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), `storeDir: ${JSON.stringify(path.join(home, 'store'))}\n`)
const runner = createPackageRunner({
  command: process.execPath,
  args: ['--expose-internals', bundledPnpmEntry(NEXT_PACKAGE)],
  env: { ELECTRON_RUN_AS_NODE: '1', DSH_DESKTOP_NODE_EXECUTABLE: process.execPath, PATH: `${path.join(desktop, 'scripts', 'node-bin')}${path.delimiter}${process.env.PATH ?? ''}` },
}, dir)
const { createDesktopPluginRuntime } = await import(new URL('./lib/dsh-cli.js', pathToFileURL(require.resolve('dshmarket/package.json'))))
const rt = createDesktopPluginRuntime(runner, dir, home)
console.log('装：', url)
const res = await rt.runPlugin('desktop', ['add', url])
await runner.dispose()
console.log('exitCode =', res.exitCode)
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
const bundles = manifest.dsh?.profile?.bundles ?? []
const installed = bundles.includes('dsh-plugin-kixparadigm')
const F = path.join(dir, 'node_modules', 'dsh-plugin-kixparadigm')
const hasDist = fs.existsSync(path.join(F, 'dist', 'cordis.patch.yml'))
console.log('bundles:', JSON.stringify(bundles))
console.log('dsh-plugin-kixparadigm 已激活:', installed, '| dist 落地:', hasDist)
try { assert.ok(res.exitCode === 0, `exitCode ${res.exitCode}`); assert.ok(installed, '未进 bundles'); assert.ok(hasDist, 'dist 缺失'); console.log('✅ GitHub 子目录一键安装：Desktop 路径放行，无需额外操作') }
catch (e) { console.log('⚠ 需额外处理：', e.message); process.exitCode = 1 }
fs.rmSync(home, { recursive: true, force: true })
