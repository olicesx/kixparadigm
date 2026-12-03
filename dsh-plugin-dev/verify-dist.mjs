// 校验已提交的 dist/ 与源一致：把源重建到临时目录，逐文件比对 dist/。
// 不重建 dist/ 本身——CI/本地据此发现「改了源但忘了重建提交」。

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', 'dsh-plugin') // 发布包目录
const dist = path.join(ROOT, 'dist')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kix-dist-'))
execFileSync(process.execPath, [path.join(HERE, 'build.mjs')], { env: { ...process.env, KIX_DIST: tmp }, stdio: 'inherit' })

const list = (base) => {
  const out = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(path.relative(base, p))
    }
  }
  if (fs.existsSync(base)) walk(base)
  return out.sort()
}

const committed = list(dist)
const fresh = list(tmp)
const problems = []
const onlyCommitted = committed.filter((f) => !fresh.includes(f))
const onlyFresh = fresh.filter((f) => !committed.includes(f))
if (onlyCommitted.length) problems.push('已提交但源不再产出：\n  ' + onlyCommitted.join('\n  '))
if (onlyFresh.length) problems.push('源产出但未提交：\n  ' + onlyFresh.join('\n  '))
for (const f of committed.filter((f) => fresh.includes(f))) {
  if (!fs.readFileSync(path.join(dist, f)).equals(fs.readFileSync(path.join(tmp, f)))) problems.push('内容不一致：' + f)
}
fs.rmSync(tmp, { recursive: true, force: true })

if (problems.length) {
  console.error('dist/ 与源不同步（请 `npm run build` 后提交 dist/）：\n' + problems.join('\n'))
  process.exit(1)
}
console.log(`dist/ 与源一致（${committed.length} 个文件）`)
