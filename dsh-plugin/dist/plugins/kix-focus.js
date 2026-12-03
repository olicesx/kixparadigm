// kix-focus — kixparadigm 极简 + 渐进披露 + PTC 协同（2026-08-16）
//
// 三层递进架构的实现载体（设计见 PLUGINIZATION-ROADMAP.md（classic 档）§8）：
//
//   Phase 1 — 常驻裁剪：tools.restrict({ deny: mcp__* }) 把模型每轮可见的
//     继承全局工具从 ~52 个 MCP schema 裁掉。DSH 0.1.2-rc.1 起 restrict 是
//     **继承面执行 ACL**（get/schemas/execute 同一可见集），不是"只藏 schema"：
//     直呼被 deny 的全局名 = UNKNOWN_TOOL。scope 自有注册不受 restrict。
//     2026-08-16 实测修正：web/preset 架构下基础工具全在 scope 层，全局层
//     只剩宿主 MCP——allow 模式过滤后为空而 fail，改用 **deny 模式**。
//   Phase 2 — 渐进披露：kix_capability_search 用全局视图列出被裁工具元数据
//     （不含全 schema）；kix_capability_call 是 **受调停的执行入口**：
//     agent 视图可见 → 带 agent execute（scope 工具，门禁走内层 pre-execute）；
//     仅全局可见（被 restrict 的 MCP）→ 省略 agent，走全局 execute。
//     GitHub 写门禁由 kix-guards 在外层 capability_call 上 unwrap args.tool。
//   Phase 3 — PTC 协同：保持 tool-presentation mode:both（native 直呼验证 +
//     run_code 机械多步），kix 红线「验证/观察用 native 直呼」不变；
//     kix_capability_call 同样可被 run_code 的 SDK 子分派调用（子分派过门禁）。
//
// 感知：不挂 pre-execute。被 deny 的全局名直呼 = UNKNOWN_TOOL，走不到插件。
//   引导由 capability_call 返回与 persona 触发句承担。MCP 代理省略 agent
//   走全局 execute；GitHub 写由 kix-guards 在本工具外层 unwrap。
//
// 边界与诚实声明：
//   - restrict 在 DSH 0.1.2-rc.1 是继承面执行 ACL。渐进披露的语义不变
//     （能力在、schema 不常驻），但代理不得带着 agent 去 execute 被 deny
//     的全局名——那条路就是 UNKNOWN_TOOL。合法路径 = 全局 execute。
//   - 常驻核心集 = 三通道执行/观察/交互必需 + 发现入口；其余按需。
//   - MCP 工具（GitHub/Playwright/Context7/Semgrep）schema 大且低频 → 全部按需。
//   - cordis_*（宿主平面注册的全局工具）→ 按需代理。
//   - scope 重型编排（workflow/goal）：restrict 裁剪不到（自动可见）。
//     2026-08-16：workflow 临时启用（自发使用测试中，测试后按「规则是负债」
//     决定去留；依赖 workflowEngine isolate realm，动态激活不可用，唯一
//     启用路径 = 取消 disabled 重启）；goal 默认 disabled + 按需激活
//     （kix_tool_activate 运行时 ctx.plugin 挂载，下一轮直呼；实测闭环）。
//     ralph 已移除（极低频 + 可替代，负债判定，2026-08-16）。
//   - 2026-08-17 决策（用户拍板 A+B，原则：简单机械、不影响思考的工具常驻，
//     有认知负担的工具机制化自动激活）：
//       * tool-jobs 常驻化（job_* 纯机械控制面：启动/回收/停止已跑任务）——
//         此前默认 disabled 实测导致 run_in_background 直接报
//         "background jobs unavailable: no job controller serves this agent"，
//         persona 与组成互相矛盾；常驻后此错消失，job_* 纳入语义常驻集。
//       * lite/thinker/vision/fork 与 goal 默认 disabled + 首用自动激活。
//       * 2026-09-03 role drought 反例：reviewer/qa/dev 改为常驻，职责命中
//         优先专用成员；generic subagent 仅无归属 Explore。重大审查动态
//         观察路数与并发由模型自定（信息缺口/正交视角/承载能力），不预设人数。
//
// 挂载：agent.cordis.yml 一行（同款相对路径）：
//   - id: kix-focus
//     name: ./plugins/kix-focus.js
// 测试：node plugins/kix-focus.test.js

'use strict'

const { randomUUID } = require('node:crypto')
const path = require('node:path')
const compat = require('../host/compat.js')
const { readFileSync, statSync } = require('node:fs')

// ── 常驻核心集（每轮模型可见）────────────────────────────────────────────
// 三通道：执行（edit/write/pwsh/read/grep/glob）、观察（subagent 五档）、
// 交互（ask_user_question/todo_write/skill/web_search）、发现（kix_capability_*）。
//
// 注意 DSH restrict 契约：allow 列表只能含"全局工具名"，scope 内注册的工具
// （kix 的 subagent 五档、kix_capability_*、门禁插件工具）不受 restrict 影响、
// 自动可见，列入 allow 反而会 fail。所以 RESTRICT_ALLOW 只列全局工具；
// RESIDENT_TOOLS 是"常驻语义全集"（含 scope 工具，用于 search/感知判断）。
// preset 行注册的 workflow/job_*/成员/控制工具是 scope-local：restrict 裁剪
// 不到、自动可见。goal 与低频 subagent 档位则由 disabled + 按需激活控制。
// SCOPE_RESIDENT 记录常驻语义集；成员兼容 capability_call 的 Sprint 注入，
// 其余 scope 常驻工具拒绝代理并提示直接调用。
// RESTRICT_ALLOW 是 allow 时代的白名单（现改用 deny 模式），仅保留作统计。
// preset tool-web 注册的 web_search 是 scope-local，restrict 不会隐藏；若其他
// profile 把 web_search 注册到全局层，则与 MCP 一样进入 denyTargets。
const RESTRICT_ALLOW = [
  // 全局基础工具（host 平面注册）
  'edit', 'write', 'read', 'grep', 'glob', 'pwsh', 'bash',
  'ask_user_question', 'todo_write', 'skill',
]

// scope 注册、自动可见（restrict 裁剪不到）的编排/后台/控制工具。
// workflow 经实测后常驻；goal 保持按需；ralph 已移除。
// 2026-08-17：tool-jobs 常驻；细分档位按需。2026-09-03 用户实证 generic
// subagent 常驻而角色成员隐藏会造成 role drought（用户跨实现观察）：reviewer/dev/qa 改为常驻，
// 职责命中优先专用成员；lite/thinker/vision/fork 与 goal 仍按需。
const SCOPE_RESIDENT = [
  // plan mode realm（挂载，先规划用 plan mode）
  'exit_plan_mode',
  // tool-subagent-control（挂载：三通道观察者管理）
  'list_agents', 'send_message', 'interrupt_agent',
  // tool-jobs（2026-08-17 常驻：后台任务启动/回收/停止）
  'job_output', 'job_list', 'job_kill',
  // 高频编曲成员（2026-09-03 role-first：职责命中时直接可见）
  'subagent_reviewer', 'subagent_qa', 'subagent_dev',
]

// 常驻语义全集 = RESTRICT_ALLOW + scope 注册的观察/发现/编排工具（自动可见）
const RESIDENT_TOOLS = new Set([
  ...RESTRICT_ALLOW,
  // scope 注册（delegation group 的 subagent 核心两档 + 本插件发现入口）
  'subagent', 'subagent_cross',
  // workflow 已挂载（2026-08-16 临时启用,自发使用测试中）
  'workflow',
  // dsh-mcp-resources 三工具：DSH 0.2.0-rc.2 起 base 层随已配置 MCP 默认挂载
  // （dsh-base cordis.patch.yml mcp-resources 行），全局注册、restrict 不裁
  // （deny 只打 mcp__* 前缀与 web_search）。2026-10-02 审计收口：加入常驻
  // 语义集，菜单不再把它们误归「other 按需」组——常驻工具由其 schema 自
  // 描述（本会话工具面可见），不经 capability_call。
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
  'kix_capability_search', 'kix_capability_call',
  ...SCOPE_RESIDENT,
])

// ── 按需披露类别（kix_capability_search 的返回分组）───────────────────────
const CAPABILITY_GROUPS = [
  {
    // 2026-08-21：目录自称完整能力面，却只列被裁工具——skill/experience 常驻
    // 被 isOnDemand 滤掉，slash 命令根本不是 tool。模型搜菜单看不见货架。
    // 本组 always-on（空查询也返回），hint 写清直呼 vs 激活 vs UI 命令。
    // 不替模型选人、不强制 /kixpower。死亡条件：两轮真实任务零调用 → 收回本组。
    id: 'kix-surface',
    title: '完整能力面（skill / 经验 / 编曲成员 / 流程命令）',
    hint: '思考层是激励面，能力自选。skill/experience 常驻直呼，不走 capability_call。reviewer/dev/qa 常驻直呼且职责命中优先；generic subagent 仅无归属 Explore；lite/thinker/vision/fork 按需激活，cross 常驻且只补厂商独立维度（见 subagent-tiers 组）。用户斜杠命令 /kixpower-new|/kixpower-import|/kixpower-continue|/kixpower-review|/kixpower 由 UI 注入。',
    tools: ['skill', 'experience', 'kix_capability_search', 'kix_capability_call'],
  },
  {
    id: 'github',
    title: 'GitHub MCP（Issue/PR/仓库/审查）',
    hint: '用 kix_capability_call 代理调用 mcp__github__* 工具',
    tools: ['mcp__github__'],
  },
  {
    id: 'playwright',
    title: 'Playwright 浏览器自动化（导航/快照/点击/截图）',
    hint: '用 kix_capability_call 代理调用 mcp__playwright__browser_* 工具',
    tools: ['mcp__playwright__'],
  },
  {
    id: 'context7',
    title: 'Context7 库文档（实时 API 查询）',
    hint: '用 kix_capability_call 代理调用 mcp__context7__* 工具',
    tools: ['mcp__context7__'],
  },
  {
    id: 'semgrep',
    title: 'Semgrep 代码安全扫描',
    hint: '用 kix_capability_call 代理调用 mcp__semgrep__* 工具',
    tools: ['mcp__semgrep__'],
  },
  {
    id: 'browser-native',
    title: '原生浏览器自动化（kix-browser 插件，17 action：open/snapshot/click/type/press/select/hover/back/forward/reload/wait/screenshot/upload/tabs/dialog/text/close）',
    hint: '默认未挂载（渐进披露），首次使用自动激活：kix_capability_call { tool: "browser", arguments: { action: "open", url: "https://…" } }，激活后下一轮起直呼；CDP attach 真实浏览器优先（KIX_BROWSER_CDP）',
    tools: ['browser'],
  },
  {
    id: 'orchestration',
    title: '重型编排（workflow/goal）',
    hint: 'workflow 已挂载（直接可用，批量扇出/多阶段编排；未挂载的部署需取消 disabled 重启）；goal 默认未挂载，**首次使用自动激活**（kix_capability_call { tool: create_goal } 即挂载并执行，或 kix_tool_activate { tool: goal } 预激活）',
    tools: ['workflow', 'create_goal', 'update_goal', 'get_goal', 'exit_plan_mode'],
  },
  {
    id: 'subagent-tiers',
    title: '子代理成员与档位（resident reviewer/qa/dev；on-demand lite/thinker/vision/fork）',
    hint: 'reviewer/dev/qa 常驻可直接调用；职责命中优先专用成员，generic subagent 仅无归属 Explore。审查观察路数与并发由信息缺口自定（不预设人数，多≠好）；每路不同 lens；cross 是厂商独立维度。lite/thinker/vision/fork 首用由 kix_capability_call 自动激活，或 kix_tool_activate 预激活。组合留痕写 kix_discipline_spec mode',
    tools: ['subagent_lite', 'subagent_thinker', 'subagent_vision', 'subagent_fork', 'subagent_reviewer', 'subagent_qa', 'subagent_dev'],
  },
  {
    id: 'jobs',
    title: '后台任务（job_output/job_list/job_kill）',
    hint: '常驻、可直接调用：长任务用 ' + (process.platform === 'win32' ? 'pwsh' : 'bash') + ' run_in_background: true 启动；job_list 确认任务存在 → job_output 读结果 → job_kill 停止（2026-10-02 收口：shell 名按平台取，原硬编码 pwsh 在 Linux 串味）',
    tools: ['job_output', 'job_list', 'job_kill'],
  },
  {
    id: 'subagent-control',
    title: '子代理控制（list_agents/send_message/interrupt_agent）',
    hint: 'scope 常驻、可直接调用：查看/续话/中断已派子代理',
    tools: ['list_agents', 'send_message', 'interrupt_agent'],
  },
  {
    id: 'cordis',
    title: '动态插件（cordis_define/run/stop/undefine/inspect）',
    hint: '插件开发时用 kix_capability_call 代理调用 cordis_* 工具',
    tools: ['cordis_define', 'cordis_run', 'cordis_stop', 'cordis_undefine', 'cordis_inspect_list', 'cordis_inspect_query', 'cordis_inspect_self'],
  },
  {
    id: 'search',
    title: '网络搜索（web_search）',
    hint: '常驻可直接调用：外部信息检索用 web_search（库文档优先 context7 MCP）',
    tools: ['web_search'],
  },
  {
    id: 'vision',
    title: '识图（read_image / subagent_vision）',
    hint: '主模型无视觉时用 subagent_vision（默认未挂载，首次使用自动激活：kix_capability_call { tool: subagent_vision, arguments: {...} }）；read_image 按需',
    tools: ['read_image', 'subagent_vision'],
  },
]

// ── 长尾 fallback 组（2026-08-17 决策：发现面补兜底，不建动态分组系统）──
// 未被任何 CAPABILITY_GROUPS 覆盖、且不在常驻集的按需工具（新装的非
// mcp__* 命名空间全局工具、未归类全局/scope 工具等长尾），由
// searchCapabilities 自动归入此组——保证「能力存在即目录可达」的装即达语义。
// 只动态列成员（toolCount/exampleTools 实时），不做语义分组：title/hint 是
// 设计决策，schema 推不出来；全动态分组 = 过度工程（为低频长尾建推导系统）。
const FALLBACK_GROUP = {
  id: 'other',
  title: '其他按需工具（长尾/新命名空间）',
  hint: '未归类按需工具（全局工具用 kix_capability_call 代理调用，scope 工具可直接调用）；希望常驻可在 kix-focus 配置 extraResidentTools 追加',
  tools: [], // 动态：searchCapabilities 按实际未覆盖成员填充
}

// 纯函数：判断工具是否按需（不在常驻集）
function isOnDemand(name) {
  if (RESIDENT_TOOLS.has(name)) return false
  return true
}

// 2026-09-03 出生证明：search 用 toolName.includes(整句 query)，
// 「skill experience glm thinking」无法命中 skill，groups=[]，属性路由空转。
// token 命中 id/title/hint/tool/schema 名（OR）。死亡条件：空 query 仍全目录；
// 单 token skill/github 仍精确；自然语言多词不再空组。两轮真实任务无空组即留。
function queryTokens(query) {
  const raw = String(query || '').toLowerCase().trim()
  if (!raw) return []
  return raw.split(/[\s,;:|/]+/u).map((t) => t.trim()).filter((t) => t.length >= 2)
}

function textMatchesQuery(text, tokens, raw) {
  const hay = String(text || '').toLowerCase()
  if (!raw) return true
  if (tokens.length === 0) return hay.includes(raw)
  return tokens.some((t) => hay.includes(t))
}

function groupHaystack(group) {
  // hint 是复制粘贴的引导句（几乎每组都有 kix_capability_call），不能当检索面，
  // 否则 token「capability/call」会灌回全部 MCP 组。id/title/tools 才是身份。
  return [group.id, group.title, ...(group.tools || [])].join('\n')
}

// 纯函数：把一组工具 schema 投影为轻量元数据（名字/描述/参数名，不含全 schema）
function projectToolMeta(schemas, nameFilter) {
  const raw = String(nameFilter || '').toLowerCase().trim()
  const tokens = queryTokens(raw)
  return schemas
    .filter((s) => {
      if (!s || !s.name) return false
      if (!raw) return true
      return textMatchesQuery(s.name, tokens, raw)
    })
    .map((s) => ({
      name: s.name,
      description: String(s.description || '').slice(0, 140),
      parameters: s.parameters && s.parameters.properties ? Object.keys(s.parameters.properties) : [],
    }))
}

// 纯函数：query 命中的具体工具元数据（每组上限 5；空 query 不投影 = 目录浏览模式）
// 2026-08-17：旧实现 projectToolMeta 存在但未接入 search —— 模型知道工具名
// 却不知道必填参数（外部审查 5.6 指出）。参数名进结果，完整 schema 仍由
// capability_call 的管线校验（渐进披露语义不破坏）。
function matchedToolMeta(members, q) {
  if (q === '') return {}
  const hits = projectToolMeta(members, q).slice(0, 5)
  return hits.length > 0 ? { matchedTools: hits } : {}
}

// 纯函数：按查询词在能力组里检索
// 2026-08-17（外部审查 5.6 发现 + 修复）：query 命中具体工具时附带该工具的
// 轻量元数据（名字/描述截断/参数名，来自 projectToolMeta）——旧实现只回组
// 级 exampleTools 名单，模型知道工具名却不知道必填参数，浪费一轮试错。
// 成本控制：仅 query 非空时投影（空 query = 全目录浏览，不投影）；每组上限
// 5 个命中（元数据按需披露的语义：先看参数名，完整 schema 调用时由管线校验）。
function searchCapabilities(schemas, query) {
  const q = String(query || '').toLowerCase().trim()
  const tokens = queryTokens(q)
  const results = []
  for (const group of CAPABILITY_GROUPS) {
    const groupHit = q === '' || textMatchesQuery(groupHaystack(group), tokens, q)
    // 前缀组：query 非空时按名称或组元数据匹配具体工具
    if (group.tools.some((t) => t.endsWith('__'))) {
      const prefix = group.tools[0]
      const members = schemas.filter((s) => s.name && s.name.startsWith(prefix))
      if (members.length === 0) continue
      const schemaHit = members.some((s) => textMatchesQuery(s.name, tokens, q))
      if (q !== '' && !groupHit && !schemaHit) continue
      results.push({
        id: group.id,
        title: group.title,
        hint: group.hint,
        toolCount: members.length,
        exampleTools: members.slice(0, 3).map((m) => m.name),
        tools: group.tools[0],
        ...matchedToolMeta(members, q),
      })
      continue
    }
    if (groupHit) {
      const members = schemas.filter((s) => s.name && group.tools.includes(s.name))
      results.push({
        id: group.id,
        title: group.title,
        hint: group.hint,
        toolCount: members.length,
        exampleTools: members.slice(0, 3).map((m) => m.name),
        tools: group.tools,
        ...matchedToolMeta(members, q),
      })
    }
  }
  // 长尾兜底：未被上述分组覆盖（前缀不匹配 + 精确名不匹配）且不在常驻集的
  // 按需工具，自动归入 fallback 组。动态收集，新装工具零配置即目录可达。
  const covered = new Set()
  for (const group of CAPABILITY_GROUPS) {
    if (group.tools.some((t) => t.endsWith('__'))) {
      const prefix = group.tools[0]
      for (const s of schemas) if (s.name && s.name.startsWith(prefix)) covered.add(s.name)
    } else {
      for (const t of group.tools) covered.add(t)
    }
  }
  const fallbackMembers = schemas.filter((s) => s.name && !covered.has(s.name) && !RESIDENT_TOOLS.has(s.name))
  if (fallbackMembers.length > 0) {
    const matched = q === '' || fallbackMembers.some((s) => textMatchesQuery(s.name, tokens, q))
    if (matched) {
      results.push({
        id: FALLBACK_GROUP.id,
        title: FALLBACK_GROUP.title,
        hint: FALLBACK_GROUP.hint,
        toolCount: fallbackMembers.length,
        exampleTools: fallbackMembers.slice(0, 3).map((m) => m.name),
        tools: fallbackMembers.slice(0, 8).map((m) => m.name),
        ...matchedToolMeta(fallbackMembers, q),
      })
    }
  }
  return results
}

// 纯函数：生成"工具不可直呼，请用 capability_call"的引导文本
function guidanceText(name) {
  return `kix-focus: ${name} 不在常驻工具集（极简模式裁剪）。能力仍在——用 kix_capability_search 查询，用 kix_capability_call 代理调用（MCP 走全局 execute；GitHub 写在外层 unwrap）。`
}

function makeUserMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'plugin:kix-focus', form: 'notice', summary: text.slice(0, 100) },
  }
}

// ── 按需激活（Phase 2 扩展，2026-08-15）：低频 scope 工具默认 disabled，
// 经 kix_tool_activate 挂载；reviewer/dev/qa 已常驻，不在本表重复注册。
// 避免"全禁 = 能力消失"与"全部常驻 = 每轮占 schema"两极。
const CHILD_MAX_DEPTH = 2
const CHILD_TOOL_DENY = ['exit_plan_mode', 'subagent', 'subagent_cross', 'interrupt_agent', 'send_message', 'list_agents', 'ask_user_question', 'kix_tool_activate', 'kix_tool_deactivate']
const ACTIVATABLE_TOOLS = {
  // 2026-08-20 三分法回滚：web_search 曾加入此处（渐进披露），评估否决——
  // 低频 + 断 KV 缓存成本远超省下的常驻税，恢复 cordis tool-web 常驻。
  // 见 dsh/preset/agent.cordis.yml tool-web 行注释（回滚理由完整记录）。
  // 2026-10-02 审计收口：workflow 移出本表（死激活路径）——它依赖 isolate
  // realm 内的 workflowEngine，realm 外动态挂载解析不到 → 激活必诚实报错
  // （2026-08-16 实测，agent.cordis.yml tool-workflow 行注释在档）；行内已
  // 常驻时本表条目不可达，行被 disabled 时唯一启用路径 = 取消行 disabled
  // 重启。保留只会误导「存在激活捷径」。
  goal: { package: '@deepseek-ai/dsh-tool-goal', config: {} },
  // 2026-08-18 渐进披露扩容：kix-browser（本地插件，17 action 浏览器自动化）
  // 默认不装载（不占常驻 schema）；pkgPath 相对本插件目录解析（同 preset
  // plugins/ 部署，rsync 复制非 symlink，__dirname 即真实路径）。首次使用
  // 经 kix_capability_call 自动挂载，下一轮直呼；kix_tool_deactivate 卸载。
  browser: { pkgPath: 'kix-browser.js', config: {} },
  // 低频档位 lite/thinker/vision/fork 默认 disabled，首次使用自动激活。
  // 高频成员 reviewer/dev/qa 已移出本表并由 agent.cordis.yml 常驻注册。
  subagent_lite: {
    package: '@deepseek-ai/dsh-tool-subagent',
    config: {
      provider: 'spawn', toolName: 'subagent_lite', backgroundMode: 'continuable', maxDepth: CHILD_MAX_DEPTH,
      persona: `You are a fast mechanical subagent for strictly mechanical subtasks:
reading files, searching, simple checks and verification. Do exactly
what the task asks. No extra analysis, no suggestions, no speculation.
Return concise factual results with file:line evidence when relevant.`,
      // 2026-08-17（v1.2.13，部署 E2E 复验实锤）：与 agent.cordis.yml 的
      // tool-subagent-lite 行同源——原硬编码 pwsh 只在 preset 行修了平台条件化，
      // 本 ACTIVATABLE_TOOLS 快照漏改 → capability_call 首次使用自动激活路径
      // 仍 tools.restrict() 报 unknown global tool "pwsh"（Linux 部署）。
      // 与 preset 行保持一致：win32 用 pwsh，其余平台用 bash。
      toolFilter: { allow: ['read', 'grep', 'glob', process.platform === 'win32' ? 'pwsh' : 'bash'] },
      // 不钉 provider/model：父代理路由继承（见 agent.cordis.yml tool-subagent-lite
      // 行注释）。8K 帽才是本档判据（kix-cost isLiteTier = maxTokens<=8192）。
      agentOptions: { maxTokens: 8192 },
    },
  },
  subagent_thinker: {
    package: '@deepseek-ai/dsh-tool-subagent',
    config: {
      provider: 'spawn', toolName: 'subagent_thinker', backgroundMode: 'continuable', maxDepth: CHILD_MAX_DEPTH,
      toolFilter: { deny: [...CHILD_TOOL_DENY] },
      agentOptions: { model: 'kix-route:thinker', maxTokens: 131072 },
    },
  },
  subagent_vision: {
    package: '@deepseek-ai/dsh-tool-subagent',
    config: {
      provider: 'spawn', toolName: 'subagent_vision', backgroundMode: 'continuable', maxDepth: CHILD_MAX_DEPTH,
      toolFilter: { deny: [...CHILD_TOOL_DENY] },
      agentOptions: { model: 'kix-route:vision', maxTokens: 4096 },
    },
  },
  subagent_fork: {
    package: '@deepseek-ai/dsh-tool-subagent',
    config: {
      provider: 'fork', toolName: 'subagent_fork', backgroundMode: 'continuable', maxDepth: CHILD_MAX_DEPTH,
      toolFilter: { deny: [...CHILD_TOOL_DENY] },
      agentOptions: { maxTokens: 65536 },
    },
  },
  // reviewer/dev/qa 是 agent.cordis.yml 常驻成员；不要在动态激活表重复注册
  // 同名工具。lite/thinker/vision/fork 仍按需，角色契约只在常驻工具行维护。
  // 2026-08-17：jobs 已从可激活清单移除——tool-jobs 常驻化（组成启用），
  // 再动态挂载会与服务实例冲突；job_* 直接可用，无需激活。
}

// 工具名 → 激活键。ACTIVATABLE_TOOLS 的键是激活名（goal/subagent_lite…），
// capability_call 收到工具名：低频档位的工具名==激活名（toolName
// 决定），goal 包则注册 create_goal/update_goal/get_goal 三个工具名。
// 2026-08-17 WSL2 E2E 实锤：缺此映射时 capability_call({tool:'create_goal'})
// 查不到激活键 → 报"工具不存在"，goal 首次使用自动激活失效。
const GOAL_TOOL_NAMES = new Set(['create_goal', 'update_goal', 'get_goal'])
function activationKeyFor(toolName) {
  if (ACTIVATABLE_TOOLS[toolName]) return toolName
  if (GOAL_TOOL_NAMES.has(toolName)) return 'goal'
  return null
}

// ── 交接 gate 机械兜底（2026-08-17，v1.2.13）──────────────────────────────
// 背景：kix-orchestration 的交接门禁只对分派 prompt 里显式 `current_sprint: N`
// 契约行生效（extractHandoffMeta 行锚定匹配）。persona 规则「分派契约行必须带
// current_sprint: N」靠模型自觉——上一轮实测 Tri-Block 分派经常漏带 → 门禁静默
// 放行。机制兜底：编曲成员（qa/dev/reviewer）经 kix_capability_call 分派时，
// 若工作区存在 docs/.kixpower-current-sprint，自动把契约行注入/修正为 marker
// 值（复用 activationKeyFor 同款「工具名 → 编曲成员」映射思路）。直呼路径
// （不经 capability_call）由 kix-orchestration 的 Tri-Block [CONTEXT] 容错解析
// 兜底（v10.1，见 kix-orchestration.js extractHandoffMeta）。
const ORCH_MEMBER_TOOLS = new Set(['subagent_qa', 'subagent_dev', 'subagent_reviewer'])
// 与 kix-orchestration 同款 marker 约定：工作区 docs/.kixpower-current-sprint，
// 内容为纯数字行（active Sprint N）。
const SPRINT_MARKER_REL = ['docs', '.kixpower-current-sprint']

// 纯函数：从工作区读取 active Sprint（marker 缺失/非纯数字 → 0 = 不注入）。
function readActiveSprint(workspaceRoot) {
  if (typeof workspaceRoot !== 'string' || workspaceRoot.length === 0) return 0
  try {
    const marker = path.join(workspaceRoot, ...SPRINT_MARKER_REL)
    if (!statSync(marker).isFile()) return 0
    const v = readFileSync(marker, 'utf8').trim()
    return /^\d+$/.test(v) ? Number(v) : 0
  } catch {
    return 0
  }
}

// 纯函数：把契约行 `current_sprint: N` 注入/修正进分派 prompt。
// 已有契约行（与 extractHandoffMeta 同款行锚定正则）→ 值替换为 marker 值
// （保留行尾注释）；无 → 在 prompt 末尾追加契约行（Tri-Block 契约行以
// key: value 收尾，追加末尾仍能被行锚定匹配命中）。
// 返回 { prompt, changed, replaced }——changed=false 表示值本就一致（零改写）。
function injectSprintContractLine(prompt, sprint) {
  const p = String(prompt || '')
  const value = String(sprint)
  const m = /^[ \t]*current_sprint:\s*(\d+)([ \t]*(?:#.*)?)$/im.exec(p)
  if (m) {
    if (m[1] === value) return { prompt: p, changed: false, replaced: true }
    const out = p.replace(/^([ \t]*current_sprint:\s*)\d+([ \t]*(?:#.*)?)$/im, '$1' + value + '$2')
    return { prompt: out, changed: true, replaced: true }
  }
  const sep = p.endsWith('\n') ? '' : '\n'
  return { prompt: p + sep + 'current_sprint: ' + value + '\n', changed: true, replaced: false }
}

// 纯函数：从 capability_call 的 exec 解析工作区根（与 kix-orchestration
// agentCwd 同源：agent.session.header.cwd）。
function workspaceRootOf(exec) {
  try {
    const cwd = exec && exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : undefined
  } catch {
    return undefined
  }
}

// 默认包解析：从 dsh 入口（process.argv[1] = bin.js）的 node_modules 解析
// 依赖（部署内可移植）；测试注入 config.resolvePkg 替换。
// 2026-08-17（WSL2 E2E 发现，跨平台修复）：dsh 以 symlink 安装
// （/usr/local/bin/dsh → /usr/local/lib/node_modules/@deepseek-ai/dsh/lib/bin.js）
// 时 Node 模块解析**不跟随符号链接**——createRequire('/usr/local/bin/dsh') 沿
// /usr/local/bin → /usr/local → / 逐级找 node_modules 全部落空，而包嵌套在
// 真实路径 dsh/node_modules/@deepseek-ai/ 下 → 所有动态激活档位报
// Cannot find module。Windows npm shim 直接传 bin.js 真实路径，故从未暴露
//（此前 goal 激活闭环实测均在 Windows）。修复：候选根链逐个尝试——
// argv[1] 原样（Windows 布局不变）→ realpathSync(argv[1])（symlink 部署）
// → __filename（preset 本地/异常兜底），任一命中即用，全落空抛最后错误。
function resolveEntryCandidates(entry) {
  const out = []
  if (typeof entry === 'string' && entry.length > 0) out.push(entry)
  try {
    const rp = require('node:fs').realpathSync(entry)
    if (typeof rp === 'string' && !out.includes(rp)) out.push(rp)
  } catch { /* entry 不存在/不可 realpath（piped script 等）→ 跳过该候选 */ }
  if (typeof __filename === 'string' && !out.includes(__filename)) out.push(__filename)
  return out
}

function defaultResolvePkg(packageName) {
  const { createRequire } = require('module')
  const entry = process.argv && process.argv[1] ? process.argv[1] : __filename
  let lastErr
  for (const root of resolveEntryCandidates(entry)) {
    try {
      return createRequire(root)(packageName)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr || new Error(`kix-focus: 无法从任何候选根解析 ${packageName}（argv[1]=${entry}）`)
}

// 纯函数：激活结果文本（供文档/返回使用）
function activationNote(name) {
  return `kix-focus: ${name} 已激活，将在下一轮请求中可见并可直呼。用 kix_tool_deactivate 卸载。`
}

// 某些 native 桥接会把全部顶层属性强制为必填。升级字段在这种丢失
// optional 的情况下不能伪造：站立权限不是升级目标，空 justification 也非法。
// 当前会话没有可批准的更宽权限时，从模型可见 schema 删除这对字段；
// 较窄 + ask 会话保留宿主原始 schema 与一次性升级能力。
const ESCALATION_TOOL_NAMES = new Set(['bash', 'pwsh', 'write', 'edit'])
const ESCALATION_ARGUMENTS = new Set(['sandbox_permissions', 'justification'])

function sessionFromAssembleContext(context) {
  return context && ((context.agent && context.agent.session) || (context.scope && context.scope.session))
}

function effectiveSandboxMode(ctx, context) {
  const policy = ctx.get && ctx.get('sandboxPolicy')
  if (!policy || typeof policy.resolve !== 'function') return undefined
  const session = sessionFromAssembleContext(context)
  try {
    const resolved = policy.resolve(session ? { session } : {})
    return resolved && resolved.mode
  } catch {
    return undefined
  }
}

function effectiveApprovalPolicy(ctx, context) {
  const approval = ctx.get && ctx.get('approval')
  if (!approval) return undefined
  const session = sessionFromAssembleContext(context)
  try {
    if (session && typeof approval.effectivePolicy === 'function') {
      return approval.effectivePolicy(session)
    }
    const override = session && typeof approval.overrideOf === 'function'
      ? approval.overrideOf(session)
      : undefined
    return override || (approval.config && approval.config.policy)
  } catch {
    return approval.config && approval.config.policy
  }
}

function withoutEscalationArguments(tool) {
  if (!tool || !ESCALATION_TOOL_NAMES.has(tool.name)) return tool
  const parameters = tool.parameters
  if (!parameters || !parameters.properties) return tool
  const properties = { ...parameters.properties }
  let changed = false
  for (const name of ESCALATION_ARGUMENTS) {
    if (Object.prototype.hasOwnProperty.call(properties, name)) {
      delete properties[name]
      changed = true
    }
  }
  if (!changed) return tool
  const required = Array.isArray(parameters.required)
    ? parameters.required.filter((name) => !ESCALATION_ARGUMENTS.has(name))
    : undefined
  return {
    ...tool,
    parameters: {
      ...parameters,
      properties,
      ...(required ? { required } : {}),
    },
  }
}

function projectSandboxToolContracts(tools, facts) {
  if (!Array.isArray(tools)) return tools
  if (facts.mode !== 'danger-full-access' && facts.approval !== 'never') return tools
  let changed = false
  const projected = tools.map((tool) => {
    const next = withoutEscalationArguments(tool)
    changed ||= next !== tool
    return next
  })
  return changed ? projected : tools
}

module.exports = {
  name: 'kix-focus',
  inject: ['tools'],
  apply(ctx, config) {
    const tools = ctx.tools
    const cfg = config || {}
    // 是否启用 restrict 裁剪（默认 true；false = 仅注册 search/call，不裁剪）
    const enableRestrict = cfg.enableRestrict !== false
    // 额外常驻工具（部署可追加）
    const extraResident = Array.isArray(cfg.extraResidentTools) ? cfg.extraResidentTools : []
    const resident = new Set([...RESIDENT_TOOLS, ...extraResident])

    // native 工具 schema 必须与当前会话的有效权限一致。先让其余 waterfall
    // 完成，再只投影工具参数；不修改执行定义，也不影响 run_code SDK。
    ctx.on('system-prompt/assemble', async (assembly, context, next) => {
      const resolved = await next()
      const facts = {
        mode: effectiveSandboxMode(ctx, context),
        approval: effectiveApprovalPolicy(ctx, context),
      }
      const projected = projectSandboxToolContracts(resolved.tools, facts)
      return projected === resolved.tools ? resolved : { ...resolved, tools: projected }
    })

    // 当前 agent scope 视图（restrict 后 = 常驻集；用于 restrict 校验）
    function scopeSchemas(agent) {
      try {
        return compat.listTools(tools, agent) || []
      } catch {
        return []
      }
    }
    // 全局视图（不受 restrict 影响；用于 search 列出被裁剪工具 + call 存在性）
    function globalSchemas() {
      try {
        return compat.listTools(tools, undefined) || []
      } catch {
        return []
      }
    }
    // 目录视图 = scope（常驻 + scope 工具）∪ 全局（含被 restrict 裁剪的 MCP 等）
    // scope 优先：workflow/goal/job_* 等 scope 工具在目录中 toolCount 正确，
    // 且全局视图查不到 scope-local 名（capability_call 对它们不可代理）。
    function catalogSchemas(agent) {
      const scope = scopeSchemas(agent)
      const global = globalSchemas()
      const seen = new Set(scope.map((s) => s.name))
      return [...scope, ...global.filter((s) => !seen.has(s.name))]
    }

    // ── Phase 1：restrict 裁剪（scope 级执行 ACL = 模型不可直呼）────────
    // 2026-08-16 实测修正：allow 模式在 web/preset 架构下失效——基础工具
    // （edit/write/pwsh/ask_user_question/skill/todo/web_search）在 web 模式
    // 全部由 preset 行注册（scope-local），全局层只剩宿主 MCP；RESTRICT_ALLOW
    // 过滤后为空 → 空 allow fail → restrict 从未执行（MCP 26+24+2+1 全可见
    // 可直呼，判别测试证实）。改用 **deny 模式**：动态收集全局层全部 mcp__*
    // 工具名 → deny 移除；scope 注册工具不受影响、自动可见。
    // 2026-08-16 二次实测：deny 调用发生但工具面仍暴露 52 个 mcp__*——
    // restrict 抛错被静默或未生效。加：状态暴露（capability_search 返回
    // restrict 诊断字段）+ 失败定时重试（3s，成功即停）。
    // 2026-08-16 三次实测（重启后）：deny 生效（applied:true, denyCount:52,
    // error:null），但晚注册的 mcp__semgrep__deprecation_notice 未被首批
    // deny 覆盖而可见（53−52=1）。改**增量 deny**：restrict 成功后仍监听
    // tools/change，新出现的 mcp__* 工具追加 deny（restrictions intersect）。
    let restrictApplied = false
    let restrictError = null
    let restrictDenyCount = 0
    // 自持重试定时器句柄（disposer 函数）。**不用 ctx.setInterval**：它要求
    // inject 'timer'，而 timer 在嵌套 plane 不可达时整个插件停在 PENDING——
    // 比「重试失效」更硬的可用性损失；与 kix-probe.js 的 setTimeout/clearTimeout
    // 同型（2026-09-08 QA 取证 P1/P1b/P1c：旧实现 ctx.setInterval 未 inject →
    // `cannot get property "timer" without inject` 穿出 apply，整插件加载失败）。
    let restrictRetry = null
    const denied = new Set() // 已 deny 的全局工具名（增量去重）
    function clearRetry() {
      if (restrictRetry) { restrictRetry(); restrictRetry = null }
    }
    function applyRestrict() {
      if (!enableRestrict) return
      const globals = globalSchemas()
      // deny 目标 = 全部 MCP 全局工具（scope-local 工具裁不到——web_search
      // 2026-08-20 起由 cordis disabled + ACTIVATABLE 激活承担，见文件头）
      const denyTargets = globals.filter((s) => s.name && (s.name.startsWith('mcp__') || s.name === 'web_search')).map((s) => s.name)
      const fresh = denyTargets.filter((n) => !denied.has(n))
      if (fresh.length === 0) return // 无新增目标（或尚未注册），等 tools/change / 定时重试
      // ⚠️ 必须在 restrict() 之前登记 denied：DSH 0.2.0 的 layers.effect 在
      // append 后同步 emit("tools/change")，本函数经 :712 监听器同步重入时，
      // 若 denied 尚未包含本批名字，fresh 恒同批非空 → 无限同步递归直到
      // RangeError（2026-09-29 0.2.0-rc.1 实锤：6330 帧栈爆，loader
      // composeError 重载 entry 后永动）。预登记后重入者 fresh 为空直接
      // 返回；restrict 抛错时回滚，语义与旧版「失败不登记」一致。
      fresh.forEach((n) => denied.add(n))
      try {
        const dispose = tools.restrict({ deny: fresh })
        restrictApplied = true
        restrictDenyCount = denied.size
        restrictError = null
        clearRetry()
        ctx.effect(() => dispose)
        ctx.logger?.info?.(`[kix-focus] 工具已裁剪：deny 累计 ${denied.size} 个全局工具（MCP，restrict 增量），scope 工具照常可见（按需工具走 cordis disabled + ACTIVATABLE 激活）`)
      } catch (e) {
        fresh.forEach((n) => denied.delete(n)) // 预登记回滚：失败名字留给定时重试
        restrictError = e && e.message ? e.message : String(e)
        restrictDenyCount = denied.size
        ctx.logger?.warn?.('[kix-focus] restrict 失败（定时重试）: ' + restrictError)
        if (!restrictRetry) {
          const handle = setInterval(() => applyRestrict(), 3000)
          handle.unref?.() // 重试定时器不得把宿主/测试进程钉在事件循环里
          restrictRetry = () => clearInterval(handle)
          // ⚠️ effect 回调注册即执行（cordis 语义）：表达式体返回 clearRetry 才
          // 是卸载钩子；花括号体 `() => { clearRetry() }` 会在注册瞬间清掉刚建的
          // 定时器（2026-09-08 QA 取证 P1：重试永不发生）。
          ctx.effect(() => clearRetry)
        }
      }
    }
    applyRestrict()
    ctx.on('tools/change', () => applyRestrict())

    // ── Phase 2：kix_capability_search（发现入口，常驻）──────────────────
    const disposeSearch = tools.register({
      name: 'kix_capability_search',
      description: '查询完整能力目录（渐进披露）：返回分组元数据（类别/用途/示例工具名），不含完整 schema。含常驻货架（skill/experience）与按需工具（MCP/成员档/编排）。任务属性命中或卡住时先查这个，再动手。',
      parameters: {
        // tools.register 原样投影 parameters：必须含顶层 type: 'object'
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索词（如 skill/experience/dev/qa/github/workflow）；空 = 返回全部类别含完整能力面' },
        },
      },
      output: {
        // output.schema 是 JsonSchemaNode：object 需 properties
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const schemas = catalogSchemas(exec && exec.agent) // scope ∪ 全局：目录与实际可见面一致
        const results = searchCapabilities(schemas, args && args.query)
        return {
          ok: true,
          residentToolCount: resident.size,
          onDemandToolCount: schemas.filter((s) => isOnDemand(s.name)).length,
          groups: results,
          // 诊断字段（2026-08-16，restrict deny 未生效排查）：
          restrict: {
            applied: restrictApplied,
            denyCount: restrictDenyCount,
            error: restrictError,
          },
          guidance: 'reviewer/dev/qa 是 role-first 常驻成员，职责命中时直接调用；generic subagent 仅无归属 Explore，workflow 用于批量扇出。lite/thinker/vision/fork 与 goal 首用由 kix_capability_call 自动激活；MCP 经代理走全局 execute，GitHub 写在外层 unwrap。成员仍可经 capability_call 兼容调用，以保留 Sprint current_sprint 自动注入。',
        }
      },
    })
    ctx.effect(() => disposeSearch)

    // ── Phase 2：kix_capability_call（代理执行 + 首次使用自动激活，常驻）──
    const disposeCall = tools.register({
      name: 'kix_capability_call',
      description: '代理调用按需披露工具。被 restrict 的 MCP 省略 agent 走全局 execute（带 agent 即 UNKNOWN_TOOL）；GitHub 写在本工具外层 unwrap。未挂载的 lite/thinker/vision/fork 与 goal 首次使用自动激活。reviewer/qa/dev 已常驻且应直接调用，但保留本兼容入口以注入 Sprint current_sprint；其他 scope 常驻工具（workflow/job_* 等）拒绝代理。',
      parameters: {
        // tools.register 原样投影 parameters（不做 ValueSchemaSpec 转换）：
        // 必须传合法 JSON Schema，含顶层 type: 'object'。arguments 用 object +
        // 空 properties + additionalProperties（任意键参数对象）。
        type: 'object',
        properties: {
          tool: { type: 'string', description: '要调用的按需工具名，或成员兼容入口（如 mcp__github__get_issue / subagent_lite / subagent_reviewer）' },
          arguments: { type: 'object', properties: {}, additionalProperties: true, description: '传给目标工具的参数对象（任意键）' },
        },
        required: ['tool'],
      },
      output: {
        // output.schema 是 JsonSchemaNode（JSON Schema 子集）：object 需 properties
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const toolName = args && args.tool ? String(args.tool) : ''
        let toolArgs = (args && args.arguments) || {}
        if (!toolName) return { ok: false, error: 'kix_capability_call: 必须提供 tool 名。' }

        // 2026-08-17（v1.2.13）交接 gate 机械兜底：编曲成员（qa/dev/reviewer）
        // 分派自动携带 current_sprint: N 契约行——工作区存在
        // docs/.kixpower-current-sprint 时读 marker 注入/修正（缺失/非数字不
        // 注入，观察者/轻路径分派不受影响）。返回值带 sprintInjected 供模型
        // 感知（透明 + 可验证）。
        let injectedSprint = 0
        if (ORCH_MEMBER_TOOLS.has(toolName) && typeof toolArgs.prompt === 'string' && toolArgs.prompt.length > 0) {
          const wsRoot = workspaceRootOf(exec) || (typeof cfg.sprintWorkspaceRoot === 'string' ? cfg.sprintWorkspaceRoot : '') || process.cwd()
          const sprint = readActiveSprint(wsRoot)
          if (sprint > 0) {
            const inj = injectSprintContractLine(toolArgs.prompt, sprint)
            if (inj.changed) {
              toolArgs = { ...toolArgs, prompt: inj.prompt }
              injectedSprint = sprint
            }
          }
        }

        // 存在性：agent 视图优先（scope 自有 / 未 restrict 的继承），否则全局。
        // DSH 0.1.2-rc.1：get(name, agent) 对 deny 的继承工具读作 absent，
        // 所以 MCP 只能从全局视图看到。scope 工具（激活后的 lite、job_*）
        // 必须查 agent 视图——全局视图永远看不到它们（2026-08-17 E2E 实锤）。
        const agentScope = exec && exec.agent
        let defAgent = agentScope ? tools.get(toolName, agentScope) : null
        let defGlobal = tools.get(toolName, undefined)
        let def = defAgent || defGlobal
        // 常驻工具通常直接调用；成员工具保留 capability_call 兼容入口，用于
        // 旧 prompt 与 Sprint current_sprint 契约的机械注入。新选择压仍优先直呼。
        if (resident.has(toolName) && def && !ORCH_MEMBER_TOOLS.has(toolName)) {
          return { ok: false, error: `kix-focus: ${toolName} 是常驻工具，请直接调用（无需代理）。` }
        }
        // 2026-08-17 首次使用自动激活：未挂载的细分档位/goal（ACTIVATABLE_TOOLS）
        // 经代理调用时由机制自动挂载（ctx.plugin，fiber 随 agent ctx 存活）并
        // 继续执行本调用——激活由机制兜底，模型无需先 kix_tool_activate；
        // 下一轮起可直接调用。常驻但未挂载的名字（如 en 版 workflow）也走此
        // 路径，挂载失败时诚实报错附建议（isolate realm 依赖无法动态激活）。
        let autoActivated = false
        const actKey = activationKeyFor(toolName)
        if (!def && actKey) {
          const r = await ensureActivated(actKey)
          if (!r.ok) return { ok: false, tool: toolName, error: r.error }
          autoActivated = true
          defAgent = agentScope ? tools.get(toolName, agentScope) : null
          defGlobal = tools.get(toolName, undefined)
          def = defAgent || defGlobal
        }
        // 档位守卫：subagent_lite 仅在 maxTokens > 8192 时可用（避免 lite 档反锁）。
        if (toolName === 'subagent_lite' && exec.agent && exec.agent.options && exec.agent.options.maxTokens <= 8192) {
          return { ok: false, error: `kix-focus: subagent_lite 需要 maxTokens > 8192（当前 ${exec.agent.options.maxTokens}）。升级档位或直接调用目标工具。` }
        }
        if (!def) {
          return { ok: false, error: `kix-focus: 工具 ${toolName} 不存在。先用 kix_capability_search 确认。` }
        }
        // 2026-08-17 决策记录（外部审查 5.6 提出"call 白名单"，评估后不做）：
        // 不校验"该工具是否被 search 返回过/属于编目组"。理由（kix 哲学：规则是
        // 负债，机制只补已知盲点）：
        //   1. 执行面防线已闭环——被裁剪工具对模型不可直呼（UNKNOWN_TOOL），
        //      capability_call 是唯一通路；GitHub 写由 kix-guards 在本工具
        //      外层 unwrap args.tool 拦截，"知道名字"不构成绕过；
        //   2. 会话级白名单会误拦长尾组动态工具（新装工具/名字来自文档而非
        //      search 的场景），多一轮往返且 query 不匹配时永久误拦（>0% 误报）；
        //   3. discovery ≠ authorization 的正解在门禁层（已有），不在目录层。

        // DSH 0.1.2-rc.1：restrict 后 get(name, agent) 读作 absent；resolveExecution
        // 只用 get()，parent/rootCallId 只绕过 PTC collapse、不绕过 restrict。
        // 因此对被 deny 的全局工具必须省略 agent（全局视图可执行）。
        // scope 可见的工具（激活后的 lite/成员等）仍带 agent，好让内层
        // pre-execute / sprint 注入 / 子代理门禁继续生效。
        // 嵌套语义：仍传播 exec.rootCallId（同一根执行树）。
        const useAgent = Boolean(defAgent && exec && exec.agent)
        const result = await compat.executeOne(tools, {
          name: toolName,
          arguments: toolArgs,
          ...(useAgent ? { agent: exec.agent } : {}),
          ...exec && exec.signal !== void 0 ? { signal: exec.signal } : {},
        }, exec)
        return {
          ok: !result.isError,
          tool: toolName,
          ...(autoActivated
            ? { autoActivated: true, note: `kix-focus: ${toolName} 首次使用自动激活，下一轮起可直接调用（kix_tool_deactivate 卸载）。` }
            : {}),
          ...(injectedSprint > 0
            ? { sprintInjected: injectedSprint, note: `kix-focus: 已按工作区 docs/.kixpower-current-sprint 注入契约行 current_sprint: ${injectedSprint}（交接门禁机械兜底）。` }
            : {}),
          result,
        }
      },
    })
    ctx.effect(() => disposeCall)

    // ── Phase 2 扩展：首次使用自动激活 + kix_tool_activate/deactivate ──────
    // goal 与低频 subagent 档位默认 disabled；capability_call 首次代理调用时
    // 自动挂载。reviewer/dev/qa 是常驻成员，不经过本激活生命周期。
    // ⚠️ 不要挂 ctx.effect 自动清理：工具 execute 的 effect 域在本次调用
    // 结束时触发清理，会立即卸载刚激活的插件（实测 2026-08-15/16：
    // workflow/ralph/goal 激活全部返回 ok:true 但下一轮全不可见——根因
    // 即此）。挂载的 fiber 随 agent ctx 自动销毁（ctx dispose 时卸载），
    // 无需手动 effect；显式卸载走 kix_tool_deactivate。
    const activated = new Map()
    // v5.10 延迟卸载队列（㉔ 机制化）：deactivate 只入队，agent/turn-stopping
    // 才真正 dispose——工具面变更（tools/change）会打断 provider 前缀缓存，
    // 会话中途卸载 = 剩余步骤的整个上下文全价重读（实测 'change' 头后
    // cacheRead 归零）。回合末卸载则下一回合天然从新工具面起步，零浪费。
    // 期间被再次 ensureActivated → 取消卸载复用 fiber（不重复挂载）。
    const pendingDefers = new Map()
    const resolvePkg = typeof cfg.resolvePkg === 'function' ? cfg.resolvePkg : defaultResolvePkg
    // 挂载一个可激活工具并登记。返回 { ok:true } 或 { ok:false, error }。
    // ctx.plugin() 返回 Fiber & PromiseLike<Fiber>：必须 await 取 Fiber，
    // 卸载用 fiber.dispose()（方法，返回 Promise）——不可把未 await 的
    // PromiseLike 当函数调用（实测 2026-08-15：dispose is not a function）。
    // fiber.state：PENDING=0 LOADING=1 ACTIVE=2 FAILED=3 DISPOSED=4
    // UNLOADING=5。非 ACTIVE = 依赖服务不可达——workflow inject
    // workflowEngine，该服务在 delegation group 的 isolate realm 内提供，
    // realm 外动态挂载的 fiber 解析不到、停在 PENDING（实测 2026-08-16：
    // goal 激活成功且下一轮可见；workflow 激活后工具永不注册）。
    // 诚实边界：回滚并报错附建议，绝不返回假成功。
    async function ensureActivated(name) {
      const entry = ACTIVATABLE_TOOLS[name]
      if (!entry) {
        return { ok: false, error: `kix-focus: ${name || '(空)'} 不可按需激活。可激活：${Object.keys(ACTIVATABLE_TOOLS).join(' / ')}` }
      }
      // v5.10 延迟卸载：已挂载（含待卸载队列中的）直接复用，不重复 ctx.plugin
      // （重复挂载同一包 = 第二次注册同名工具抛错）。待卸载 → 取消本次卸载。
      if (activated.has(name)) return { ok: true, reused: true }
      if (pendingDefers.has(name)) {
        activated.set(name, pendingDefers.get(name))
        pendingDefers.delete(name)
        return { ok: true, reused: true, undeferred: true }
      }
      try {
        // pkgPath：本地插件相对本文件目录解析（同 preset 部署形态）；
        // package：npm 包名走候选根解析（symlink 部署兼容）。
        const pkg = entry.pkgPath
          ? require(require('path').resolve(__dirname, entry.pkgPath))
          : await resolvePkg(entry.package)
        const fiber = await ctx.plugin(pkg, entry.config)
        if (fiber.state !== 2 /* ACTIVE */) {
          fiber.dispose().catch(() => {})
          return {
            ok: false,
            error: `kix-focus: 激活 ${name} 未生效（fiber 状态 ${fiber.state}，依赖服务不可达——${name} 需要 workflowEngine 等 isolate realm 内服务，动态激活不可用）。请取消 agent.cordis.yml 中对应行的 disabled 并重启。`,
          }
        }
        activated.set(name, fiber)
        return { ok: true }
      } catch (e) {
        return { ok: false, error: `kix-focus: 激活 ${name} 失败：${e && e.message ? e.message : String(e)}` }
      }
    }
    const disposeActivate = tools.register({
      name: 'kix_tool_activate',
      // 描述与 ACTIVATABLE_TOOLS 键集合保持同步；常驻成员另行点明不可激活。
      description: '显式预激活默认未挂载工具：goal / subagent_lite / subagent_thinker / subagent_vision / subagent_fork / browser。reviewer/qa/dev 已常驻，无需激活；通常无需手动调用——kix_capability_call 首次使用按需工具即自动激活。本工具仅用于提前挂载；jobs 常驻；workflow 直接挂载。激活后下一轮直呼，kix_tool_deactivate 卸载。',
      parameters: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: '要激活的工具名（goal / subagent_lite / subagent_thinker / subagent_vision / subagent_fork / browser）' },
        },
        required: ['tool'],
      },
      output: {
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args) {
        const name = args && args.tool ? String(args.tool) : ''
        if (!ACTIVATABLE_TOOLS[name]) {
          return { ok: false, error: `kix-focus: 不可按需激活 ${name || '(空)'}。可激活：${Object.keys(ACTIVATABLE_TOOLS).join(' / ')}` }
        }
        if (activated.has(name)) {
          return { ok: false, error: `kix-focus: ${name} 已激活，可直接调用。用 kix_tool_deactivate 卸载。` }
        }
        const r = await ensureActivated(name)
        if (!r.ok) return { ok: false, tool: name, error: r.error }
        return { ok: true, tool: name, ...(r.undeferred ? { note: `kix-focus: ${name} 的待执行卸载已取消，继续可用。` } : { note: activationNote(name) }) }
      },
    })
    ctx.effect(() => disposeActivate)

    const disposeDeactivate = tools.register({
      name: 'kix_tool_deactivate',
      description: '卸载一个已激活的按需工具（goal、lite/thinker/vision/fork、browser）。reviewer/qa/dev 与 jobs 常驻，无法卸载。延迟卸载：入队后本回合内仍可直呼，回合结束才生效（防工具面中途变更打断前缀缓存）。',
      parameters: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: '要卸载的工具名（goal / subagent_lite / subagent_thinker / subagent_vision / subagent_fork / browser）' },
        },
        required: ['tool'],
      },
      output: {
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args) {
        const name = args && args.tool ? String(args.tool) : ''
        if (!activated.has(name)) {
          return { ok: false, error: `kix-focus: ${name || '(空)'} 未激活（无需卸载）。` }
        }
        // v5.10 延迟卸载：只入队，turn-stopping 统一 dispose（见文件尾 flush）
        const fiber = activated.get(name)
        activated.delete(name)
        pendingDefers.set(name, fiber)
        return { ok: true, tool: name, deferred: true, note: `kix-focus: ${name} 已标记卸载，将于本回合结束后生效（避免工具面中途变更打断前缀缓存）。本回合内仍可直接调用。` }
      },
    })
    ctx.effect(() => disposeDeactivate)

    // v5.10：回合边界统一执行延迟卸载。串行 dispose，单个失败不阻断其余
    //（fiber 随 ctx 生命周期兜底销毁）。Plugin stop 时 ctx.dispose 连带
    // 清理，无需额外 effect。
    ctx.on('agent/turn-stopping', async () => {
      if (pendingDefers.size === 0) return
      const entries = [...pendingDefers.entries()]
      pendingDefers.clear()
      for (const [name, fiber] of entries) {
        try {
          await fiber.dispose()
          ctx.logger?.info?.(`[kix-focus] 延迟卸载生效：${name}`)
        } catch (e) {
          ctx.logger?.warn?.(`[kix-focus] 延迟卸载 ${name} 失败：${e && e.message ? e.message : String(e)}`)
        }
      }
    })

    // ── Phase 2 感知（不做 deny）：restrict 已保证被裁剪工具对模型不可直呼
    //（UNKNOWN_TOOL，走不到这里）。MCP 代理走全局 execute，不会再打到本层
    // pre-execute。感知引导由 capability_call 的返回与 persona 触发句承担。

    ctx.logger?.info?.('[kix-focus] 极简+渐进披露已挂载（restrict 裁剪 + capability_search/call）')
  },
}

module.exports.__internals = {
  RESIDENT_TOOLS,
  RESTRICT_ALLOW,
  CAPABILITY_GROUPS,
  FALLBACK_GROUP,
  ACTIVATABLE_TOOLS,
  GOAL_TOOL_NAMES,
  ORCH_MEMBER_TOOLS,
  SPRINT_MARKER_REL,
  activationKeyFor,
  readActiveSprint,
  injectSprintContractLine,
  workspaceRootOf,
  isOnDemand,
  queryTokens,
  textMatchesQuery,
  projectToolMeta,
  matchedToolMeta,
  searchCapabilities,
  guidanceText,
  activationNote,
  sessionFromAssembleContext,
  effectiveSandboxMode,
  effectiveApprovalPolicy,
  withoutEscalationArguments,
  projectSandboxToolContracts,
  makeUserMessage,
  resolveEntryCandidates,
  defaultResolvePkg,
}



