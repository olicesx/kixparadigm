// 由仓库内的唯一事实源（dsh/preset、dsh/preset-classic）生成 dist/。
//
// 生成而不手抄：persona、技能、方法论记忆、插件逻辑都只在 dsh/ 下维护一份，
// 这里只做「宿主 0.2.2+ 契约」要求的变换。每条变换都带断言——上游文本一变，
// 构建立刻失败并指出哪条要重看，而不是静默漏改。

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dsh-plugin') // 发布包目录
const SOURCE = path.resolve(ROOT, '..', 'dsh')
// dist/ 随仓库提交（让 GitHub 子目录地址零构建即可安装）。KIX_DIST 覆盖输出目录，
// 供 scripts/verify-dist.mjs 把「源重建」与「已提交 dist」比对、防漂移。
const DIST = process.env.KIX_DIST ? path.resolve(process.env.KIX_DIST) : path.join(ROOT, 'dist')
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).name
const { TIERS } = createRequire(import.meta.url)(path.join(ROOT, 'host', 'tiers.js'))

// ── YAML：保留 Loader 的 !!js 标量 ──────────────────────────────────────────
class JsExpression {
  constructor(source) { this.source = source }
}
const SCHEMA = yaml.DEFAULT_SCHEMA.extend([new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: (source) => new JsExpression(source),
  instanceOf: JsExpression,
  represent: (expression) => expression.source,
})])

// ── vendored 插件 ───────────────────────────────────────────────────────────

/** 随包分发、由 host/ 适配或原样挂载的 kix 插件。 */
const VENDORED = [
  'kix-guards', 'kix-discipline', 'kix-orchestration', 'kix-consistency', 'kix-cost', 'kix-route',
  'kix-commands', 'kix-focus', 'kix-stalled', 'kix-signal', 'kix-settle', 'kix-mem', 'kix-browser',
  'kix-budget', 'kix-webhook',
]
const VENDORED_LIBS = ['consistency-lib.cjs', 'execution-result.cjs']

/** 行 id → 实现。host/ 下有同名适配的用适配，否则直接挂 vendored 插件。 */
const ROWS = [...VENDORED, 'kix-probe', 'kix-members']

/**
 * 对 vendored 源的逐点改写。每条的 find 必须恰好命中一次。
 * @type {Record<string, { why: string, find: string, replace: string }[]>}
 */
const PATCHES = {
  'kix-focus.js': [
    {
      why: '引入宿主 API 适配',
      find: "const path = require('node:path')\n",
      replace: "const path = require('node:path')\nconst compat = require('../host/compat.js')\n",
    },
    {
      why: 'schemas() 在 0.2.3 移除；scope 视图须显式给 agent（省略 = 全局视图）',
      find: '    function scopeSchemas() {\n      try {\n        return tools.schemas() || []',
      replace: '    function scopeSchemas(agent) {\n      try {\n        return compat.listTools(tools, agent) || []',
    },
    {
      why: '同上（全局视图）',
      find: '        return tools.schemas(undefined) || []',
      replace: '        return compat.listTools(tools, undefined) || []',
    },
    {
      why: '目录 = 该 agent 的 scope 视图 ∪ 全局视图',
      find: '    function catalogSchemas() {\n      const scope = scopeSchemas()',
      replace: '    function catalogSchemas(agent) {\n      const scope = scopeSchemas(agent)',
    },
    {
      why: '目录查询带上调用者',
      find: '      async execute(args) {\n        const schemas = catalogSchemas()',
      replace: '      async execute(args, exec) {\n        const schemas = catalogSchemas(exec && exec.agent)',
    },
    {
      why: 'tools.execute 只接受批次（0.2.1-rc.2 起）',
      find: `        const result = await tools.execute({
          name: toolName,
          arguments: toolArgs,
          ...(useAgent ? { agent: exec.agent } : {}),
          ...exec && exec.rootCallId !== void 0 ? { rootCallId: exec.rootCallId } : {},
          ...exec && exec.signal !== void 0 ? { signal: exec.signal } : {},
        })`,
      replace: `        const result = await compat.executeOne(tools, {
          name: toolName,
          arguments: toolArgs,
          ...(useAgent ? { agent: exec.agent } : {}),
          ...exec && exec.signal !== void 0 ? { signal: exec.signal } : {},
        }, exec)`,
    },
    {
      why: '宿主包是 ESM 且由 profile 的 import 拦截层解析，require 到不了 → 允许异步解析',
      find: '          : resolvePkg(entry.package)',
      replace: '          : await resolvePkg(entry.package)',
    },
  ],
  'kix-orchestration.js': [
    {
      why: '代理派发的内层会再过一遍工具管线；外层不再重复计，否则同一次派发开两个 review epoch，其中一个永远无法结算',
      find: `  if (tool === 'kix_capability_call') {
    const nestedTool = String(args.tool || '').toLowerCase()
    if (SUBAGENT_TOOLS.has(nestedTool)) return { tool: nestedTool, args: args.arguments || {} }
  }
`,
      replace: '',
    },
  ],
  'kix-budget.js': [
    {
      why: '新宿主派发恒为异步（无 run_in_background:false 前台形态）；一次成功委派即卸载了主线程 = 交接完成，否则这个硬门禁（启用时）永远满足不了',
      find: '  return Boolean(args && typeof args === \'object\' && args.run_in_background === false)',
      replace: '  // 新宿主无前台/后台之分：委派即卸载主线程 → 任一成功委派完成交接（见 dsh-plugin/docs/porting.md）。\n  void args\n  return true',
    },
  ],
  'execution-result.cjs': [
    {
      why: '前台命令超时会转后台（kind: promoted），与 background 同为未终态',
      find: "return value && value.kind === 'background' && typeof value.jobId === 'string' ? value.jobId : undefined",
      replace: "return value && (value.kind === 'background' || value.kind === 'promoted') && typeof value.jobId === 'string' ? value.jobId : undefined",
    },
  ],
}

// ── 文本改写：persona / 记忆 / prompts 里写死的旧宿主机制 ───────────────────

const CARRIER_LINE = '执行载体先于拆步：按整段机械工作比较净收益，不得拆步后逐项默认 native。多结果裁剪/聚合、肥/未知中间值隔离、共享状态/控制流或跨工具变换、复杂阶段→workflow（程序化执行，只返回决策所需结果）；临时 Python 测算→probe；bash 仅跑已有项目脚本或整段一个结果已可决策的操作。语义判断、原始证据、编辑、审批、外部副作用及逐步验证→native。'

const CWD_EDIT = {
  why: '宿主移除 {{cwd}} 变量（未知变量使首步失败）；工作目录由运行时上下文提供',
  find: ' Your working directory is {{cwd}}.',
  replace: '',
}

const PERSONA_EDITS = {
  kixparadigm: [
    CWD_EDIT,
    {
      why: '宿主移除 native+PTC 并存形态，run_code 不再与直呼工具同时可见',
      find: /执行载体先于拆步：[^\n]*/,
      replace: CARRIER_LINE + '不设配额。',
    },
  ],
  'kixparadigm-classic': [
    CWD_EDIT,
    {
      why: '执行载体同上',
      find: /执行载体先于拆步：[^\n]*/,
      replace: CARRIER_LINE + '长目标→goal；先规划→plan mode；长命令→后台 job；deny→停。不设配额。',
    },
    {
      why: '派发恒为异步激活，foreground 交接不存在 → kix-budget 硬门禁无法满足，本包不挂',
      find: /- 主会话预算（㉑-㉕）：[^\n]*/,
      replace: '- 主会话预算：hard gate 本部署未启用——长会话按窗口规模自觉提前交接（轻路径 lite/goal、重路径成员档均可承接）。',
    },
    {
      why: '子代理结果以完成通知回流，不经 job_output',
      find: 'job_output/list_agents 取 terminal 结果即走',
      replace: '子代理结果以完成通知回流（确需等待用 wait_agent），后台命令用 job_output 取 terminal 结果即走',
    },
    {
      why: 'vision-bridge 不随本包分发',
      find: '识图→subagent_vision（图片路径+问题）；📷 [图片自动识别] 是 vision-bridge 产物。',
      replace: '识图→subagent_vision（图片路径+问题）。',
    },
    {
      why: 'toolFilter 已移除，裁剪由 kix-members 承担',
      find: '静态/动态 toolFilter 与 guard 共同拒绝',
      replace: '成员工具面裁剪与 guard 共同拒绝',
    },
    {
      why: '包内资源没有稳定的相对路径可读，经技能与 experience 工具到达',
      find: /instructions\/kixparadigm-core\.instructions\.md；prompts\/kixpower-\*；memories\/\*\.md（编排实证教训 ①-⑬\+候选在 memories\/orchestration-lessons\.md，编曲\/分派\/审计类决策时先查）；技能见会话目录。/,
      replace: '流程命令 /kixpower-*；危机教训与方法论经 experience 工具查（编排实证教训 ①-⑬+候选在 orchestration-lessons.md，编曲/分派/审计类决策时先查）；技能见会话目录，kixpower 技能目录旁有 agents/ 与 instructions/。',
    },
  ],
}

const FILE_EDITS = {
  'prompts/kixpower-review.prompt.md': [
    { why: '派发恒为异步，参数已移除', find: 'run_in_background: true\n', replace: '' },
  ],
  'memories/dsh-capability-map.md': [
    {
      why: '该记忆记录的是 0.1.x–0.2.0 机制事实',
      find: /^/,
      replace: '> 适用范围：本文机制事实取自 DSH 0.1.x–0.2.0。插件版运行在 0.2.2+，其中子代理前后台、tool-subagent 的 persona/toolFilter、agent/request 改路由、native+PTC 并存等条目已被宿主移除，以当前宿主文档为准。\n\n',
    },
  ],
}

// ── 断言式替换 ──────────────────────────────────────────────────────────────

function applyEdits(text, edits, label) {
  return edits.reduce((current, { find, replace, why }) => {
    const hits = typeof find === 'string' ? current.split(find).length - 1 : [...current.matchAll(new RegExp(find.source, find.flags + 'g'))].length
    if (hits !== 1) throw new Error(`${label}: 「${why}」期望命中 1 处，实际 ${hits} 处——上游文本变了，请重看 scripts/build.mjs`)
    return current.replace(find, () => replace)
  }, text)
}

// ── preset 变换 ─────────────────────────────────────────────────────────────

/** 宿主已移除、或不随本包分发的行。 */
const DROPPED_ROWS = new Set([
  'tool-presentation', // mode: both 已移除；native 为部署默认
  'tool-subagent-list-agents', // 并入 tool-subagent-control
  'tool-subagent-codex', 'tool-subagent-claude-code', // 官方 bundle 自带宿主行
  'tool-subagent-lite', 'tool-subagent-thinker', 'tool-subagent-vision', 'tool-subagent-fork', // kix-focus 首用激活
])

const SKILLS_DIR = `process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('${PACKAGE}/package.json')), 'dist', 'skills')`

function find(rows, id) {
  for (const row of rows) {
    if (row.id === id) return row
    const nested = row.group && Array.isArray(row.config) ? find(row.config, id) : undefined
    if (nested) return nested
  }
  return undefined
}

function required(rows, id) {
  const row = find(rows, id)
  if (!row) throw new Error(`preset 缺少行 ${id}`)
  return row
}

/** 委派行：只留宿主仍支持的键，预算帽取档位表。 */
function delegationRow(row) {
  const { provider, toolName, maxDepth, modelSelectionSettings } = row.config
  if (!TIERS[toolName]) throw new Error(`未登记的委派档位 ${toolName}`)
  return {
    ...row,
    config: {
      provider,
      toolName,
      maxDepth,
      ...(modelSelectionSettings === true ? { modelSelection: true, modelDiscovery: true } : {}),
      agentOptions: { maxTokens: TIERS[toolName].maxTokens },
    },
  }
}

function transformRow(row, variant) {
  if (row.group) return { ...row, config: transformRows(row.config, variant) }
  if (row.name === '@deepseek-ai/dsh-persona') {
    return { ...row, config: { prefix: applyEdits(row.config.prefix, PERSONA_EDITS[variant], `${variant} persona`) } }
  }
  if (row.name === '@deepseek-ai/dsh-tool-subagent') return delegationRow(row)
  if (ROWS.includes(row.id)) {
    const { name: _name, config, ...rest } = row
    // 路由偏好是上游作者自己的部署事实；不带即按实时目录序。
    const kept = row.id === 'kix-route' ? { providerCircuitTtlMs: config.providerCircuitTtlMs } : config
    return { ...rest, name: `${PACKAGE}/rows/${row.id}`, ...(kept === undefined ? {} : { config: kept }) }
  }
  if (row.name.startsWith('.')) throw new Error(`未登记的本地插件行 ${row.id}（${row.name}）`)
  switch (row.id) {
    case 'tool-fs':
      // apply_patch 会绕过按 edit/write 记账的门禁与结算。
      return { ...row, config: { ...row.config, applyPatch: false } }
    case 'skill-filesystem':
      return { ...row, config: { ...row.config, customSkillDirs: [new JsExpression(SKILLS_DIR)] } }
    case 'compaction-basic': {
      // 两个绝对上限来自上游给宿主打的补丁；未打补丁的宿主会拒绝未知键。
      const { maxThresholdTokens: _threshold, maxRetainTokens: _retain, ...config } = row.config
      return { ...row, config }
    }
    default:
      return row
  }
}

function transformRows(rows, variant) {
  return rows
    .filter((row) => !DROPPED_ROWS.has(row.id) && !(row.name === '@deepseek-ai/dsh-persona' && row.disabled === true))
    .map((row) => transformRow(row, variant))
}

/** 成员 persona 从委派行移到 kix-members（per-agent 施加）。 */
function memberPersonas(rows) {
  const personas = {}
  for (const toolName of ['subagent_lite', 'subagent_reviewer', 'subagent_qa', 'subagent_dev']) {
    const row = required(rows, 'tool-' + toolName.replace('_', '-'))
    if (typeof row.config.persona !== 'string') throw new Error(`${toolName} 缺少 persona`)
    personas[toolName] = row.config.persona
  }
  return personas
}

function buildPreset({ id, dir, name, description, order }) {
  const source = path.join(SOURCE, dir)
  const rows = yaml.load(fs.readFileSync(path.join(source, 'agent.cordis.yml'), 'utf8'), { schema: SCHEMA })
  const plugins = transformRows(rows, id)
  const after = plugins.findIndex((row) => row.id === 'delegation')
  plugins.splice(after + 1, 0, {
    id: 'kix-members',
    name: `${PACKAGE}/rows/kix-members`,
    config: { personas: memberPersonas(rows) },
  })
  // Desktop / Web 的交付物面板；标准模式同款。
  plugins.push({ id: 'present', name: '@deepseek-ai/dsh-tool-present' })
  // 经典模式的 memories 也经 experience 工具到达（persona 已指向它）。
  if (!plugins.some((row) => row.id === 'kix-mem')) plugins.push({ id: 'kix-mem', name: `${PACKAGE}/rows/kix-mem` })
  return { id: `${id}-mode`, name: '@deepseek-ai/dsh-agent-preset', config: { id, name, description, order, plugins } }
}

// ── 组装 dist ───────────────────────────────────────────────────────────────

function write(relative, text) {
  const file = path.join(DIST, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function copyTree(from, to) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name)
    if (entry.isDirectory()) copyTree(source, path.join(to, entry.name))
    else write(path.join(to, entry.name), fs.readFileSync(source))
  }
}

fs.rmSync(DIST, { recursive: true, force: true })

const applied = new Set()
for (const file of [...VENDORED.map((id) => `${id}.js`), ...VENDORED_LIBS]) {
  const text = fs.readFileSync(path.join(SOURCE, 'preset', 'plugins', file), 'utf8')
  write(path.join('plugins', file), PATCHES[file] ? applyEdits(text, PATCHES[file], file) : text)
  applied.add(file)
}
for (const file of Object.keys(PATCHES)) if (!applied.has(file)) throw new Error(`PATCHES 指向未随包的文件 ${file}`)

const hostFiles = fs.readdirSync(path.join(ROOT, 'host'))
for (const file of hostFiles) write(path.join('host', file), fs.readFileSync(path.join(ROOT, 'host', file)))
for (const id of ROWS) {
  const target = hostFiles.includes(`${id}.js`) ? 'host' : 'plugins'
  write(path.join('rows', `${id}.js`), `'use strict'\nmodule.exports = require('../${target}/${id}.js')\n`)
}

const classic = path.join(SOURCE, 'preset-classic')
copyTree(path.join(classic, 'skills'), 'skills')
copyTree(path.join(classic, 'agents'), 'agents')
copyTree(path.join(classic, 'instructions'), 'instructions')
copyTree(path.join(classic, 'memories'), 'memories')
copyTree(path.join(SOURCE, 'preset', 'memories'), 'memories') // 同名以默认档为准
copyTree(path.join(SOURCE, 'preset', 'prompts'), 'prompts')
for (const [file, edits] of Object.entries(FILE_EDITS)) {
  write(file, applyEdits(fs.readFileSync(path.join(DIST, file), 'utf8'), edits, file))
}

// 一个 patch 文件：社区市场只接受字符串形式的 dsh.bundle.patch。
const PRESETS = [
  {
    id: 'kixparadigm', dir: 'preset', name: 'kixParadigm', order: 10,
    description: 'Agent 按收益自选工作方式，关键结论交独立子代理复核，技能与经验按需取用。适合大多数编码任务。',
  },
  {
    id: 'kixparadigm-classic', dir: 'preset-classic', name: 'kixParadigm 经典', order: 11,
    description: '常驻完整的思考锚点与 kixpower 多角色编排说明，配合 /kixpower 系列命令。适合复杂项目。',
  },
]
write('cordis.patch.yml', '# 由 scripts/build.mjs 从 dsh/preset 与 dsh/preset-classic 生成，请勿手改。\n'
  + yaml.dump([{ insert: PRESETS.map(buildPreset) }], { schema: SCHEMA, lineWidth: -1, noRefs: true }))

console.log(`dist 已生成：${ROWS.length} 行插件，${VENDORED.length} 个 vendored 插件`)
