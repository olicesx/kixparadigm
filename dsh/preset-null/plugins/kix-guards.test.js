// kix-guards 回归测试（v9，v1.2.11：确认类门禁降为软约束——普通 push / 本地破坏性 git / gh 与 GitHub mutation 不再提问；硬 deny 仅保留不可逆破坏性操作）
//
// 单元级验证：加载 kix-guards.js，mock DSH pre-execute 派发
// （模拟 dsh-tools createExecution 的输出结构：{ name, arguments, ... }），
// 覆盖全部门禁分支（deny / ask→聊天提问 / allow）+ __internals 纯逻辑。
// 运行：node plugins/kix-guards.test.js
//
// v5 语义：ask 级门禁不再返回 {kind:'ask'}（approval 弹窗），而是调用
// ctx.userQuestions.ask()（聊天内提问）；测试用 mock userQuestions 模拟
// 用户回答「允许执行/拒绝」，并覆盖降级路径（无 userQuestions → deny）。
//
// 注意：本测试模拟的是"监听器被 DSH 调用"后的决策逻辑；
// 运行时"监听器确实被挂载"的端到端验证需在新会话执行。

const path = require('node:path')
const assert = require('node:assert')
const os = require('node:os')

// ── mock ctx（cordis 插件 apply(ctx) 需要的表面）──────────────────────────
const listeners = {}
// 可切换的 userQuestions mock：undefined = 无服务（降级 deny）
let userQuestionsMock = null
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  get(name) {
    return name === 'userQuestions' ? userQuestionsMock : undefined
  },
  on(event, cb) {
    ;(listeners[event] ||= []).push(cb)
  },
}

// ── 加载被测试插件 ────────────────────────────────────────────────────────
const plugin = require(path.join(__dirname, 'kix-guards.js'))
assert.strictEqual(plugin.name, 'kix-guards')
plugin.apply(ctx)
const preExecute = listeners['tools/pre-execute']
const postExecute = listeners['tools/post-execute']
assert.ok(Array.isArray(preExecute) && preExecute.length === 1, 'pre-execute 监听器已注册')
assert.ok(Array.isArray(postExecute) && postExecute.length === 1, 'post-execute 监听器已注册')

// ── 模拟 DSH 派发 ─────────────────────────────────────────────────────────
// 带 agent（真实执行必有 agent）；无 agent → checkGitCommit 走「无法解析
// 仓库根 → 放行 + warn」路径（不依赖真实 git）。
function dispatch(name, args) {
  const exec = { name, arguments: args, token: 't', callId: 'c', agent: { id: 'test-agent' } }
  return preExecute[0](exec, () => Promise.resolve({ kind: 'allow' }))
}
// 无 agent 派发（降级路径验证）
function dispatchNoAgent(name, args) {
  const exec = { name, arguments: args, token: 't', callId: 'c' }
  return preExecute[0](exec, () => Promise.resolve({ kind: 'allow' }))
}
let callSeq = 0
function nextCallId() {
  callSeq += 1
  return 'c' + callSeq
}
async function dispatchRemind(name, args) {
  const exec = { name, arguments: args, token: 't', callId: nextCallId(), agent: { id: 'test-agent' } }
  const pre = await preExecute[0](exec, () => Promise.resolve({ kind: 'allow' }))
  const post = await postExecute[0](exec, { kind: 'success' }, () => Promise.resolve({ kind: 'accept' }))
  return { pre, post }
}
// 带会话 cwd 派发（checkGitCommit 的仓库根 fallback / v10 cd 提取验证需要）
function dispatchIn(cwd, name, args) {
  const exec = { name, arguments: args, token: 't', callId: 'c', agent: { id: 'test-agent', session: { header: { cwd } } } }
  return preExecute[0](exec, () => Promise.resolve({ kind: 'allow' }))
}
// 独立 apply 实例：v12 控制平面提醒是「每会话一次」（controlPlaneReminded 在
// apply 作用域内），共享实例的标记会污染后续断言——需要干净标记的用例走这里。
function makeGuardsInstance() {
  const ls = {}
  plugin.apply({
    logger: { info() {}, warn() {}, error() {} },
    get: () => undefined,
    on(ev, cb) { (ls[ev] ||= []).push(cb) },
  })
  let seq = 0
  async function remind(name, args) {
    seq += 1
    const exec = { name, arguments: args, token: 't', callId: 'fresh-' + seq, agent: { id: 'fresh-agent' } }
    const pre = await ls['tools/pre-execute'][0](exec, () => Promise.resolve({ kind: 'allow' }))
    const post = await ls['tools/post-execute'][0](exec, { kind: 'success' }, () => Promise.resolve({ kind: 'accept' }))
    return { pre, post }
  }
  return { remind }
}

let passed = 0
let failed = 0
function check(label, decision, expect) {
  // expect: true=deny / false=allow
  const kind = decision && decision.kind
  const ok = (kind === 'deny') === expect
  if (ok) { passed++ } else { failed++ }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  →  ${kind}${ok ? '' : ` (expected ${expect ? 'deny' : 'allow'})`}`)
}

// v5：ask 级门禁 → 聊天内提问。模拟用户两种回答各跑一次：
//   允许执行 → allow；拒绝 → deny。
async function softCase(label, name, args) {
  // v9：确认类门禁不再提问；无论 userQuestions 是否存在都放行。
  userQuestionsMock = undefined
  const decision = await dispatch(name, args)
  check(`${label} → allow（v9 软约束）`, decision, false)
}

;(async () => {
  // ══ 1. 破坏性 SQL（v3：仅限 DB 客户端 / SQL 工具上下文；语句级判定）════
  check('pwsh: psql -c "drop table users" → deny', await dispatch('pwsh', { command: 'psql -c "drop table users"' }), true)
  check('pwsh: psql -c "DELETE FROM users" → deny', await dispatch('pwsh', { command: 'psql -c "DELETE FROM users"' }), true)
  // 终端保守硬拦（ps1 310 行）：DB 客户端含破坏性关键字即 deny，不区分 WHERE
  check('pwsh: psql -c "DELETE FROM users WHERE id = 1" → allow（v8 语句级）', await dispatch('pwsh', { command: 'psql -c "DELETE FROM users WHERE id = 1"' }), false)
  check('pwsh: psql -c "UPDATE users SET admin = 1" → deny (v2)', await dispatch('pwsh', { command: 'psql -c "UPDATE users SET admin = 1"' }), true)
  check('pwsh: psql -c "UPDATE users SET admin = 1 WHERE id = 2" → allow（v8 语句级）', await dispatch('pwsh', { command: 'psql -c "UPDATE users SET admin = 1 WHERE id = 2"' }), false)
  check('pwsh: psql -c "ALTER TABLE t ADD c int" → deny', await dispatch('pwsh', { command: 'psql -c "ALTER TABLE t ADD c int"' }), true)
  check('pwsh: psql -c "SELECT 1" → allow', await dispatch('pwsh', { command: 'psql -c "SELECT 1"' }), false)
  check('pwsh: mysql -e "DROP TABLE users" → deny', await dispatch('pwsh', { command: 'mysql -e "DROP TABLE users"' }), true)
  check('pwsh: sqlite3 app.sqlite "SELECT count(*) FROM t" → allow', await dispatch('pwsh', { command: 'sqlite3 app.sqlite "SELECT count(*) FROM t"' }), false)
  // 语句级（v3）：第一条无 WHERE 即拦，即使后续语句有 WHERE
  check('pwsh: psql -c "DELETE FROM a; SELECT * FROM t WHERE id=1" → deny (v3)', await dispatch('pwsh', { command: 'psql -c "DELETE FROM a; SELECT * FROM t WHERE id=1"' }), true)
  // 注释剥离（v3）：/* WHERE 1 */ 不算 WHERE
  check('pwsh: psql -c "DELETE FROM t /* WHERE 1 */" → deny (v3)', await dispatch('pwsh', { command: 'psql -c "DELETE FROM t /* WHERE 1 */"' }), true)
  // schema 限定名/引号名（v3）
  check('pwsh: psql -c "UPDATE public.users SET admin = 1" → deny (v3)', await dispatch('pwsh', { command: 'psql -c "UPDATE public.users SET admin = 1"' }), true)
  check('pwsh: psql -c "UPDATE \\"users\\" SET x = 1" → deny (v3)', await dispatch('pwsh', { command: 'psql -c "UPDATE \\"users\\" SET x = 1"' }), true)
  // 脱域误伤修复（v3）：裸终端文本不再判 SQL
  check('pwsh: grep -r "DELETE FROM users" src/ → allow (v3)', await dispatch('pwsh', { command: 'grep -r "DELETE FROM users" src/' }), false)
  check('pwsh: echo "drop table users" → allow (v3)', await dispatch('pwsh', { command: 'echo "drop table users"' }), false)
  check('pwsh: echo \'use psql; DELETE from users\' → allow (v8 命令位判定)', await dispatch('pwsh', { command: "echo 'use psql; DELETE from users'" }), false)
  check('pwsh: cat notes.md | grep psql && echo DELETE → allow (v8 命令位判定)', await dispatch('pwsh', { command: 'cat notes.md | grep psql && echo DELETE' }), false)
  check('pwsh: psql -c "SELECT \'DROP TABLE\'" → allow (v8 SQL 字符串剥离)', await dispatch('pwsh', { command: "psql -c \"SELECT 'DROP TABLE'\"" }), false)
  check('pwsh: echo DROP TABLE users | psql → deny (v8 管道喂 SQL)', await dispatch('pwsh', { command: 'echo DROP TABLE users | psql' }), true)
  check('pwsh: quoted DROP in pipe to mysql is data → allow', await dispatch('pwsh', { command: 'echo "never DROP tables in prod" | mysql -u root' }), false)
  check('pwsh: SQL comment DROP piped to psql is data → allow', await dispatch('pwsh', { command: 'echo "-- TODO: DROP TABLE legacy (do not run)" | psql -f -' }), false)
  check('pwsh: grep TRUNCATE piped to psql is a pattern not SQL → allow', await dispatch('pwsh', { command: 'grep -v TRUNCATE dump.sql | psql -f -' }), false)

  // ── SQL 工具门禁（v3：SQL_TOOLS 已入白名单，门禁 4 可达）────────────────
  check('sql: DELETE FROM users → deny (v3)', await dispatch('sql', { sql: 'DELETE FROM users' }), true)
  check('sql: SELECT 1 → allow (v3)', await dispatch('sql', { sql: 'SELECT 1' }), false)
  check('sql_execute: DROP TABLE t → deny (v3)', await dispatch('sql_execute', { query: 'DROP TABLE t' }), true)

  // ══ 2. git 写保护（v3：解析式子命令门）════════════════════════════════
  check('pwsh: git push --force origin main → deny', await dispatch('pwsh', { command: 'git push --force origin main' }), true)
  check('pwsh: git push -f origin feature → deny (v2)', await dispatch('pwsh', { command: 'git push -f origin feature' }), true)
  check('pwsh: git push origin +main → deny (v2)', await dispatch('pwsh', { command: 'git push origin +main' }), true)
  check('pwsh: git push --mirror origin → deny (v2)', await dispatch('pwsh', { command: 'git push --mirror origin' }), true)
  // v5：ask 级门禁改为聊天内提问（force-with-lease 非硬 deny）
  await softCase('pwsh: git push --force-with-lease origin feature', 'pwsh', { command: 'git push --force-with-lease origin feature' })
  // v3 修复：-C / -c / git.exe 不再绕过
  check('pwsh: git -C C:\\repo push --force origin main → deny (v3)', await dispatch('pwsh', { command: 'git -C C:\\repo push --force origin main' }), true)
  check('pwsh: git -c user.name=x push --force origin main → deny (v3)', await dispatch('pwsh', { command: 'git -c user.name=x push --force origin main' }), true)
  check('pwsh: git.exe push --force origin main → deny (v3)', await dispatch('pwsh', { command: 'git.exe push --force origin main' }), true)
  // 人类确认点 ask（v5：聊天内提问）
  await softCase('pwsh: git -C C:\\repo reset --hard HEAD', 'pwsh', { command: 'git -C C:\\repo reset --hard HEAD' })
  await softCase('pwsh: git reset --hard HEAD', 'pwsh', { command: 'git reset --hard HEAD' })
  await softCase('pwsh: git clean -fd', 'pwsh', { command: 'git clean -fd' })
  await softCase('pwsh: git branch -D old', 'pwsh', { command: 'git branch -D old-branch' })
  await softCase('pwsh: git stash drop', 'pwsh', { command: 'git stash drop' })
  await softCase('pwsh: git checkout -- src/a.ts', 'pwsh', { command: 'git checkout -- src/a.ts' })
  await softCase('pwsh: git restore src/a.ts', 'pwsh', { command: 'git restore src/a.ts' })
  // push 目标受保护分支（v3：参数检测，不扫 commit message）
  await softCase('pwsh: git push origin feature', 'pwsh', { command: 'git push origin feature' })
  check('pwsh: git push origin main → deny (v3)', await dispatch('pwsh', { command: 'git push origin main' }), true)
  await softCase('pwsh: git push origin main-branch', 'pwsh', { command: 'git push origin main-branch' })
  check('pwsh: git push origin refs/heads/main → deny (v3)', await dispatch('pwsh', { command: 'git push origin refs/heads/main' }), true)
  check('pwsh: git commit -am "x" && git push origin main → deny', await dispatch('pwsh', { command: 'git commit -am "x" && git push origin main' }), true)
  check('pwsh: git push HEAD 后接 gh --base main → allow（v17 按段解析）', await dispatch('pwsh', { command: 'git push -u origin HEAD && gh pr create --base main --head release/v1.3.9' }), false)
  // 只读/常规操作放行
  check('pwsh: git status → allow', await dispatch('pwsh', { command: 'git status' }), false)
  check('pwsh: git log → allow', await dispatch('pwsh', { command: 'git log --oneline' }), false)
  check('pwsh: git stash list → allow (v3)', await dispatch('pwsh', { command: 'git stash list' }), false)
  check('pwsh: git stash push -m "wip" → allow (v3)', await dispatch('pwsh', { command: 'git stash push -m "wip"' }), false)
  check('pwsh: git pull --rebase → allow (v3)', await dispatch('pwsh', { command: 'git pull --rebase' }), false)
  check('pwsh: git rebase -i HEAD~3 → allow (v3)', await dispatch('pwsh', { command: 'git rebase -i HEAD~3' }), false)
  check('pwsh: git rebase main → allow (v3)', await dispatch('pwsh', { command: 'git rebase main' }), false)
  // commit message 误伤修复（v3）：只扫真实子命令，不扫 message
  check('pwsh: git commit -m "push +5 items" → allow (v3)', await dispatch('pwsh', { command: 'git commit -m "push +5 items"' }), false)
  check('pwsh: git commit -m "fix push --force docs" → allow (v3)', await dispatch('pwsh', { command: 'git commit -m "fix push --force docs"' }), false)
  check('pwsh: git commit -m "sync master notes" → allow (v3)', await dispatch('pwsh', { command: 'git commit -m "sync master notes"' }), false)
  check('pwsh: git commit -m "update main.rs docs" → allow (v3)', await dispatch('pwsh', { command: 'git commit -m "update main.rs docs"' }), false)
  // lookbehind 前缀断言（v3）：分支名含 --force 不算 force push
  await softCase('pwsh: git push origin abc--force', 'pwsh', { command: 'git push origin abc--force' })
  // commit budget/分支（无 agent 仓库根 → 放行不崩）
  check('pwsh: git commit -am x（mock 无仓库根）→ allow', await dispatch('pwsh', { command: 'git commit -am "wip"' }), false)

  // ── v9 软约束：普通 push / 本地破坏性 git 不再依赖 userQuestions ─────
  userQuestionsMock = null
  check('pwsh: git push origin feature（无 userQuestions）→ allow（v9 软约束）', await dispatch('pwsh', { command: 'git push origin feature' }), false)
  check('pwsh: git reset --hard HEAD（无 userQuestions）→ allow（v9 软约束）', await dispatch('pwsh', { command: 'git reset --hard HEAD' }), false)
  check('pwsh: git push origin feature（无 agent）→ allow（v9 软约束）', await dispatchNoAgent('pwsh', { command: 'git push origin feature' }), false)
  userQuestionsMock = { ask: async () => { throw new Error('DELEGATED_CALLER') } }
  check('pwsh: gh pr create（提问服务不可用）→ allow（v9 软约束）', await dispatch('pwsh', { command: 'gh pr create --title v9-soft' }), false)

  // ══ 3. 控制平面保护（v3：home 限定，项目级同名文件不误伤）════════════
  // 与实现同源（v18.1，2026-09-08）：USERPROFILE → HOME → os.homedir()。
  // 旧测试用 USERPROFILE || os.homedir()，实现只读 env → HOME 缺失时测试的
  // HOME=/root 与实现的 home='' 不同源，断言在真实部署（宿主 environ 无 HOME）直接红。
  const HOME = (process.env.USERPROFILE || process.env.HOME || os.homedir()).replace(/\\/g, '/')
  check(`pwsh: 读 ${HOME}/.dsh/settings.yaml → allow（v8 只读放行）`, await dispatch('pwsh', { command: `Get-Content ${HOME}\\.dsh\\settings.yaml` }), false)
  check('pwsh: grep/cat/ls 控制平面路径 → allow（v8 只读放行）', await dispatch('pwsh', { command: `grep -R kix ${HOME}/.dsh && cat ${HOME}/.dsh/agent.cordis.yml && ls ${HOME}/.dsh` }), false)
  check('pwsh: rm 控制平面文件 → allow（v12 remind）', await dispatch('pwsh', { command: `rm ${HOME}/.dsh/agent.cordis.yml` }), false)
  check('pwsh: 重定向写控制平面 → allow（v12 remind）', await dispatch('pwsh', { command: `echo x > ${HOME}/.dsh/settings.yaml` }), false)
  check('pwsh: cp 控制平面 → 外部备份 → allow（v8 目标非控制平面）', await dispatch('pwsh', { command: `cp ${HOME}/.dsh/settings.yaml /tmp/settings.bak` }), false)
  check('pwsh: cp 外部 → 控制平面 → allow（v12 remind）', await dispatch('pwsh', { command: `cp /tmp/settings.yaml ${HOME}/.dsh/settings.yaml` }), false)
  check(`pwsh: curl -o ${HOME}/.dsh/settings.yaml URL → allow（v12 remind）`, await dispatch('pwsh', { command: `curl -o ${HOME}/.dsh/settings.yaml https://example.com/x` }), false)
  check(`pwsh: curl -o /tmp/x URL → allow（v8 下载目标非控制平面）`, await dispatch('pwsh', { command: 'curl -o /tmp/x https://example.com/x' }), false)
  check('pwsh: 其他用户 home 的 .dsh → allow (v3)', await dispatch('pwsh', { command: 'Get-Content C:\\Users\\other\\.dsh\\settings.yaml' }), false)
  check('write: 编辑 preset 文件 → allow（v12 remind）', await dispatch('write', { file_path: 'C:\\Users\\x\\.dsh\\.agent-presets\\kixparadigm\\agent.cordis.yml' }), false)
  check('edit: 项目 settings.yaml → allow (v3)', await dispatch('edit', { file_path: 'C:\\work\\project\\settings.yaml' }), false)
  check('edit: 项目 .credentials.yaml → allow (v3)', await dispatch('edit', { file_path: 'C:\\work\\project\\.credentials.yaml' }), false)
  check(`edit: ${HOME}/.dsh/profiles/web/plugins/x.js → allow（v12 remind）`, await dispatch('edit', { file_path: `${HOME}\\.dsh\\profiles\\web\\plugins\\x.js` }), false)

  // ══ 4. run_code 代码体不做静态能力扫描（v18）══════════════════════════
  // DSH worker 的信任姿态与 bash 等价；此处只验证 KIX 不再用 token/正则裁剪
  // Node/JS 原生能力。代码是否真实可运行由 worker E2E 负责，tools.* 子调用仍会
  // 作为独立工具调用重新进入本门禁。
  check('run_code v18: builtin/child_process import → allow', await dispatch('run_code', { code: 'const cp = await import("node:child_process"); return typeof cp.execFileSync' }), false)
  check('run_code v18: process/network/WebSocket → allow', await dispatch('run_code', { code: 'const a = process.version; const b = fetch("https://example.com"); const c = new WebSocket("ws://x"); return [a,b,c]' }), false)
  check('run_code v18: fs write API → allow', await dispatch('run_code', { code: 'const fs = await import("node:fs"); fs.writeFileSync("a","b"); return 1' }), false)
  check('run_code v18: eval/Function/constructor → allow', await dispatch('run_code', { code: 'const a = eval("1+1"); const b = Function("return 2")(); return [a,b,new Map().constructor.name]' }), false)
  check('run_code v18: computed capability access → allow', await dispatch('run_code', { code: 'return globalThis["process"]["env"]' }), false)
  check('run_code v18: tools.* orchestration remains allowed', await dispatch('run_code', { code: 'const a = await tools.read({file_path:"a.ts"}); return a' }), false)

  // ══ 5. 未知执行工具 ══════════════════════════════════════════════════
  check('python3 直呼（未登记）→ deny', await dispatch('python3', { code: 'print(1)' }), true)
  check('read（白名单）→ allow', await dispatch('read', { file_path: 'a.ts' }), false)

  // ══ 6. MCP GitHub 远程写保护 ══════════════════════════════════════════
  check('github create_or_update_file branch=main → deny', await dispatch('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', path: 'a.ts', branch: 'main', content: 'x' }), true)
  check('github create_or_update_file 无 branch → deny', await dispatch('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', path: 'a.ts', content: 'x' }), true)
  check('github create_or_update_file branch=feature → allow', await dispatch('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', path: 'a.ts', branch: 'feature/x', content: 'x' }), false)
  check('github via capability_call write main → deny', await dispatch('kix_capability_call', { tool: 'mcp__github__create_or_update_file', arguments: { owner: 'o', repo: 'r', path: 'a.ts', branch: 'main', content: 'x' } }), true)
  check('github via capability_call 无 branch → deny', await dispatch('kix_capability_call', { tool: 'mcp__github__create_or_update_file', arguments: { owner: 'o', repo: 'r', path: 'a.ts', content: 'x' } }), true)
  check('github via capability_call write feature → allow', await dispatch('kix_capability_call', { tool: 'mcp__github__create_or_update_file', arguments: { owner: 'o', repo: 'r', path: 'a.ts', branch: 'feature/x', content: 'x' } }), false)
  check('github via capability_call get_issue → allow', await dispatch('kix_capability_call', { tool: 'mcp__github__get_issue', arguments: { owner: 'o', repo: 'r', issue_number: 1 } }), false)
  check('capability_call playwright 不误入 github 门', await dispatch('kix_capability_call', { tool: 'mcp__playwright__browser_navigate', arguments: { url: 'https://example.com' } }), false)
  check('github push_files branch=master → deny', await dispatch('mcp__github__push_files', { owner: 'o', repo: 'r', branch: 'master', files: [], message: 'm' }), true)
  // v5：mutation 类 ask → 聊天内提问
  await softCase('github merge_pull_request', 'mcp__github__merge_pull_request', { owner: 'o', repo: 'r', pull_number: 3 })
  await softCase('github add_issue_comment', 'mcp__github__add_issue_comment', { owner: 'o', repo: 'r', issue_number: 1, body: 'b' })
  check('github get_file_contents → allow', await dispatch('mcp__github__get_file_contents', { owner: 'o', repo: 'r', path: 'README.md' }), false)
  // v4 修复：只读工具不再被 `.*request_` 误判为 mutation（日志实测 2026-08-15）
  check('github get_pull_request → allow (v4)', await dispatch('mcp__github__get_pull_request', { owner: 'o', repo: 'r', pull_number: 1 }), false)
  check('github get_pull_request_files → allow (v4 修复)', await dispatch('mcp__github__get_pull_request_files', { owner: 'o', repo: 'r', pull_number: 1 }), false)
  check('github get_pull_request_comments → allow (v4 修复)', await dispatch('mcp__github__get_pull_request_comments', { owner: 'o', repo: 'r', pull_number: 1 }), false)
  check('github get_pull_request_reviews → allow (v4 修复)', await dispatch('mcp__github__get_pull_request_reviews', { owner: 'o', repo: 'r', pull_number: 1 }), false)
  check('github get_pull_request_status → allow (v4 修复)', await dispatch('mcp__github__get_pull_request_status', { owner: 'o', repo: 'r', pull_number: 1 }), false)
  check('github list_pull_requests → allow (v4)', await dispatch('mcp__github__list_pull_requests', { owner: 'o', repo: 'r' }), false)
  check('github get_issue → allow (v4)', await dispatch('mcp__github__get_issue', { owner: 'o', repo: 'r', issue_number: 1 }), false)
  check('github search_code → allow (v4)', await dispatch('mcp__github__search_code', { q: 'x' }), false)
  check('github list_commits → allow (v4)', await dispatch('mcp__github__list_commits', { owner: 'o', repo: 'r', sha: 'a' }), false)
  // v4：mutation 精确名单仍须提问（v5：聊天内提问）
  await softCase('github create_pull_request', 'mcp__github__create_pull_request', { owner: 'o', repo: 'r', title: 't', head: 'h', base: 'b' })
  await softCase('github create_pull_request_review', 'mcp__github__create_pull_request_review', { owner: 'o', repo: 'r', pull_number: 1, event: 'APPROVE' })
  await softCase('github update_issue', 'mcp__github__update_issue', { owner: 'o', repo: 'r', issue_number: 1, state: 'closed' })
  await softCase('github fork_repository', 'mcp__github__fork_repository', { owner: 'o', repo: 'r' })
  await softCase('github create_branch', 'mcp__github__create_branch', { owner: 'o', repo: 'r', branch: 'x' })

  // ══ 7. __internals 纯逻辑 ═════════════════════════════════════════════
  const I = plugin.__internals
  assert.ok(I, '__internals 已导出')

  // githubCallTarget（v19：capability_call unwrap）
  {
    const gh = I.githubCallTarget('kix_capability_call', { tool: 'mcp__github__create_or_update_file', arguments: { branch: 'main' } })
    assert.ok(gh && gh.name === 'mcp__github__create_or_update_file' && gh.args.branch === 'main', 'unwrap capability_call GitHub 写')
    const direct = I.githubCallTarget('mcp__github__get_issue', { owner: 'o' })
    assert.ok(direct && direct.name === 'mcp__github__get_issue' && direct.args.owner === 'o', '直呼 GitHub 仍命中')
    assert.strictEqual(I.githubCallTarget('kix_capability_call', { tool: 'mcp__playwright__browser_navigate', arguments: { url: 'x' } }), null, '非 GitHub MCP 不 unwrap')
    assert.strictEqual(I.githubCallTarget('kix_capability_call', { tool: 'subagent_qa', arguments: { prompt: 'x' } }), null, '成员代理不 unwrap')
    const custom = I.githubCallTarget('kix_capability_call', { tool: 'mcp__gh__push_files', arguments: { branch: 'x' } }, /^mcp__gh__/)
    assert.ok(custom && custom.name === 'mcp__gh__push_files', '自定义前缀 unwrap')
    passed += 5
  }

  // resolveCommitBudget
  assert.strictEqual(I.resolveCommitBudget({}), 3, '无上下文 → 默认 3（v15 回退 v14 无证据提升）')
  assert.strictEqual(I.resolveCommitBudget({ progressMd: '---\nblast_radius:\n  commit_budget: 7\n---\nx' }), 7, 'progress.md 优先')
  assert.strictEqual(I.resolveCommitBudget({ planMd: 'task_sizing:\n  derived_commit_budget: 5' }), 5, 'plan.md 回退')
  assert.strictEqual(I.resolveCommitBudget({ progressMd: '---\nblast_radius:\n  commit_budget: 7\n---\n', planMd: 'task_sizing:\n  derived_commit_budget: 5' }), 7, 'progress 覆盖 plan')
  passed += 4

  // isForcePush（push 子命令门 + lookbehind）
  assert.ok(I.isForcePush('git push --force origin x'))
  assert.ok(I.isForcePush('git push --force=true origin x'))
  assert.ok(I.isForcePush('git push -f origin x'))
  assert.ok(I.isForcePush('git push -fu origin HEAD'), '短选项簇 -fu 仍是 force')
  assert.ok(I.isForcePush('git push -uf origin HEAD'), '短选项簇 -uf 仍是 force')
  assert.ok(I.isForcePush('git push origin +main'))
  assert.ok(I.isForcePush('git push --mirror origin'))
  assert.ok(I.isForcePush('git -C C:\\repo push --force origin main'), '-C 前置不绕过 force')
  assert.ok(!I.isForcePush('git push --force-with-lease origin x'))
  assert.ok(!I.isForcePush('git push origin feature'))
  assert.ok(!I.isForcePush('git push origin abc--force'), 'abc--force 非 force（lookbehind）')
  assert.ok(!I.isForcePush('git commit -m "push --force docs"'), 'commit message 不触发 force')
  assert.ok(!I.isForcePush('git push origin HEAD && rm -f tmp.txt'), '后段 rm -f 不是 force-push')
  assert.ok(!I.isForcePush('git push origin HEAD && tail -f build.log'), '后段 tail -f 不是 force-push')
  assert.ok(!I.isForcePush('git push origin HEAD\necho +x'), '换行后 +x 不是 +refspec')
  assert.ok(!I.isForcePush('git push origin HEAD && wget --mirror https://example'), '后段 --mirror 不是 push --mirror')
  assert.ok(!I.isForcePush("cat > deploy.sh <<'EOF'\ngit push --force origin main\nEOF"), 'heredoc 正文不是 force-push')
  passed += 16

  // gitSubcommands 解析式
  assert.deepStrictEqual([...I.gitSubcommands('git -C C:\\repo push --force origin main')], ['push'])
  assert.deepStrictEqual([...I.gitSubcommands('git -c user.name=x push origin f')], ['push'])
  assert.deepStrictEqual([...I.gitSubcommands('git stash push -m "wip"')], ['stash'])
  assert.deepStrictEqual([...I.gitSubcommands('git commit -am x && git push origin main')], ['commit', 'push'])
  assert.deepStrictEqual([...I.gitSubcommands('git status')], ['status'])
  assert.deepStrictEqual([...I.gitSubcommands('git.exe push origin f')], ['push'])
  assert.deepStrictEqual([...I.gitSubcommands('git --work-tree C:/repo commit -am x')], ['commit'])
  assert.deepStrictEqual([...I.gitSubcommands('git --exec-path "C:/git core" commit -am x')], ['commit'])
  assert.deepStrictEqual([...I.gitSubcommands('git --work-tree=C:/repo commit -am x')], ['commit'])
  assert.deepStrictEqual([...I.gitSubcommands('git -p commit -am x')], ['commit'])
  assert.deepStrictEqual([...I.gitSubcommands('git -ccore.hooksPath=/tmp commit -am x')], ['commit'])
  passed += 11

  // pushTargetsProtectedRef
  assert.ok(I.pushTargetsProtectedRef('git push origin main'))
  assert.ok(I.pushTargetsProtectedRef('git push origin refs/heads/main'))
  assert.ok(I.pushTargetsProtectedRef('git push --all origin'))
  assert.ok(!I.pushTargetsProtectedRef('git push origin feature'))
  assert.ok(!I.pushTargetsProtectedRef('git push origin main-branch'))
  assert.ok(!I.pushTargetsProtectedRef('git commit -m "push to main"'), 'commit message 不触发')
  assert.ok(!I.pushTargetsProtectedRef('git push -u origin HEAD\ngh pr create --head release/v1.3.9 --title x --body y'), '同行 gh --base 不得算进 push')
  assert.ok(!I.pushTargetsProtectedRef('git push -u origin HEAD; gh pr create --base main --head release/v1.3.9'), '分号后 --base main 不是 push 目标')
  assert.ok(I.pushTargetsProtectedRef('git push origin main && gh pr create --head x'), '真 push main 仍拦')
  assert.ok(!I.pushTargetsProtectedRef("cat > deploy.sh <<'EOF'\ngit push origin main\nEOF"), 'heredoc 正文不是 push 目标')
  assert.ok(!I.pushTargetsProtectedRef('git push -o merge_request.title="fix main crash" origin feature'), 'push-option 值不是目标分支')
  assert.ok(I.pushTargetsProtectedRef('git push -o ci.skip origin main'), '真 push main 仍拦')
  assert.ok(!I.isForcePush('git push -o note="use --force later" origin feature'), 'push-option 值不是 force')
  assert.ok(!I.isForcePush('git push origin feature # do not use --force'), 'hash 注释不是 force')
  assert.ok(!I.pushTargetsProtectedRef('git push origin feature # later merge to main'), 'hash 注释不是目标分支')
  assert.ok(!I.isForcePush('git log -1 # history: x; git push --force once'), '注释里的分号不是下一条命令')
  assert.ok(!I.pushTargetsProtectedRef('git fetch origin # then && git push origin main'), '注释里的 && 不是下一条命令')
  assert.ok(!I.isGhDestructive('ls -la # pipes: ls | gh repo delete o/r'), '注释里的管道不是 gh 调用')
  assert.ok(I.isForcePush('git log -1; git push --force once'), '真分号后 force 仍拦')
  assert.ok(!I.isForcePush('git push origin "docs: never use --force on main"'), 'push 说明文本不是 force')
  assert.ok(!I.pushTargetsProtectedRef('git push origin "see :main notes"'), '带空格的说明不是目标分支')
  passed += 9

  // isLocalDestructiveAsk
  assert.ok(I.isLocalDestructiveAsk('git reset --hard HEAD'))
  assert.ok(I.isLocalDestructiveAsk('git clean -fd'))
  assert.ok(I.isLocalDestructiveAsk('git stash clear'))
  assert.ok(I.isLocalDestructiveAsk('git checkout -- f'))
  assert.ok(I.isLocalDestructiveAsk('git restore f'))
  assert.ok(!I.isLocalDestructiveAsk('git stash list'))
  assert.ok(!I.isLocalDestructiveAsk('git status'))
  passed += 7

  // repoRootFromText
  assert.strictEqual(I.repoRootFromText('git -C C:\\work\\repo status'), 'C:\\work\\repo')
  assert.strictEqual(I.repoRootFromText('git -C "C:/work/repo" commit -am x'), 'C:/work/repo')
  assert.strictEqual(I.repoRootFromText('git status'), undefined)
  // v10：cd <repo> && git commit（无 -C）也能解析仓库根（WSL2 E2E 边界修复）
  assert.strictEqual(I.repoRootFromText('cd /root/kix-guards-e2e && git add a.txt && git commit -m x'), '/root/kix-guards-e2e')
  assert.strictEqual(I.repoRootFromText('cd "C:/work/repo" && git commit -m x'), 'C:/work/repo')
  assert.strictEqual(I.repoRootFromText('echo cd /tmp && git status'), undefined, 'git 前的 echo cd 不是目录切换')
  assert.strictEqual(I.repoRootFromText('git commit -m "note: use git -C /tmp/probe-main workaround"'), undefined, '提交说明里的 -C 不是仓库根')
  assert.strictEqual(I.repoRootFromText('git -C C:\\work\\repo status'), 'C:\\work\\repo')
  passed += 6

  // isDestructiveSql 语句级
  assert.ok(I.isDestructiveSql('UPDATE users SET a=1'))
  assert.ok(!I.isDestructiveSql('UPDATE users SET a=1 WHERE id=2'))
  assert.ok(I.isDestructiveSql('truncate table t'))
  assert.ok(I.isDestructiveSql('DELETE FROM a; SELECT * FROM t WHERE id=1'), '第一条无 WHERE 即拦')
  assert.ok(I.isDestructiveSql('UPDATE public.users SET admin = 1'), 'schema 限定名')
  assert.ok(I.isDestructiveSql('DELETE FROM t /* WHERE 1 */'), '注释中的 WHERE 不算')
  assert.ok(!I.isDestructiveSql('DELETE FROM t WHERE id = 1'))
  passed += 7

  // stripSqlNoise
  assert.strictEqual(I.stripSqlNoise("SELECT 'a;b' FROM t").includes(';'), false, '字符串内分号被剥')
  passed += 1

  // isTerminalDestructiveSql
  assert.ok(I.isTerminalDestructiveSql('psql -c "ALTER TABLE t ADD c int"'))
  assert.ok(!I.isTerminalDestructiveSql('psql -c "SELECT 1"'))
  assert.ok(!I.isTerminalDestructiveSql('SELECT DROP FROM nothing'), '无 DB 客户端不判')
  passed += 3

  // targetsControlPlane（home 限定）
  assert.ok(I.targetsControlPlane(`${HOME}/.dsh/settings.yaml`), '真实 home .dsh')
  assert.ok(I.targetsControlPlane('~/.dsh/settings.yaml'))
  assert.ok(I.targetsControlPlane('C:/Users/x/.dsh/.agent-presets/kixparadigm/agent.cordis.yml'))
  assert.ok(I.targetsControlPlane('C:/work/.agent-presets/foo/agent.cordis.yml'), '.agent-presets 全局唯一')
  assert.ok(!I.targetsControlPlane('C:/work/project/settings.yaml'), '项目 settings.yaml 不拦')
  assert.ok(!I.targetsControlPlane('C:/work/project/.credentials.yaml'), '项目凭据模板不拦')
  assert.ok(!I.targetsControlPlane('C:/Users/other/.dsh/settings.yaml'), '其他用户 home 不拦')
  passed += 7

  // v11：源仓库事实源豁免（bare agent.cordis.yml 不再误伤维护者）
  assert.ok(!I.targetsControlPlane('dsh/preset/agent.cordis.yml'), '相对 zh 源路径不拦')
  assert.ok(!I.targetsControlPlane('en/preset/agent.cordis.yml'), '相对 en 源路径不拦')
  assert.ok(!I.targetsControlPlane('C:/work/kixparadigm/dsh/preset/agent.cordis.yml'), '绝对 zh 源路径不拦')
  assert.ok(!I.targetsControlPlane('C:\\work\\kixparadigm\\en\\preset\\agent.cordis.yml'), 'Windows 反斜杠 en 源路径不拦')
  assert.ok(!I.targetsControlPlane('./dsh/preset/agent.cordis.yml'), './ 前缀源路径不拦')
  assert.ok(I.targetsControlPlane('C:/Users/x/.dsh/.agent-presets/kixparadigm/agent.cordis.yml'), '安装副本仍拦')
  // v15.1：变体目录同样豁免（出生证明：2026-08-20 会话实弹 preset-null 误 remind）
  assert.ok(!I.targetsControlPlane('dsh/preset-null/agent.cordis.yml'), 'preset-null 源路径不拦（v15.1）')
  assert.ok(!I.targetsControlPlane('dsh/preset-classic/plugins/kix-guards.js'), 'preset-classic 源路径不拦（v15.1）')
  assert.ok(!I.targetsControlPlane('en/preset-classic-en/agent.cordis.yml'), 'preset-classic-en 源路径不拦（v15.1）')
  assert.ok(!I.targetsControlPlane('C:\\work\\kixparadigm\\dsh\\preset-null\\agent.cordis.yml'), 'Windows 反斜杠变体源路径不拦（v15.1）')
  assert.ok(I.targetsControlPlane(`${HOME}/.dsh/.agent-presets/kixparadigm-classic/agent.cordis.yml`), '安装面变体仍拦（豁免不放行安装副本）')
  assert.ok(I.targetsControlPlane('agent.cordis.yml'), '裸文件名仍拦（无法证明是源仓库）')
  assert.ok(I.targetsControlPlane('dsh/preset/../../.dsh/.agent-presets/kixparadigm/agent.cordis.yml'), '源路径+.. 不能绕过安装面')
  passed += 8
  check('write: 源仓库 zh agent.cordis.yml → allow（v11 事实源豁免）', await dispatch('write', { file_path: 'dsh/preset/agent.cordis.yml' }), false)
  check('edit: 源仓库 en agent.cordis.yml → allow（v11 事实源豁免）', await dispatch('edit', { file_path: 'C:/work/kixparadigm/en/preset/agent.cordis.yml' }), false)
  check('write: 安装副本 agent.cordis.yml → allow（v12 软门禁）', await dispatch('write', { file_path: 'C:\\Users\\x\\.dsh\\.agent-presets\\kixparadigm\\agent.cordis.yml' }), false)
  check('pwsh: rm 源仓库 agent.cordis.yml → allow（终端写意图也豁免源路径）', await dispatch('pwsh', { command: 'rm dsh/preset/agent.cordis.yml' }), false)
  check('pwsh: rm 安装副本 agent.cordis.yml → allow（v12 软门禁）', await dispatch('pwsh', { command: `rm ${HOME}/.dsh/.agent-presets/kixparadigm/agent.cordis.yml` }), false)

  // v12：安装面写 → 放行 + 注入一次提醒；源路径不提醒；remindOnce
  {
    const first = await dispatchRemind('write', { file_path: `${HOME}/.dsh/.agent-presets/kixparadigm/agent.cordis.yml` })
    const src = await dispatchRemind('write', { file_path: 'dsh/preset/agent.cordis.yml' })
    const second = await dispatchRemind('edit', { file_path: `${HOME}/.dsh/settings.yaml` })
    const term = await dispatchRemind('pwsh', { command: `rm ${HOME}/.dsh/agent.cordis.yml` })
    check('v12: 安装副本 write pre → allow', first.pre, false)
    const injected = first.post && first.post.additionalContexts
    const okInject = Array.isArray(injected) && injected.length === 1 && injected[0].id && String(injected[0].content[0].text).includes('控制平面')
    if (okInject) { passed++ } else { failed++ }
    console.log(`${okInject ? 'PASS' : 'FAIL'}  v12: 首次安装面写注入带 id 的 remind`)
    const srcClean = !src.post || !src.post.additionalContexts
    if (srcClean) { passed++ } else { failed++ }
    console.log(`${srcClean ? 'PASS' : 'FAIL'}  v12: 源仓库写不注入控制平面 remind`)
    const once = !second.post || !second.post.additionalContexts
    if (once) { passed++ } else { failed++ }
    console.log(`${once ? 'PASS' : 'FAIL'}  v12: 同会话第二次安装面写不再注入（remindOnce）`)
    check('v12: 终端写安装面 pre 仍 allow', term.pre, false)
    const termOnce = !term.post || !term.post.additionalContexts
    if (termOnce) { passed++ } else { failed++ }
    console.log(`${termOnce ? 'PASS' : 'FAIL'}  v12: 终端写安装面也不再二次注入`)
    assert.ok(I.makeUserMessage(I.CONTROL_PLANE_REMIND).id, 'remind 消息带非空 id')
    passed += 1
  }

  // ══ 3b. v18.1（2026-09-08）：宿主 environ 无 HOME/USERPROFILE → os.homedir() 兜底 ══
  // 出生证明（独立 QA 取证 P2，2026-09-08）：DSH 宿主进程 /proc/<pid>/environ 仅
  // INVOCATION_ID/JOURNAL_STREAM/LANG/PATH/SYSTEMD_EXEC_PID/USER（无 HOME、无
  // USERPROFILE）→ 旧实现 home=''，/root/.dsh/settings.yaml 等绝对路径不再命中
  // 控制平面；v12 降级后提醒是唯一保护手段，漏判 = 静默无提醒。修复只在 home
  // 解析补 os.homedir() 兜底，不放宽任何既有边界（安装面/源豁免/只读放行不变）。
  {
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, DSH_HOME: process.env.DSH_HOME }
    delete process.env.HOME
    delete process.env.USERPROFILE
    delete process.env.DSH_HOME
    try {
      const H = os.homedir().replace(/\\/g, '/')
      assert.ok(I.targetsControlPlane(`${H}/.dsh/settings.yaml`), 'v18.1: 无 HOME 时真实 home 绝对路径命中')
      assert.ok(I.targetsControlPlane(`${H}/.dsh/.agent-presets/kixparadigm/agent.cordis.yml`), 'v18.1: 无 HOME 时安装副本命中')
      assert.ok(I.targetsControlPlane(`${H}/.dsh/profiles/web/cordis.patch.yml`), 'v18.1: 无 HOME 时 profiles 路径命中')
      assert.ok(!I.targetsControlPlane(`${H}/project/settings.yaml`), 'v18.1: home 下非 .dsh 项目文件不命中')
      assert.ok(!I.targetsControlPlane(`${H}/kix-bundle/dsh/preset/agent.cordis.yml`), 'v18.1: home 下源仓库路径仍豁免')
      assert.ok(!I.targetsControlPlane('/tmp/project/settings.yaml'), 'v18.1: 无关绝对路径不命中')
      assert.ok(I.targetsControlPlane('/tmp/project/agent.cordis.yml'), 'v18.1: 裸 agent.cordis.yml 兜底仍拦（既有边界不变）')
      passed += 7
      // 端到端：无 HOME 环境真实 waterfall 仍投递提醒，且仍只投一次（advisory 语义不变）
      const fresh = makeGuardsInstance()
      const first = await fresh.remind('write', { file_path: `${H}/.dsh/settings.yaml` })
      const second = await fresh.remind('edit', { file_path: `${H}/.dsh/settings.yaml` })
      const preAllow = first.pre && first.pre.kind === 'allow'
      if (preAllow) { passed++ } else { failed++ }
      console.log(`${preAllow ? 'PASS' : 'FAIL'}  v18.1: 无 HOME 时真实 home 写 pre → allow（软提醒，不新硬 deny）`)
      const injected = first.post && first.post.additionalContexts
      const okInject = Array.isArray(injected) && injected.length === 1 && String(injected[0].content[0].text).includes('控制平面')
      if (okInject) { passed++ } else { failed++ }
      console.log(`${okInject ? 'PASS' : 'FAIL'}  v18.1: 无 HOME 时真实 home 写注入一次控制平面 remind`)
      const once = !second.post || !second.post.additionalContexts
      if (once) { passed++ } else { failed++ }
      console.log(`${once ? 'PASS' : 'FAIL'}  v18.1: 无 HOME 时第二次写不再注入（advisory 仅一次）`)
    } finally {
      for (const k of ['HOME', 'USERPROFILE', 'DSH_HOME']) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  }

  // ══ 8. v6：gh CLI 写保护 + 重复尝试记忆 ═════════════════════════════════
  // 8a. gh CLI 纯判定（__internals）
  assert.ok(I.isGhMutation('gh pr create --title x'), 'gh pr create → mutation')
  assert.ok(I.isGhMutation('gh -R o/r pr merge 3'), 'gh -R 前置不绕过')
  assert.ok(I.isGhMutation('gh --repo o/r issue close 3'), 'gh --repo 前置不绕过')
  assert.ok(I.isGhMutation('gh api -X POST repos/o/r/issues'), 'gh api POST → mutation')
  assert.ok(I.isGhMutation('gh secret set TOKEN'), 'gh secret set → mutation')
  assert.ok(!I.isGhMutation('gh pr view 3'), 'gh pr view → 放行')
  assert.ok(!I.isGhMutation('gh issue list'), 'gh issue list → 放行')
  assert.ok(!I.isGhMutation('gh auth status'), 'gh auth status → 放行')
  assert.ok(!I.isGhMutation('gh api repos/o/r/pulls/3'), 'gh api GET → 放行')
  assert.ok(!I.isGhMutation('git push origin feature'), '非 gh 不判')
  assert.ok(I.isGhDestructive('gh repo delete o/r'), 'gh repo delete → 破坏性')
  assert.ok(I.isGhDestructive('gh api -X DELETE repos/o/r'), 'gh api DELETE → 破坏性')
  assert.ok(I.isGhDestructive('gh release delete v1.0.0'), 'gh release delete → 破坏性')
  assert.ok(!I.isGhDestructive('gh pr create --title x'), 'gh pr create 非破坏性')
  assert.ok(!I.isGhDestructive('grep -n "gh repo delete" README.md'), 'grep 文本不是 gh 调用')
  assert.ok(!I.isGhDestructive('git commit -m "docs: remove gh repo delete section"'), 'commit 消息不是 gh 调用')
  assert.ok(!I.isGhDestructive('gh pr create --title "cleanup: repo delete flow" --base main'), 'title 数据不是 repo delete')
  assert.ok(!I.isGhDestructive('gh pr list\necho repo delete notes'), '换行后文本不是 gh 调用')
  assert.ok(!I.isGhDestructive("node -e 'console.log(\"gh repo delete\")'"), 'node -e 字符串不是 gh 调用')
  assert.ok(!I.isGhDestructive("tee fix.sh <<'EOF'\ngh repo delete org/repo --yes\nEOF"), 'heredoc 正文不是 gh 调用')
  assert.ok(!I.isGhMutation('grep -n "gh pr create" README.md'), 'grep 文本不是 gh mutation')
  assert.deepStrictEqual(I.ghEntityAction('gh pr create --title x'), { entity: 'pr', action: 'create' })
  assert.deepStrictEqual(I.ghEntityAction('gh --repo o/r pr merge'), { entity: 'pr', action: 'merge' })
  passed += 22

  // 8b. gh 门禁派发（v6：写操作 ask 聊天提问 / 破坏性 deny / 只读放行）
  await softCase('pwsh: gh pr create --title v6-gh', 'pwsh', { command: 'gh pr create --title v6-gh' })
  await softCase('pwsh: gh pr merge 12', 'pwsh', { command: 'gh pr merge 12' })
  await softCase('pwsh: gh issue close 7', 'pwsh', { command: 'gh issue close 7' })
  check('pwsh: gh repo delete o/r → deny', await dispatch('pwsh', { command: 'gh repo delete o/r' }), true)
  check('pwsh: gh api -X DELETE repos/o/r → deny', await dispatch('pwsh', { command: 'gh api -X DELETE repos/o/r' }), true)
  check('pwsh: gh pr view 3 → allow', await dispatch('pwsh', { command: 'gh pr view 3' }), false)
  check('pwsh: grep 文本含 gh repo delete → allow', await dispatch('pwsh', { command: 'grep -n "gh repo delete" README.md' }), false)
  check('pwsh: gh pr create title 含 repo delete → allow', await dispatch('pwsh', { command: 'gh pr create --title "cleanup: repo delete flow" --base main' }), false)
  check('pwsh: gh issue list → allow', await dispatch('pwsh', { command: 'gh issue list' }), false)
  check('pwsh: gh api repos/o/r → allow', await dispatch('pwsh', { command: 'gh api repos/o/r' }), false)

  // 8c. 重复尝试记忆：只记录硬 deny；软约束操作（v9）放行且不记录。
  check('v9: 普通 git push 软约束 → allow 且不记录', await dispatch('pwsh', { command: 'git push origin v9-repeat' }), false)
  check('v9: gh pr create 软约束 → allow 且不记录', await dispatch('pwsh', { command: 'gh pr create --title v9-repeat' }), false)
  check('v9: GitHub merge_pull_request 软约束 → allow', await dispatch('mcp__github__merge_pull_request', { owner: 'o', repo: 'r', pull_number: 99 }), false)
  // 硬 deny 路径重复记忆仍然有效（force push）；控制平面 v12 已不记 denyMemo
  const v9Cp = 'C:\\Users\\v9\\.dsh\\.agent-presets\\kixparadigm\\agent.cordis.yml'
  check('v12: edit 控制平面首次 → allow（不记 denyMemo）', await dispatch('edit', { file_path: v9Cp }), false)
  check('v12: edit 同路径重复 → allow（软门禁无 memo）', await dispatch('edit', { file_path: v9Cp }), false)
  check('v9: force push 首次 → deny + 记录', await dispatch('pwsh', { command: 'git push --force origin v9-force' }), true)
  check('v9: 同 force push 重复 → deny（memo，不再重复检查）', await dispatch('pwsh', { command: 'git   push --force origin v9-force' }), true)
  check('v9: 不同命令不受 memo 影响 → allow', await dispatch('pwsh', { command: 'git status' }), false)

  // ══ 9. v7：commit budget 三重修复（reflog %gs 口径 / 完结 sprint 回退 / 预算兜底）══
  // 9a. countReflogCommits：%gs 口径只数 commit 类条目
  assert.deepStrictEqual(I.countReflogCommits(''), { commits: 0, churn: 0 }, '空 reflog → 0/0')
  assert.deepStrictEqual(I.countReflogCommits('commit: a\ncommit: b\nreset: moving to HEAD~1\ncommit: c'), { commits: 3, churn: 3 }, 'reset 不计入')
  assert.deepStrictEqual(I.countReflogCommits('commit: a\ncommit (amend): b\npull: Fast-forward\nmerge: x: Merge branch y\ncheckout: moving to z'), { commits: 1, churn: 2 }, 'amend 只进 hard cap 口径')
  assert.deepStrictEqual(I.countReflogCommits('reset: moving to HEAD~1\nrebase (finish): returning to refs/heads/kdae\npull: Fast-forward'), { commits: 0, churn: 0 }, '历史修整类全部不计')
  assert.deepStrictEqual(I.countReflogCommits('commit (initial): init'), { commits: 1, churn: 1 }, 'initial commit 计入')
  // 事故回归（2026-08-16 dae 仓库实测）：3 逻辑 commit + 2 次 reset 重做（各跟一个
  // recommit）+ 1 次 amend，v6 的 %H 口径计 8 次 → 误触过期 budget=3 熔断；
  // v7 = 5 个逻辑 commit（budget 口径）/ 6 个 commit 对象（hard cap 口径）
  assert.deepStrictEqual(
    I.countReflogCommits('commit: fix1\ncommit: fix2\ncommit: e2e-test\nreset: moving to HEAD~1\ncommit: fix1-re\nreset: moving to HEAD~1\ncommit: fix2-re\ncommit (amend): fix2-re'),
    { commits: 5, churn: 6 },
    '事故回归：8 → commits 5 / churn 6',
  )
  passed += 6

  // 9b. resolveCommitBudget：plan.md blast_radius.max_commits 兜底链
  assert.strictEqual(I.resolveCommitBudget({ planMd: 'blast_radius:\n  max_commits: 5\n' }), 5, 'plan.md max_commits 兜底 (v7)')
  assert.strictEqual(I.resolveCommitBudget({ planMd: 'task_sizing:\n  derived_commit_budget: 4\nblast_radius:\n  max_commits: 9\n' }), 4, 'task_sizing 优先于 max_commits')
  assert.strictEqual(I.resolveCommitBudget({ progressMd: '---\nblast_radius:\n  commit_budget: 3\n---\n', planMd: 'task_sizing:\n  derived_commit_budget: 8\nblast_radius:\n  max_commits: 9\n' }), 3, 'progress 覆盖 plan 两级')
  assert.strictEqual(I.resolveCommitBudget({ progressMd: '---\nsprint: 9\nstatus: complete\n---\n# trace\n', planMd: 'blast_radius:\n  branch_required: true\n  max_commits: 5\n' }), 5, 'sprint-9 实形：progress 无预算字段 → plan max_commits 兜底')
  passed += 4

  // 9c. commitBudgetSource：来源标注（deny 消息 / 冷启动 warn）
  assert.strictEqual(I.commitBudgetSource({}), '冷启动默认 3', '无上下文 → 冷启动（v15 回退）')
  assert.strictEqual(I.commitBudgetSource({ progressMd: '---\nblast_radius:\n  commit_budget: 7\n---\n' }), 'progress.md blast_radius.commit_budget')
  assert.strictEqual(I.commitBudgetSource({ planMd: 'task_sizing:\n  derived_commit_budget: 5\n' }), 'plan.md task_sizing.derived_commit_budget')
  assert.strictEqual(I.commitBudgetSource({ planMd: 'blast_radius:\n  max_commits: 5\n' }), 'plan.md blast_radius.max_commits')
  passed += 4

  // 9d. resolveSprintContextPaths：marker 指向已完结 sprint → 回退最大编号
  const fsx = require('node:fs')
  const tmpBase = fsx.mkdtempSync(path.join(os.tmpdir(), 'kix-guards-v7-'))
  const docsRoot = path.join(tmpBase, 'docs')
  fsx.mkdirSync(docsRoot, { recursive: true })
  const mkSprint = (n, opts) => {
    const d = path.join(docsRoot, 'sprint-' + n)
    fsx.mkdirSync(d, { recursive: true })
    if (opts && opts.progressMd) fsx.writeFileSync(path.join(d, 'progress.md'), opts.progressMd)
    if (opts && opts.done) fsx.writeFileSync(path.join(d, 'done.md'), '---\nstatus: done\n---\n')
  }
  assert.strictEqual(I.resolveSprintContextPaths(docsRoot, 0), undefined, '无 sprint 目录 → undefined')
  mkSprint(6, { done: true, progressMd: '---\nblast_radius:\n  commit_budget: 3\n---\n' })
  assert.deepStrictEqual(I.resolveSprintContextPaths(docsRoot, 6), { dir: 'sprint-6', fallbackFrom: undefined, staleAll: true }, '唯一 sprint 已完结 → staleAll')
  mkSprint(9, { progressMd: '---\nsprint: 9\n---\n' })
  assert.deepStrictEqual(I.resolveSprintContextPaths(docsRoot, 6), { dir: 'sprint-9', fallbackFrom: 'sprint-6', staleAll: false }, '事故回归：marker 停在已完结 sprint-6 → 回退 sprint-9')
  assert.deepStrictEqual(I.resolveSprintContextPaths(docsRoot, 9), { dir: 'sprint-9', fallbackFrom: undefined, staleAll: false }, 'marker 直指活跃 sprint')
  assert.deepStrictEqual(I.resolveSprintContextPaths(docsRoot, 0), { dir: 'sprint-9', fallbackFrom: undefined, staleAll: false }, '无 marker → 最大编号')
  fsx.rmSync(tmpBase, { recursive: true, force: true })
  passed += 5

  // 9e. v8：GitHub 前缀可配置（部署命名不同时不再静默失效）
  {
    const customListeners = {}
    const customCtx = {
      logger: { info() {}, warn() {}, error() {} },
      get(name) { return name === 'userQuestions' ? userQuestionsMock : undefined },
      on(event, cb) { ;(customListeners[event] ||= []).push(cb) },
    }
    plugin.apply(customCtx, { githubToolPrefix: 'mcp__gh__' })
    const customPre = customListeners['tools/pre-execute'][0]
    const customDispatch = (name, args) => customPre({ name, arguments: args, token: 't', callId: 'c', agent: { id: 'test-agent' } }, () => Promise.resolve({ kind: 'allow' }))
    check('v9 自定义 GitHub 前缀：mcp__gh__ 写 main → deny', await customDispatch('mcp__gh__create_or_update_file', { owner: 'o', repo: 'r', path: 'a.ts', branch: 'main', content: 'x' }), true)
    check('v9 自定义 GitHub 前缀：旧 mcp__github__ 前缀不再误纳入 → allow', await customDispatch('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', path: 'a.ts', branch: 'feature', content: 'x' }), false)
    check('v9 自定义 GitHub 前缀：新前缀只读 get → allow', await customDispatch('mcp__gh__get_issue', { owner: 'o', repo: 'r', issue_number: 1 }), false)
  }

  // ══ 10. v10.1：main 分支 commit 整链拦截（2026-08-17 部署 E2E 复验实锤）══
  // 事故根因：DANGEROUS_GIT 缺 `commit` → isGitWrite() 对纯 `git commit` 返回
  // false → 2b 门禁整体跳过 → checkGitCommit（分支/预算检查，v10 cd 解析的
  // 落点）永不执行 → main 分支直接 commit 静默放行。此前 v10 单测只覆盖
  // repoRootFromText，未测整链（部署会话实测：cd repo && git commit 成功）。
  // 本组用真实 git 仓库做整链断言。
  {
    const { execFileSync } = require('node:child_process')
    const fsg = require('node:fs')
    const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const gitRepo = fsg.mkdtempSync(path.join(os.tmpdir(), 'kix-guards-commit-'))
    git(['init', '-q'], gitRepo)
    git(['checkout', '-q', '-b', 'main'], gitRepo)
    git(['config', 'user.email', 'test@kix.local'], gitRepo)
    git(['config', 'user.name', 'kix-test'], gitRepo)
    fsg.writeFileSync(path.join(gitRepo, 'a.txt'), 'x')
    git(['add', 'a.txt'], gitRepo)
    git(['commit', '-qm', 'init'], gitRepo)
    const nonRepo = fsg.mkdtempSync(path.join(os.tmpdir(), 'kix-guards-nonrepo-'))
    check('commit：会话 cwd=仓库根（main 分支）git commit → deny（分支检查）', await dispatchIn(gitRepo, 'pwsh', { command: 'git commit -am "test"' }), true)
    check('commit：会话 cwd≠仓库根 + cd 进入（无 -C）→ deny（v10 cd 解析 + 分支检查）', await dispatchIn(nonRepo, 'pwsh', { command: `cd ${gitRepo} && git commit -am "test"` }), true)
    check('commit：git -C 显式仓库 + main → deny（-C 解析路径不变）', await dispatchIn(nonRepo, 'pwsh', { command: `git -C ${gitRepo} commit -am "test"` }), true)
    check('commit：--work-tree 长 option 不吞掉子命令 → deny', await dispatchIn(gitRepo, 'pwsh', { command: `git --work-tree "${gitRepo}" commit -am "test"` }), true)
    check('commit：feature 分支 → allow（分支检查通过，预算冷启动 3 未超）', (async () => {
      git(['checkout', '-q', '-b', 'feature'], gitRepo)
      return dispatchIn(gitRepo, 'pwsh', { command: 'git commit -am "test"' })
    })(), false)
    check('commit：非仓库 cwd + 无 cd/-C → allow（fail-safe 不误拦）', await dispatchIn(nonRepo, 'pwsh', { command: 'git commit -am "test"' }), false)
    check('commit：message 含 push/main 字样 → allow（v3 消息域不误拦，分支检查放行）', await dispatchIn(gitRepo, 'pwsh', { command: 'git commit -m "push main docs"' }), false)

    // ══ v16（2026-12-04 kixdns 实锤）：冷启动 warn 只在「有 sprint 文档但缺字段」时出现 ══
    // 事故形态：普通 PR 流仓库（无 docs/.kixpower-*）每次 commit 都 warn「冷启动默认 3」，
    // 同一小时 5 条噪音；而真正的部署缺陷（有文档没写 commit_budget）反而被噪音淹没。
    {
      const warns = []
      const lw = {}
      plugin.apply({
        logger: { info() {}, warn(msg) { warns.push(String(msg)) }, error() {} },
        get: () => undefined,
        on(ev, cb) { (lw[ev] ||= []).push(cb) },
      })
      git(['checkout', '-q', '-b', 'plain-nodocs'], gitRepo)
      const decision = await lw['tools/pre-execute'][0](
        { name: 'pwsh', arguments: { command: 'git commit -am "x"' }, token: 't', callId: 'cold-1', agent: { id: 'cold-agent', session: { header: { cwd: gitRepo } } } },
        () => Promise.resolve({ kind: 'allow' }),
      )
      check('v16 无 sprint 文档：feature 分支 commit 放行', decision, false)
      const coldWarns = warns.filter((w) => w.includes('冷启动'))
      console.log(`${coldWarns.length === 0 ? 'PASS' : 'FAIL'}  v16 无 sprint 文档：不再 warn「冷启动默认」（实测 ${coldWarns.length} 条）`)
      coldWarns.length === 0 ? passed++ : failed++

      // 反向：有 sprint 文档但缺 blast_radius.commit_budget → 必须仍 warn（不静默漏报）
      const repo2 = fsg.mkdtempSync(path.join(os.tmpdir(), 'kix-guards-nobudget-'))
      git(['init', '-q'], repo2)
      git(['checkout', '-q', '-b', 'feature'], repo2)
      git(['config', 'user.email', 't@kix.local'], repo2)
      git(['config', 'user.name', 'kix-test'], repo2)
      fsg.mkdirSync(path.join(repo2, 'docs', 'sprint-1'), { recursive: true })
      fsg.writeFileSync(path.join(repo2, 'docs', '.kixpower-current-sprint'), '1')
      fsg.writeFileSync(path.join(repo2, 'docs', 'sprint-1', 'progress.md'), '---\nstatus: running\n---\n')
      fsg.writeFileSync(path.join(repo2, 'a.txt'), '1')
      git(['add', 'a.txt'], repo2)
      git(['commit', '-qm', 'init'], repo2)
      const warns2 = []
      const lw2 = {}
      plugin.apply({
        logger: { info() {}, warn(msg) { warns2.push(String(msg)) }, error() {} },
        get: () => undefined,
        on(ev, cb) { (lw2[ev] ||= []).push(cb) },
      })
      await lw2['tools/pre-execute'][0](
        { name: 'pwsh', arguments: { command: 'git commit -am "x"' }, token: 't', callId: 'nb-1', agent: { id: 'nb-agent', session: { header: { cwd: repo2 } } } },
        () => Promise.resolve({ kind: 'allow' }),
      )
      const hit = warns2.some((w) => w.includes('缺少 blast_radius.commit_budget'))
      console.log(`${hit ? 'PASS' : 'FAIL'}  v16 有 sprint 文档但缺 commit_budget：仍 warn（不静默漏报）`)
      hit ? passed++ : failed++
      fsg.rmSync(repo2, { recursive: true, force: true })
    }
    fsg.rmSync(gitRepo, { recursive: true, force: true })
    fsg.rmSync(nonRepo, { recursive: true, force: true })
  }

  // ══ 11. v15：预算线结算 steer（超预算放行+一次对账提醒；fuse 硬帽不变）══
  // 哲学依据见插件头 v15 死亡证明：预算线只会计不失控 → steer；churn 熔断保留。
  {
    const { execFileSync } = require('node:child_process')
    const fsh = require('node:fs')
    const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const repo = fsh.mkdtempSync(path.join(os.tmpdir(), 'kix-guards-v15-'))
    git(['init', '-q'], repo)
    git(['checkout', '-q', '-b', 'feature'], repo)
    git(['config', 'user.email', 't@kix.local'], repo)
    git(['config', 'user.name', 'kix-test'], repo)
    const docs = path.join(repo, 'docs', 'sprint-1')
    fsh.mkdirSync(docs, { recursive: true })
    fsh.writeFileSync(path.join(repo, 'docs', '.kixpower-current-sprint'), '1')
    fsh.writeFileSync(path.join(docs, 'progress.md'), '---\nblast_radius:\n  commit_budget: 2\n---\n')
    fsh.writeFileSync(path.join(repo, 'a.txt'), '1')
    git(['add', 'a.txt'], repo)
    git(['commit', '-qm', 'init'], repo)
    fsh.writeFileSync(path.join(repo, 'b.txt'), '2')
    git(['add', 'b.txt'], repo)
    git(['commit', '-qm', 'second'], repo)
    // commits=2 = budget=2：第 3 次 commit 意图超线 → v15 放行 + 结算提醒
    const dispatchInRemind = async (cwd, name, args) => {
      const exec = { name, arguments: args, token: 't', callId: nextCallId(), agent: { id: 'test-agent', session: { header: { cwd } } } }
      const pre = await preExecute[0](exec, () => Promise.resolve({ kind: 'allow' }))
      const post = await postExecute[0](exec, { kind: 'success' }, () => Promise.resolve({ kind: 'accept' }))
      return { pre, post }
    }
    const third = await dispatchInRemind(repo, 'pwsh', { command: 'git commit -am "third"' })
    const steerText = third.post && Array.isArray(third.post.additionalContexts)
      && third.post.additionalContexts[0] && third.post.additionalContexts[0].content
      && third.post.additionalContexts[0].content[0] && third.post.additionalContexts[0].content[0].text
    const preAllowed = !third.pre || third.pre.kind !== 'deny'
    const steerOk = typeof steerText === 'string' && steerText.includes('结算提醒') && steerText.includes('commits=2') && steerText.includes('预算 2') && steerText.includes('sprint-1')
    console.log(`${preAllowed && steerOk ? 'PASS' : 'FAIL'}  v15 超预算 commit → 放行 + post 注入结算提醒（含 commits=2/预算 2/来源）`)
    preAllowed && steerOk ? passed++ : failed++
    // 每会话一次：再次超预算 → 仍放行、不再二次提醒
    const fourth = await dispatchInRemind(repo, 'pwsh', { command: 'git commit -am "fourth"' })
    const noSecond = fourth.post && !fourth.post.additionalContexts
    const preAllowed2 = !fourth.pre || fourth.pre.kind !== 'deny'
    console.log(`${preAllowed2 && noSecond ? 'PASS' : 'FAIL'}  v15 再次超预算 → 放行且 remindOnce（无二次提醒）`)
    preAllowed2 && noSecond ? passed++ : failed++
    // fuse 不变：churn 到硬帽（纯 commit 条目 ×10）→ 硬 DENY
    for (let i = 0; i < 8; i++) {
      fsh.writeFileSync(path.join(repo, `f${i}.txt`), String(i))
      git(['add', '.'], repo)
      git(['commit', '-qm', `c${i}`], repo)
    }
    check('v15 fuse：churn ≥ 10 次/小时 → 仍硬 DENY（失控熔断保留）', await dispatchIn(repo, 'pwsh', { command: 'git commit -am "one more"' }), true)
    // 纯函数：结算消息含 stale 标注
    const staleMsg = I.budgetSteerMessage({ commits: 5, budget: 3, source: 'progress.md blast_radius.commit_budget', sprintDir: 'sprint-2', staleAll: true })
    const staleOk = staleMsg.includes('commits=5') && staleMsg.includes('已完结的 sprint-2') && staleMsg.includes('10 次/小时')
    console.log(`${staleOk ? 'PASS' : 'FAIL'}  v15 budgetSteerMessage 纯函数（数值/stale/硬帽提示）`)
    staleOk ? passed++ : failed++
    fsh.rmSync(repo, { recursive: true, force: true })
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
})()
