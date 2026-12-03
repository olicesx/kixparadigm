# 从 kix preset 到 DSH 0.2.2+ 插件：移植说明

> 面向维护者。记录「为什么这个包不是把 `dsh/preset` 直接打成 tarball」。

原来的 `kixparadigm` npm 包靠 `postinstall` 往 `~/.dsh/.agent-presets/` 拷文件、往 profile 的 `cordis.patch.yml` 写声明、并给宿主 `node_modules` 打运行时补丁。DSH 0.2.2+（DSH Desktop 当前跟随的运行时族）里这条路全断了：Desktop 的宿主包封在只读 `app.asar`、不可补丁；agent preset 只能由带 `dsh.bundle.patch` 的 npm 包声明；而 preset 正文里用到的大量宿主机制被移除或改契约。

本包因此是一个标准 **bundle**：`package.json` 的 `dsh.bundle.patch` 指向一个生成的 `cordis.patch.yml`，里面用官方 `@deepseek-ai/dsh-agent-preset` 声明两个模式。`dsh plugin add` / 社区市场负责安装与激活，不碰 `~/.dsh` 的其它部分，停用即干净移除。

## 宿主契约变更与对策

| 变更（0.2.1–0.2.3） | 旧实现 | 对策 |
|---|---|---|
| `tool-subagent` 拒绝 `persona` / `toolFilter` | 每个委派档位行自带角色人格与工具裁剪 | 行只留预算帽；`host/kix-members.js` 在 `agent/created` 时按档位给子代理 scope 登记 persona 段与 `tools.restrict`（与宿主冷恢复历史 descriptor 同形） |
| 子代理只能靠 `agentOptions` 识别，工具名/行配置不进子会话 | 用 `toolName` 区分档位 | `host/tiers.js` 用**互不相同的预算帽**当档位标识；冷恢复无运行时帽时读子会话首个 `request/header` 的帽 |
| `agent/request` 不得改 `provider/model/effort`（改了整轮失败） | 哨兵模型名 `kix-route:<tier>` + waterfall 改写（靠给宿主打补丁放行） | 不用哨兵、不打补丁；`host/kix-route.js` 与 `host/kix-cost.js` 在 `agent/created`（首步之前、被宿主 await）用官方 `agent.model.select()` 定路由与 effort |
| 一步内路由冻结，不能原地换厂商重试 | cross 失败时同 child failover | 熔断失败 provider，给子代理选好下一条健康路由，并 steer 告知父线程可 `send_message` 续话 |
| `native`+PTC 并存（`mode: both`）移除 | persona 教「机械多步用 run_code」 | persona 相应改写；`run_code` 不再与直呼工具同时可见 |
| `{{cwd}}` prompt 变量移除 | persona 含「工作目录是 {{cwd}}」 | 构建期删除该句；工作目录由运行时上下文提供 |
| `compaction-basic` 拒绝未知键 | 行带 `maxThresholdTokens`/`maxRetainTokens`（靠补丁加的绝对上限） | 构建期裁掉这两个键，保留原生 ratio 键 |
| `tool-subagent-control` 合并 `list-agents`；`subagent_lite/thinker/...` 由 kix-focus 首用激活；`kix-budget` 的 foreground 交接门禁在恒异步派发下无法满足；`kix-browser`/`kix-webhook` 属部署面 | — | 这些行在构建期丢弃（见 `scripts/build.mjs` 的 `DROPPED_ROWS`），档位改由 `host/kix-focus.js` 首用激活 |
| `probe` 直接 `spawn` python，绕过会话沙箱/审批/门禁 | — | `host/kix-probe.js` 把同一段 Python（base64 传递）交给宿主 `bash`/`pwsh` 工具执行，沿用会话权限与全部门禁 |

## 生成而非手抄

`scripts/build.mjs` 从 `dsh/preset`、`dsh/preset-classic` 生成 `dist/`：vendored 插件逐点改写（`PATCHES`，每条 `find` 必须恰好命中一次），persona 与 prompts 的文本改写（`PERSONA_EDITS`/`FILE_EDITS`），preset 行变换（档位、丢弃行、成员 persona 搬到 `kix-members`）。任一上游文本变动使对应断言失败，构建红灯即提示哪条要重看，不会静默漏改。memory 与默认档保持一致，原样全部分发。

## 验证

- `test/adapters.test.mjs`：`host/` 各适配层的单元测试（mock ctx）。
- `test/package.test.mjs`：产物自检（patch 结构、无宿主已移除键、市场 `safeBundlePatch` 兼容、展示元数据、memory 与默认档一致）。
- `test/e2e/run.mjs`：在隔离 `DSH_HOME` 里用 `dsh plugin add` 真装、启动真实宿主、脚本化厂商跑 18 个场景逐条断言。
- `test/e2e/desktop.mjs`：同一套场景跑在 **DSH Desktop 自己的 Host 进程**里，安装走 Desktop 打包的 pnpm（与社区市场同路径）。

端到端已在 DSH `0.2.2-rc.5` 与 `0.2.3-alpha.3`（分别对应 Desktop 稳定档与 beta/next 档）以及 Desktop Next Host 上通过。
