// 产物自检：分发清单、预设结构、脱敏。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dsh-plugin')
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const schema = yaml.DEFAULT_SCHEMA.extend([new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (source) => ({ js: source }) })])
const presets = yaml.load(fs.readFileSync(path.join(ROOT, manifest.dsh.bundle.patch), 'utf8'), { schema })[0].insert

function* walk(rows) {
  for (const row of rows) {
    yield row
    if (row.group) yield* walk(row.config)
  }
}

test('bundle 声明两个模式', () => {
  assert.deepEqual(presets.map((row) => row.config.id), ['kixparadigm', 'kixparadigm-classic'])
})

// dsh-community-market 的 safeBundlePatch：不满足则市场一键安装被拒。
test('dsh.bundle.patch 满足 Desktop 社区市场的校验', () => {
  const { patch } = manifest.dsh.bundle
  assert.equal(typeof patch, 'string')
  const segments = (patch.startsWith('./') ? patch.slice(2) : patch).split('/')
  assert.ok(segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..' && !/[:\\]/.test(segment)))
})

test('本包行都能解析到 dist/rows，且 exports 覆盖', () => {
  for (const preset of presets) {
    for (const row of walk(preset.config.plugins)) {
      assert.ok(!row.name.startsWith('.') && !row.name.startsWith('/'), `相对路径行 ${row.id}`)
      if (!row.name.startsWith(manifest.name)) continue
      const id = row.name.slice(`${manifest.name}/rows/`.length)
      assert.ok(fs.existsSync(path.join(ROOT, 'dist/rows', `${id}.js`)), row.name)
    }
  }
})

test('不含宿主已移除的配置键', () => {
  for (const preset of presets) {
    for (const row of walk(preset.config.plugins)) {
      for (const key of ['persona', 'toolFilter', 'backgroundMode', 'enableRunInBackground', 'modelSelectionSettings', 'maxThresholdTokens', 'maxRetainTokens']) {
        assert.ok(!(row.config && !Array.isArray(row.config) && key in row.config), `${row.id}.${key}`)
      }
      assert.ok(!(row.config?.agentOptions?.model ?? '').startsWith('kix-route:'))
    }
  }
})

test('委派行与成员 persona 齐全', () => {
  for (const preset of presets) {
    const all = [...walk(preset.config.plugins)]
    const personas = all.find((row) => row.id === 'kix-members').config.personas
    assert.deepEqual(Object.keys(personas).sort(), ['subagent_dev', 'subagent_lite', 'subagent_qa', 'subagent_reviewer'])
    const tools = all.filter((row) => row.name === '@deepseek-ai/dsh-tool-subagent').map((row) => row.config.toolName).sort()
    assert.deepEqual(tools, ['subagent', 'subagent_cross', 'subagent_dev', 'subagent_qa', 'subagent_reviewer'])
  }
})

test('默认档全部 memory 随包分发（含 pentest 教训，与默认档一致）', () => {
  const source = path.resolve(ROOT, '..', 'dsh/preset/memories')
  for (const name of fs.readdirSync(source)) {
    assert.ok(fs.existsSync(path.join(ROOT, 'dist/memories', name)), `缺少 ${name}`)
  }
})

test('展示元数据：中英标题与描述', () => {
  for (const locale of ['zh', 'en']) {
    const { meta } = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', `${locale}.json`), 'utf8'))
    assert.ok(meta.title && meta.description)
  }
  assert.ok(fs.statSync(path.join(ROOT, 'icon.svg')).size < 256 * 1024)
})

test('纯预构建：无 scripts / 无 devDependencies / 无运行时依赖', () => {
  // GitHub(codeload) 安装的前提：发布包不含任何 scripts 或 devDependencies，
  // 否则 pnpm 对 git 依赖触发「构建授权」闸、弹「放行构建脚本」而非一键装。
  // 构建工具在 dsh-plugin/dev/（私有，不随包）。
  assert.equal(manifest.scripts, undefined, 'package.json 不应有 scripts')
  assert.equal(manifest.devDependencies, undefined, 'package.json 不应有 devDependencies')
  assert.equal(manifest.dependencies, undefined)
  for (const name of Object.keys(manifest.peerDependencies)) assert.equal(manifest.peerDependenciesMeta[name].optional, true)
})

// 文案与挂载状态一致（2026-12-04 kixdns 复盘）：classic 档实际挂着 kix-budget 硬 gate，
// 构建期 persona 改写却照抄默认档的「本部署未启用」——模型撞 deny 时世界模型是错的。
// 不变量：persona 宣称未启用 ⇔ 该档 kix-budget 行 disabled。
test('主会话预算 persona 与 kix-budget 挂载状态一致', () => {
  for (const preset of presets) {
    const rows = [...walk(preset.config.plugins)]
    const budget = rows.find((row) => row.id === 'kix-budget')
    assert.ok(budget, `${preset.config.id}: 缺 kix-budget 行`)
    // 只看生效的 persona 行（disabled 行由 transformRows 丢弃，不喂给模型）
    const personas = rows.filter((row) => row.name === '@deepseek-ai/dsh-persona' && row.disabled !== true)
    const text = personas
      .map((row) => {
        const prefix = row.config && row.config.prefix
        return Array.isArray(prefix) ? prefix.join('\n') : String(prefix || '')
      })
      .join('\n')
    const claimsOff = text.includes('hard gate 本部署未启用')
    const disabled = budget.disabled === true
    // 只卡危险方向：硬 gate 真挂着时，生效 persona 不得宣称「本部署未启用」。
    // 反向不强制——disabled 档完全不提 gate 也是真话。
    if (!disabled) assert.equal(claimsOff, false, `${preset.config.id}: kix-budget 已挂载，persona 不得宣称未启用`)
    assert.ok(text.length > 0, `${preset.config.id}: 缺生效 persona 文本`)
  }
})
