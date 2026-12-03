# Changelog

## v1.3.24（2026-12-04）kixdns 复盘：交接门禁世界模型对齐 + 交接后保持解锁

**背景**：kixdns 项目的一次经典档会话（`kixparadigm-classic`，419K 上下文）里，主线程在 `kix-budget` 交接硬门禁触发后反复被拒。逐事件复算（3690 条 session 记录）得到实测形态：gate 期共 **4 次普通工具被拒**（`bash`×3 + `wait_agent`×1，分布在 turn 8/10/11/13），而每次委派都成功——**不是死锁**；`subagent` 的 4 次调用全部发生在 gate 触发之前（seq 238–244）。真实摩擦来自 `turn/start` 把 `handoffSatisfied` 清零：超预算会话每个新回合都必须先委派一次才能干活，而委派本身并不缩小主线程上下文。首版归因（"白名单漏 `subagent` 导致死锁"）被独立 reviewer 的反证推翻，已按复算结果改正（错误归因也未残留在任何注释/文档里）。

**修法**：

- **交接后保持解锁（v9 语义）**：`turn/start` 不再清零 `handoffSatisfied`；只有在 post-execute 观测到上下文真的降回预算内（compaction/prune）才清账，下次越界重新上锁。同类压力不再每回合逼出重复委派。
- **委派工具名族全覆盖**：`HANDOFF_TARGETS` 补 `subagent`/`subagent_cross`/`subagent_fork`，并引入 `/^subagent(?:_|$)/` 前缀谓词（`isHandoffTool`）——宿主再增变体不必改枚举；`isHandoffDiscovery` 同谓词，gate 期激活不再误拒。
- **源码/dist/测试/文案语义收敛**：判定从构建期补丁移回源码，删除 `dsh-plugin-dev/build.mjs` 的 `kix-budget.js` 补丁条目；gate 文案去掉宿主不存在的 `run_in_background:false` / "foreground" / "后台 spawn"。
- **classic 档 persona 说真话**：该档 `kix-budget` 行本就未 disabled（真挂着硬 gate），构建期 persona 却照抄默认档的"hard gate 本部署未启用"——模型撞 deny 时世界模型是错的。改为"已挂载 + 交接后保持解锁、再次越界才重新上锁 + deny 不是故障"，并新增不变量测试（挂载时 persona 不得宣称未启用）。
- **kix-guards 冷启动预算 warn 降噪**：仅"有 sprint 文档但缺 `blast_radius.commit_budget`"才 warn（实测普通 PR 流仓库同一小时 5 条噪音）；空 `progress.md` 不再因 falsy 静默漏报。
- **`dsh-plugin/docs/porting.md`** 对应行更新（原文写的是已删除的构建期补丁）。

**验证**：`kix-budget.test.js` 136 passed / 0 failed；`kix-guards.test.js` 292 passed / 0 failed；`adapters`+`package` 22 passed；`verify:dist` 128 文件与源一致；四副本（`dsh/preset`、`preset-classic`、`preset-null`、`en/preset-classic-en`）md5 全等；改动 21 个 JS 文件 `node --check` 全绿 + 两个 YAML 解析通过。预存失败已与干净 HEAD 逐项对照：插件套件 `kix-consistency`/`kix-focus`（zh 72/75、en 34/37）、根套件 5 项（sync/runtime-resolve）、`check-dsh-consistency` 7 项（en/bridge 未同步）在 HEAD 上同样失败，本版未新增失败。**独立复核**：subagent_reviewer 只读结算（A/B/C 三主张逐条 PASS + 反证一条，已修复其发现的三处残留）。**未验证项**（诚实清单）：重启后实际加载未实测（插件启动期挂载，需重启宿主）；宿主侧 `agent/disposed listener threw: TypeError ... 'catch'`（`pluginId: include:agent`，本仓零处注册）属宿主问题，另开线。

## v1.3.23（2026-10-02）融入审计哲学闭环：双源契约判据 / 簇漂移收敛 / 判决补齐（C1-C6 + A 表全落地）

**背景**：双路独立审计（全包清单 149 包 README + 范式对抗审查，三方交叉）发现融入面的缺口集中在**元层**：契约双源矛盾（三连踩旧伤）、变体簇漂移、承载层指针朽坏、判决过期/缺失。本版按范式自身教义逐项闭环——机械承诺给机械承载、语义承诺给单源契约、决策给留痕与可证伪，不新增未经复杂度论证的机制（无新插件、无新检测器）。

**修法与落位**（rationale 全文见各文件行内注记与 `kix-discipline/philosophy-selfcheck-v1323.md`）：

- **C1 契约双源（reviewer/qa/dev）**：判据确立为「`agent.cordis.yml` 成员行 persona = 生效契约唯一事实源；`agents/*.agent.md` = Copilot 时代参考档，冲突以 yml 为准」（verification-lessons ⑮「改权威文件≠改生效副本」三连踩的机械解）。reviewer .md 增加 DSH 语境修订（epoch 下递归 probe 授权 vs Copilot 无冻结禁令的语境区分）+ 三层义务真实出处（`kixpower-review.prompt.md` v5.4）。zh/en 货架三档同步。
- **C2 budget 簇漂移**：两簇分叉系修复未移植（非有意变体，无出生/死亡证明）——2026-08-19 verify-subsidy + 2026-09-08 effect 回调修复同步至 classic/classic-en（null 本已同步），`consistency-lib.cjs` 身份组并簇（四副本字节一致，后续漂移机械报红）；yml 头部「L3 补贴驻 classic」方向性错误注释修正（同步后语义为真）。
- **C3 承载层指针 + 注释收敛**：compaction 注释的 `docs/`、`scripts/` 相对路径在部署树不存在 → 改为源仓相对 + 部署面绝对双上下文指向；v5.10 toolFilter 注释块 8×17=136 行逐字复制（md5 全同 ×8）→ 收敛为首块权威 + 7 处指针（三 zh 变体各 -105 行，结构性消灭漂移面，不加检测器）；workflow/browser 死亡条款补「复核触发=每次发版按 kix-task-log 口径审计使用计数」（判据量有明确复核时点）。
- **C4 SKILL.md 孤儿锚点**：「架构三问本体见 persona『架构级感知』」指向 disabled persona → 三问本体收编进 SKILL.md 本节（技能=按需展开层，persona 保持最小），头部定位段同步改指活跃激励面。
- **C5 reviewer 防护**：核实 orchestration 已有树级 sha256 digest + reverify marker（`kix-orchestration.js:518-529,:733`）——「审查不可改被审物」由 prompt 防护（预防）+ digest 比对（检测）双层承载，不新增 toolFilter allow（会误伤合法 artifact_root 外临时复现，且无实证摩擦）。
- **C6 打包**：persona 死块补墓志 + text/prefix 双键同锚约定注（text 键供 consistency 预算提取，非死键——extractPersona 正则消费在档）；`preset-null.yml` 删除（EXP 命名史，引用零，git 历史可回溯）；配置轴清单七轴对齐三处（qa 快照补「& 实现选择」、verification-lessons 正典补全并声明单源）；jobs hint shell 名按 `process.platform` 取（Linux 不再串味 pwsh）；kix-stalled 悬置收口（维持启用，用户全开裁决有效，晋级条件入档地图）。
- **A 判决补齐（地图 §6.8）**：`dsh-mcp-resources`/`dsh-compaction-image-offload` 过期判决更正（rc.2 base 已挂载，前者菜单误分类同步修复——三工具入 RESIDENT_TOOLS）；`dsh-goal-round-driver` 判保持（arm 门控+session-start disarm=用户意图门控，反例条件在档）；`dsh-hooks-*` 判不用（双源门禁）；`dsh-file-reference` 已融入注记；tmux/time-context/message|command-feedback/session-title 正交；session-query 用法入考古节（优先服务检索，zstdcat 降兜底）；session-reference 备案；workspace-dependencies/output-retention 候选不实施（无实证摩擦）；§6.7 行号漂移三处更正（maxActiveSubagents、SCHEDULED_MESSAGE_FRAMING:1387、agent-team transact :140/:561）；kix-webhook 静默待用事实入档。
- **kix-focus**：ACTIVATABLE_TOOLS 移除 workflow 死激活键（realm 依赖，动态挂载解析不到 workflowEngine——2026-08-16 实测在档；行常驻时条目不可达，行 disabled 时唯一启用路径=取消 disabled 重启）；生命周期测试载具 workflow→goal/fork/vision（149 断言全绿）；`pentest-360-evasion-lessons.md` 回源（原仅存于 `.agent-presets` 陈旧安装副本，活跃 preset 不可见——kix-mem 动态扫描即生效）。
- **二轮（独立 reviewer 结算后）**：en 树补齐——yml qa/dev 行权威方向矛盾修正（原「快照从属于 .md」与 .md 新注记互指权威，系一轮单侧更新引入）、reviewer 行补 precedence 注、v5.10 ×8 块收敛（-91 行）、compaction 双上下文指向；classic/null reviewer 行旧句头统一；SKILL.md 同类孤儿锚点 ×3（:10/:108/:121）改指活跃激励面；profiles 树 `preset-null.yml` 残留删除（一轮 rsync 退出码 23 短路 `&& rm` 所致）；en/scripts 版本锚动态化同轮落地。**挂账**：en `install-lib.test.js` 9 fail 预存于 HEAD（11 fail），属未提交 v1.3.21/22 面，非本闭环范围。

**验证**：`kix-focus.test.js` 149 passed / 0 failed（四变体根各跑）；`kix-budget.test.js` 124 passed / 0 failed；`check-dsh-consistency.cjs` CONSISTENCY OK（budget 四副本并簇后全等、persona 预算 3518/4500 内不变、zh/en 版本对 1.3.23）；受影响 JS 21 文件 `node --check` 通过；yml 仅注释/文案级改动（persona 文本仅 qa 快照 +22 chars）。**独立复核**：subagent_reviewer 只读结算（重跑全部测试+md5+diff 抽查+对抗 grep+部署 cmp），一轮 3 项 FAIL 已二轮修复并复测（见上）。**部署生效**：preset 文件已同步 `~/.dsh/profiles/kix-presets/` 与 `.agent-presets`（cmp 逐文件核同），`preset-null.yml` 已从 profiles 与 .agent-presets 双面删除；宿主重启后生效。**未验证项**（诚实清单）：F12 动态激活报错行为未实测（依据 yml 行注释 2026-08-16 实测记录）；`text` 键被 zod strip 为推断（schema+行生效反证）；classic 会话实跑未做（无 classic 活跃会话面）；en install-lib 预存红测（挂账，见二轮条目）。

## v1.3.22（2026-09-29）DSH 0.2.0 桌面发行版落地修复：preset 正文必须落在 profiles 树内（静默空转根因）

**背景**：桌面发行版（`DeepSeek Harness.exe` = DSH 0.2.0-rc.2，包与代码封在只读 `app.asar`）上「迁移不完整」的实测形态是**静默空转**：`profiles/desktop/cordis.patch.yml` 里 `preset-kixparadigm` 声明存在、Loader 行 `include:preset-kixparadigm` 状态 `active`，但该 preset 的会话只有 **23 个工具、无 persona、无 kix 工具**（只有宿主 MCP + `load_workspace_dependencies`），宿主随后把新会话落到 `cordis`。

**根因（读宿主源码 + 启动 stderr 双证）**：

- `cordis:include` 把子树的模块解析基准改成**被 include 文件的目录**；`dsh-app-boot` 的 `@deepseek-ai/*` 解析拦截层**只对「在 profiles 树内」的导入者生效**（`findInterceptionLayer`）。正文放在 `$DSH_HOME/.agent-presets/<id>/`（树外）→ 退回裸 Node 解析 → 沿目录向上命中 `C:\Users\<user>\node_modules\@deepseek-ai\*`——本机那是**另一份 0.1.0-rc.6**。
- 兼容性 preflight 里的 `includedConflicts` 读 include 文件后用 `realpathSync` **重新定基准**（`check(rows, pathToFileURL(realpathSync(file)))`），因此「把 profile 内的链接指回 `.agent-presets`」同样会被打回树外。
- 结果：preflight 以 `its included file … reaches an incompatible plugin` **禁用整条 include 行**；而 `disabled` 行被激活审计跳过（registry `if (entry.disabled) continue`），于是 preset「挂载成功但 0 条正文」——这正是宿主文档里记的唯一静默失败模式。启动 stderr 实测 **55 行** `disabling profile plugin row …`。

**修法**：

- 安装器物化 **profiles 树内真实副本** `$DSH_HOME/profiles/kix-presets/<id>/`（同一份仓库源，含默认档货架），声明改指向它；副本缺失即抛错，不写会整棵失败的声明。链接与 `.agent-presets` 都不可用（realpath 会打回树外），必须复制。
- profile 名单由硬编码 `['web','headless']` 改为**枚举** `profiles/*` 中有 manifest 且声明非空 `dsh.profile.bundles` 的目录（registry 面判定不变）——desktop 此前完全不被管理：声明既不刷新也不校验。
- 运行时探测新增桌面发行版：读 `$DSH_HOME/dsh-runtimes/<id>/runtime.json` 的 `desktopVersion`；标记 `sealed` 的运行时**跳过**压缩上限与会话 8 条 hunk 并**显式告警**（Windows 上 `which`-based 探测本就不可用，此前安装器直接判「解析不到运行时」→ 只复制目录、不写声明）。doctor 对 sealed 运行时把补丁记为信息项。
- vision-bridge 由硬编码 `profiles/web` 改为**所有 web 面 profile**（desktop + web）：桌面 GUI 此前拿不到识图桥。

**验证**：隔离 profile 用 0.2.0 运行时启动，stderr 由 55 行 preflight 禁用 → **只剩 Node `DEP0180` 弃用告警**（0 禁用 / 0 `agent preset …` 挂载诊断），web profile 与 desktop profile 内容克隆各自实测；`kixparadigm install` / `doctor` 全绿（doctor 新增「profile 树内正文就位且非链接」判据）。宿主事实一条：preset 选择在会话创建时落地，**改完 profile patch 必须重启 DSH 进程**才对新会话生效。硬限一条：桌面发行版的包在只读归档内，压缩上限与会话 hunk 在本发行版上不可应用（已告警 + 文档化，不伪造已打）。

**落位**（2 脚本 + 2 文档 + 2 版本号）：`scripts/install-lib.js` 与 `en/scripts/install-lib.js`（字节一致，门禁锁）新增 `profileDirs/initializedProfiles/presetPatchProfiles/bridgeProfiles/profilePresetRoot/copyPresetVariant/materializeProfilePresets/desktopRuntime/compareVersions/isSealedRuntime`；`dsh/README-DSH.md` 重写 0.2.0 节（含「为什么正文必须落在 profiles 树内」与桌面发行版实测）；根 `README.md` 唯一事实源约定补 profiles 树内副本。

**同一轮修掉的第二个拦截点（同源验证发现，属同一缺陷的另一半）**：`dsh-compaction-basic` 在**构造器**里跑 `validateKeys`，`unknown key "…"` 直接 throw；而本包 cap 补丁才加的 `maxThresholdTokens`/`maxRetainTokens` 在未打补丁的宿主上就是未知键。该行属于 preset 组成 → **三份 preset 全部挂不上**（即使 include 修好也白搭）。`schemastery` 的 `z.object` 不严（未声明键照原样透传），所以键会一路到达构造器——这正是 `validateKeys` 存在的理由。真机实测（真 Cordis Context + 真插件，直接走构造器）：repo 原样配置 `THREW -> BasicCompactionConfig: unknown key "maxThresholdTokens"`；裁掉两个键后 `CONSTRUCTED ok (engine=BasicCompactionEngine)`。

修法：安装器按宿主能力裁剪安装副本——`PATCHED_HOST_CONFIG_KEYS` 声明「本包补丁才认识的宿主键」，sealed（或宿主无 compaction 包）时 `stripPatchedHostConfigKeys()` 逐行状态机只在 `name: @deepseek-ai/dsh-compaction-basic` 的块内删这些键（kix 自己插件里的同名键不动），插一行说明注释，并打印告警；ratio 原生键原样保留。`copyTree` 增 `transform` 选项（按**内容**比较被判改写的文件），因此裁剪后重跑 install 仍是「0 更新」，幂等未被破坏；`doctor` 新增「宿主未打 cap 补丁 → 副本已裁掉这两个键」状态项，反向（副本仍带键）判失败。代价写清在文档里：`T = min(200K, 0.8×W)` 退回 `T = min(0.8×W, 压力预算)`，大窗口触发点变晚。另：逐 hunk 审计了「运行时补丁能否插件原生化」（结论表见 `dsh/README-DSH.md`）——7 条会话 hunk 无插件原生替代，哨兵那条有代价不小的条件路线，cap 那条可做插件但需真会话验证。

**资产盘点（同轮）**：清理了宿主机 `C:\Users\<user>\node_modules` 里那份**另一份旧 dsh**（0.1.0-rc.6，`@deepseek-ai` 190 个包）——它是 2026-08-13 某次在家目录 `npm install` 留下的孤儿树，正是「树外 preset 裸包名解析到错误版本」的污染源；同时把 `package.json`/`package-lock.json`（同名孤儿，其声明的依赖一个都没装）移入备份。该树被其它应用顺带借用（实测 `ZCode.exe` 从它加载 `koffi.node`），因此只删污染面 `@deepseek-ai`，其余保留。

## v1.3.21（2026-09-29）agent-team 吸收裁决落档：多轮的正确轴是证据不是辩论（orchestration-lessons ⑭）

**背景**：分析 DSH 0.2.0 实验性 agent-team（具名持久 teammate + peer 消息 + 共享任务板，"互相攻击式讨论"）与三通道的融合方式。起草 4 项吸收提案（P1 反证回流原攻击通道≤2 回合辩论 / P2 拒常驻具名 / P3 辩论收敛≠结论 / P4 拒基础设施整体采纳），两路 lens（机制债/认识论）跨厂商攻击独立裁决，承重反例经主线程逐项核验（文件行号 + 文献摘要级）后结算：**辩论机制不进口，纪律入档**。

**裁决**（全文见 orchestration-lessons ⑭）：

- **P1 kill 四条独立死因**：①文献方向相反——MAD 常打不过单 agent 基线、模型异质性才是普适解药（arXiv:2502.08788）；协作式普遍稳健于对抗式（M3MAD-Bench arXiv:2601.02854，ACMMM'26）；辩论可随轮次降准、模型为同意而放弃挑战缺陷推理（arXiv:2509.05396）——三条均经摘要级核验，kix 已有的跨厂商异质正是解药维度。②灌 rebuttal 给攻击者违反 persona 反灌注不变量（agent.cordis.yml:137）：被检验的是 finding 能否存活，不是攻击者能否辩护。③生效副本阶段 2.5 已有分歧程序（反证→解析契约→问作者→不得发布 major+），「无程序」是读旧副本假象——verification-lessons ⑤ 在作者自己身上重演。④prompt 认知规则层已证死 + 无摩擦不进场。
- **多轮的既有正确形态点名**：T3 按新证据重派（orchestration-lessons ⑧）即正确多轮——回合数是新证据到达的结果不是原因；分歧终结轴必须落在 transcript 外（verification-lessons ⑦ 着陆点判据）。
- **agent-team 拒绝理由修正**：patch 按 id 精确禁用 4 工具，kix 成员注册在 tool-subagent-reviewer/qa/dev 不受影响——「摧毁成员面」是假理由；真冲突=无 epoch 共享 checkout 对撞 review epoch / spawn_teammate fork 上下文灌论证 / 三套委派面菜单歧义。拒「常驻具名」的真正对象是**跨 dispatch 持久记忆**（上轮攻击留在上下文的批评者=辩护倾向机器化）。
- **协用三纪律入档**（潜伏约束，触发=首次真实协用 agent-team 时升级机械 guard）：观察通道禁 fork 上下文；team 消息面下观察者不得互读论证；共享 checkout 下 review epoch/worktree 纪律不变。

**落位**（3 文件收敛 + 2 版本号）：

- orchestration-lessons.md 三副本（preset/classic/en）收敛至字节一致并追加 ⑭；双向漂移修复：preset 补「审查/语义任务吞机械岛→⑬」索引指针，classic/en 补 sleep 状态门候选条目（kix-orchestration v12 出生记录）——memories 无字节校验是漂移温床，本次顺手闭合。
- 求助索引三面新增「想进口辩论/多轮对抗机制、agent-team 协用 → ⑭」。
- package.json / en/package.json 1.3.20 → 1.3.21。

**开放债务（待作者裁决，本次只呈现不收敛）**：5 份 kixpower-review.prompt.md md5 全异——生效副本（dsh/preset/prompts）已含新 2.5 与自证回路行；classic 仅缺自证回路行（v1.3.20「三面同步」实际只落了生效份）；preset-null 与 en 停在旧 2.5（Tri-Block 全仪式）；根 prompts/ 为 Copilot 原味但缺 v5.8/v5.9/自证回路等内容改进。逐对裁决建议与完整 diff 见 `tmp-analyze/agent-team-absorption/review-prompt-5copy-diff.md`。

**验证**：npm test 全链通过（75 tests，0 fail，1 skip——installer/runtime-patch/zh-en 一致性/pressures/vision/preset 插件全量，与 v1.3.20 基线同轮廓）；orchestration-lessons 三副本 md5 一致（1a265755）；写入的文献引用全部经主线程摘要级核验，攻击者转述的逐模型数字未采信；机制事实行号（patch 4 id / 成员注册 id / :137）经亲自核验。

## v1.3.20（2026-09-29）跨厂商吸收评审收口：自证回路入盲点图谱 + 机制引入/退役对称门

**背景**：分析第三方移植 [kixrlm](https://github.com/Kasugano-Soraa/kixrlm)（KIX+RLM 融合开源）产出 5 项吸收提案（memories 机械化 rationale/rollback/digest、门禁覆盖率清单、持久内核受控试点、锚点命中率退役、发布认识论）。三路不同 lens（机制债/规则自反/认识论）跨厂商攻击独立裁决：**5/6 被有效反例击中或降级**；三路收敛命中同一结构缺陷——自证回路（rationale 由写经验的同一模型生成、trusted-plane 由被审方自声明、命中率靠模型自述归因），该收敛模式对每日运行范式的作者自审不可见（三通道厂商轴的会话内实证）。

**落位**（6 文件，+17/−4）：

- 盲点图谱新增「自证回路」：机械化判定时判定权流回被判定方即装饰——判据一问「谁判定达标？判定者与被判定者是否同源」。三面同步（persona 内联清单 / classic+en SKILL 展开 / kixpower-review.prompt.md 表行）。
- persona「规则是负债」锚点补对称门：**无实证摩擦→不进**——机制入场券是已观测的重复摩擦，不是设计论证；与既有「两轮无实证收益→删」构成双向门。
- `verification-lessons` ⑨：判定权审计判据 + 三路攻击实证，与 ⑦（证据着陆点）⑧（失效面闭合）成族；顺手修正求助索引漏列 ⑦⑧。
- `incentive-lessons` ㉒：⑤管放哪/⑮管何时退/㉒管何时进，三问闭合；memories 条目新验收标准——**须引用实际改变过的决策**（「填完字段」不是验收），本条首次执行。
- 撤回 2 项提案（覆盖率清单=文书仪式+无限失效面；命中率退役=Goodhart+误杀低频保险丝）；持久内核与 memories 机械化降为摩擦触发；发布认识论降为带 sunset 的自愿实验。

**开放假设随档**：移植对比得出的「四裂缝」（经验沉淀无载体/状态计算无席位/边界覆盖无不变量/常驻债务无退役）维持假设级，升级条件 = ≥3 个独立移植者不同约束下收敛。

**验证**：`npm test` 全链通过（75 tests，0 fail，1 skip——installer/runtime-patch/zh-en 一致性/pressures/vision/preset 插件全量）；YAML 结构经 null 构造器近似解析确认（宿主 js 标签为 Cordis 专有扩展，非宿主同款实现，此为已知未覆盖轴）；盲点三面与 ⑨⇄㉒ 双向引用 grep 闭环。本批改动无配置面。

## v1.3.19（2026-09-29）v4 生产者 kind 热修：kix 插件消息注入在 0.2.0 上炸整轮（已修）

**事故**：升级 DSH 0.2.0-rc.1（会话格式 v4）后，任何 kixparadigm preset 会话里插件第一次注入
消息（steer / additionalContexts → `agent/inbox/spliced`）就整轮失败，报错
`format v4 message requires a producer-owned source kind`。用户可见症状：新会话选 kix 范式发消息
立即「运行失败」，切 cordis preset 才能继续。

**根因**：9 个 kix 插件（budget/consistency/discipline/focus/guards/orchestration/route/settle/
signal）的 `makeUserMessage` 仍产出 v3 退役语法 `source:{kind:'plugin', plugin:'X'}`。v4 准入
（`assertV4SourceRowAdmission`）对 inbox-splice 的 inserted 消息硬拒绝 `kind==='plugin'`；被拒
事件不落盘，所以会话文件里看不到任何痕迹。v3 时期注入的消息（如 09-28~09-29 上午的
kix-settle/discipline 通知）是迁移器在加载时改写成 `plugin:X` 的，不是运行时兼容——0.2.0 原生
会话从未成功注入过。

**修法**：全部改为直接产出迁移器同款形状 `source:{kind:'plugin:X', form, summary}`（34 处，
四个根 preset×classic/null/classic-en 全同步）；`kix-route.test.js` 的断言
`source?.plugin === 'kix-route'` → `source?.kind === 'plugin:kix-route'`（4 副本）。新增
`format-v4-source.test.js` 回归守卫（4 副本）：静态扫描零退役语法 + 解析到 DSH 安装时用真
`assertV4RowAdmission` 逐 kind 验证注入行可准入，并用退役形状对照组证明校验器在位。
一次性修复脚本 `scripts/fix-v4-source-kinds.cjs`（幂等，可重跑校验）。

**端到端实证（2026-09-29 13:26，重启后 live）**：经 kix-browser（CDP attach）驱动真实 Web GUI
选 kixparadigm 发消息：两轮均 completed；第二轮写入工作区 `.js` 后 **kix-discipline 与
kix-settle 的注入通知均被 v4 准入接受并落盘**（会话文件 seq 41/42，`source.kind =
"plugin:kix-discipline"` / `"plugin:kix-settle"`），且模型在回合内读到通知并按其要求补跑语法
检查——注入链路（steer → inbox-splice → 准入 → 持久化 → 模型消费）全通。

**伴随修复（宿主侧，非仓库文件）**：`/root/.dsh/node-ipv4-preload.cjs` 的
`Socket.prototype.connect` 补丁会把 Node `net.connect` 的归一化元组（带私有
`normalizedArgsSymbol` 的 `[options, cb]` 数组）当普通对象重建，符号丢失 →
`ERR_MISSING_ARGS`：凡走 `http.get/request(字符串URL)` 的路径全挂（实证：playwright-core
`connectOverCDP` 必败 → kix-browser 在 dsh web 内 CDP attach 不可用）。修法：元组分支原引用
透传、只对 `options[0]` 原位补 `family:4`。需重启 dsh web 后在会话内生效。

## v1.3.18（2026-09-29）DSH 0.2.0 收口：roster 描述回归 + kix-focus 重入热修回填 + 回归夹具换代

### 严重：安装器标记区整段替换吞掉宿主设置行 → 重启后模型列表清空（已修）

**事故**：`upsertPresetBlock()` 找到 `# BEGIN/END kix-presets` 后整段替换标记区。而 0.2.0 的
`dsh-settings` 把退役的 `settings.yaml` **一次性导入当前 profile**（`importLegacyDocument` →
`configEditor.update(ns, values)`），configEditor 用 YAML AST 追加行、落点就在**尾注释之前**——
也就是 kix 标记区**内部**。于是执行一次 `kixparadigm install` 就删掉了这些导入行：本机实测被吞
`llm-pi-ai`（zai-vision / su2api / grok / zai-coding-cn 四个 provider 全表）、`ui-theme`、
`llm-deepseek`（主模型 catalog + image 声明）、`agent-presets`、`subagent-model-selection`，约
200 行；`settings.yaml` 已改名 `.imported` 不再被读，宿主重启后模型列表即为空。用户可见症状：
「我们之前设置的模型不见了」。

**判定证据**：合成一份「标记区内含外来行」的 patch 调 `upsertPresetBlock` → 外来行全丢（复现）；
隔离 0.2.0 实例把 `.imported` 复制回 `settings.yaml` 重启 → 八个 section 全部重新导入为 patch 行
（`grep '^- id:'` 得 agent-default-model / ui-settings-general / permission / llm-pi-ai / ui-theme /
llm-deepseek，provider 名齐全），且确认导入行确实落在 BEGIN..END 之间——**这就是触发条件**。

**修法**：新增 `splitMarkerRegion()`——只重写自有 `- insert:` 块（缩进行），标记区内的顶层行一律
视为外来行**原样保留并移出标记区**（保持相对顺序），先移出再写，下一次 upsert 不再看见它们；
`removePresetDeclarations()` 卸载路径同源处理，不替用户删配置；检测到外来行时打印计数告警。
+1 回归用例（外来行保留 / 移出标记区 / 二次 upsert 幂等）。

**恢复**：`settings.yaml.imported` → `settings.yaml` 后重启宿主，走产品自身的一次性导入路径即可
全量还原（隔离实例已实测；live 侧已就位，备份 `cordis.patch.yml.pre-model-restore-*`）。

### 用户可见回归：0.2.0 上 preset 描述全部消失（已修）

0.2.0 的 preset 由 profile 的 `cordis.patch.yml` 声明，**不再扫描 `.agent-presets/`、也不再读
`preset.yml`**；roster 描述只认声明里的 `config.description`（`dsh-agent-preset-registry` 按
`record.config.description` 投影，客户端渲染 `preset.description ?? "No description."`）。安装器
此前只写 `id`/`name`，两档描述因此在选择器里全丢。

修法：`renderPresetPatchBlock()` 从各变体安装目录的 `preset.yml` 读 `description` 写进声明
（`preset.yml` 保持唯一事实源；值走 JSON string，保证 `——`/`（）` 等字符是合法 YAML 标量）。
+2 单元用例（有/无 preset.yml）+1 端到端断言（装完后 profile patch 带 description）。

### 0.2.0 运行时热修回填唯一事实源：kix-focus 同步重入

0.2.0 的 `layers.effect` 在 append 后**同步** emit `tools/change`，`applyRestrict` 经监听器同步
重入；旧实现 `denied` 在 `restrict()` **之后**才登记 → 重入者看到的 fresh 恒为同一批非空 →
无限同步递归（实锤：6330 帧栈爆 `RangeError`，loader `composeError` 重载 entry 后永动）。
该修复此前**只存在于 `~/.dsh` 安装副本**（违反唯一事实源，重装即复发）——现回填四份仓库副本：
`restrict()` 前预登记 `denied`，抛错时回滚（语义与旧版「失败不登记」一致，失败名字留给定时重试）。
+8 回归断言，含一条方法层记录：**首调永不重入**（监听器尚未注册），所以「只在 apply 里放同步
emit」的测法会假绿——重入必须由已注册监听器的显式 `tools/change` dispatch 触发。

### 回归夹具换代（0.1.x 契约 → 0.2.0 契约）

- `scripts/patch-dsh-runtime.test.js`（原 11 项里 7 项假红 → 11/11 绿）：`createRestore` 走
  `createSessionFormatCatalogWithChildren([])`（0.2.0 的 v3→v4 边要求显式历史子级证据，空数组
  声明「该父级无子级」；0.1.x 回退共享 catalog）；Session header 版本读 `SESSION_FORMAT_VERSION`
  （0.1.x=3 / 0.2.0=4）；插件审计事件接受 0.2.0 的 `plugin:<type>` 改名形态（`ignorable` 不变）。
- `scripts/install-lib.test.js`（30/30 绿）：cap-patch「PATH dsh 无 registry 必须拒绝」用例不再
  依赖本机 0.1.5 现场——宿主机升级到 0.2.0 后 PATH dsh 自带 registry，旧前提从真回归退化成
  假红。改为自造无 registry 临时安装 + PATH shim，并记下陷阱：`which` 会跳过**非可执行**候选，
  忘了 exec bit 就等于测回了真 PATH。

### 验证纪律 / 结算加固批次（2026-09-24 事故提炼，本批一并入库）

- 新增 `memories/verification-lessons.md`（六条实证条目：**配置轴盲区**——生产默认与夹具的配置
  差异轴，测试全绿只证明该夹具配置下成立；**跨边界数字的权威是外部实现不是本地注释**；
  **判别器**判据——真实但非判别性的事实最危险；回归测试要落在未覆盖的轴上且在旧代码上红灯；
  规则没生效先查生效副本；对称壳式修复的次序可疑）+ persona/README 的触发索引。
- `kix-discipline`：green 时刻**配置轴提醒**（仅在触及配置面或契约声明了配置轴时单发，advisory
  而非新 gate）；测试命令识别补齐「直接跑测试文件」（`node x.test.js`）——本仓 yml 文档化的规范
  命令此前不被识别，测试全绿却记为 0、turn-stopping 反报「测试未运行」；配置轴清单收敛为全仓
  **唯一版本**（green 提醒 / no-test 提醒 / persona 交付前三问 / reviewer+qa 角色文件引用同一串，
  消除「主代理看短清单、green 后看长清单」的分叉）。
- `kix-settle`：与 discipline 的**双挂载让渡**（settle 挂载即认领「实现未结算」提醒，discipline 的
  no-test gate 让渡并保留 spec/red/lint；settle 未挂载则照常提醒，fail-safe 方向 = 多提醒）；
  会话主键 `session.id` + `agent.id` 兜底（旧实现无 session.id 即整段不记账）；提醒按 edit
  generation 节流（会话级 once 只覆盖第一代编辑，后续新编辑代静默）；编辑事件兼容
  `arguments`/`args` 两种形状。

### DSH 0.2.0 本体事实/指引融合（本批一并入库）

- `kix-route` 三条面向用户的失败文案改为两代并陈（常量 `SETTINGS_HINT`）：0.1.x 读
  `~/.dsh/settings.yaml`；0.2.0 启动即导入当前 profile 并改名 `settings.yaml.imported`，配置
  改在 profile 的 `cordis.patch.yml`（或 GUI 设置面板）——旧文案会把用户指向一个已不被读取的文件。
- 能力地图新增 §6「DSH 0.2.0 机制增量」：退役/改名对照、settings 契约、preset 声明契约、
  8 项新机制取舍（负空间明确）、**V4 会话格式端到端证伪**（不需要新增补丁 hunk；附「直接拿未
  迁移行喂 V4 门禁得假阳性」的方法层教训）。
- 安装/补丁链 0.2.0 适配：preset 声明 + 模块解析根（`scripts/dsh-runtime-resolve.js`）、会话
  历史补丁幂等化（`patch-dsh-runtime.js`）、压缩上限补丁脚本随包同行（en 包 `__dirname` 不指向
  本仓时必须自带）。

### 部署收口（实测）

四变体 `diff -rq` 干净（默认档 `agents`/`skills` 指针物化为目录、部署本地记忆
`pentest-360-evasion-lessons.md` 属预期）；19 个历史 `.bak-*` 清理；`npm test` 全绿
（installer 30 / runtime-patch 11 / consistency OK / pressures 24 / vision 20 / preset plugins
63 tests）；live profile 已写入两档 description（重启 `dsh web` 后选择器可见）。

## v1.3.17（2026-09-13）会话历史补丁入库 + 闭环取证经验沉淀

### 会话历史可用性补丁回填 + 0.1.5 迁移兼容（`scripts/patch-dsh-runtime.js`）

DSH 升级替换整个 `node_modules`；2026-09-10 手工打的 5 处补丁只存在于
`/usr/local/lib/dsh-0.1.2-rc.1/node_modules/...`，0.1.5 升级后全部失效——直接表现为
「很多历史会话打不开」。本次把补丁做成**幂等脚本入库**（7 条 hunk，逐条锚点唯一性断言，
`--check` 兼作升级后准入检查；`npm test` 的 `test:runtime-patch` 会在未重跑补丁时失败）：

- `dsh-session`：`Session.append` 落盘 `{ ignorable: true }` 信封标记（旧实现只读 surface 字段，
  标记被丢弃 → 插件事件变成「未知且非 ignorable」）。
- `dsh-session-persistence`：当前格式读取路径接受白名单插件审计事件。
- `dsh-session-format-v0-to-v1` / `-v1-to-v2` / `-v2-to-v3`：迁移链把 `web/glm-search-mcp-request`
  当 opaque/log-only 行带过并补 `ignorable`。**0.1.5 新增的迁移层在 v0 阶段拒绝未知历史事件，
  注释明确 "even when ignorable"**，所以原补丁（修的是 persistence 层）不足以修复本次故障。

### 0.1.5 迁移对「退役旧词汇」的兼容（实测驱动，fail-closed）

同一套 v0→v1→v2→v3 链还拒绝两类 0.1.2 时代能正常打开的日志：

- `subagent/descriptor` **version 2**：0.1.2 与 0.1.5 都把非 v3 描述符 fold 成 `undefined`（inert），
  0.1.5 迁移却在 v0 阶段拒绝整个日志 → 1099 个会话（全部早于 2026-09-09 08:11 装入 0.1.2-rc.1）。
- 早期 kix 注入写的 `form: gate/debug`（与 notice 同形、无消费者读该字段）→ 13 个会话。

两处都按「已知值放行、未知值仍拒绝」的窄白名单处理（descriptor `version: 4`、未知 form 仍 refuse）。

### kix 范式经验沉淀（三档 memories 同步）

tgguard 闭环取证实证写入 default / classic / English classic 三档 `memories/ai-agent-practices.md`：
旧实现先证红再收回归测试、mock 镜像真实外部约束、断言 wire/边界、副作用先验目标与作用域、
证据边界显式化。preset-null 保持空（消融对照不注入）。

**实测（本机 `~/.dsh/sessions`，走 DSH 自己的 `sessionFormatCatalog.createRestore` 完整迁移链）**：
补丁前 **1603 个 v0 会话中 1112 个读不了**（descriptor v2 1099 / 插件审计事件 151（81 个同时命中）/
退役 inbox form 13）；补丁后 **1603/1603 全部还原，0 失败**。正负样本见
`scripts/patch-dsh-runtime.test.js`（11 断言：合成 v0 工件 + `append`/`validateStoredEvents` 单点），
无安装运行时自动 skip。写盘前留 `<file>.orig-1.5` 备份可回退；生效需重启 `dsh-web`。

## v1.3.16（2026-09-11）DSH 0.1.5-rc.1 原生适配 + MCP 代理对齐 restrict ACL

### DSH 0.1.5-rc.1 原生适配（preset 挂载失败修复）

DSH 0.1.5-rc.1 下 kixparadigm **完全无法使用**：preset 挂载抛错 → 会话建不出来 → GUI
composer 永久 inert。两处根因，均已在 0.1.2-rc.1 与 0.1.5-rc.1 双实例实测：

- **`dsh-persona` 配置改名**：0.1.2 用 `text`（必填），0.1.5 改为 `prefix`（必填）+
  `suffix`，并把 prompt section 拆成 PREFIX/SUFFIX。四份 preset 的 persona 行改用
  YAML 锚点同时给出 `text` 与 `prefix`（同源，不复制文本）——两版都能挂。
  `consistency-lib.cjs` 的 persona 预算提取同步接受锚点前缀。
- **子代理 `toolFilter.deny` 含 `subagent` 会每次派发 throw**：`dsh-subagent` 用
  `composeFrom(childCtx, parent.ctx)` 把 preset 挂进**子代理自己的 layer**，
  own-layer 名不在 `restrictableNames` 内，`restrict({deny:['subagent']})` 抛
  `names unknown global tool "subagent"`。四份 preset 的全部 32 处 deny 名单移除该名
  （嵌套派发仍由 `kix-cost` 的 `tools.guard` + harness maxDepth 拒绝）。0.1.2 与 0.1.5
  的 `restrict` 语义一致，故这是两版共同的真缺陷，此前只在线上 preset 手改过、未回仓库。

**实测证据（隔离实例，DSH 0.1.5-rc.1）**：preset 挂载成功；persona 进入 system prompt；
7 个 `kix_*` 工具注册；`restrict.applied=true / denyCount=52 / error=null`，可见面 0 个
`mcp__` 工具；子代理派发 `subagent_lite` 成功（`echo kix-subagent-ok` → 原样返回，
exit 0，`autoActivated=true`）。同一 preset 在 0.1.2-rc.1 上同样 7 工具可用。

### MCP 代理对齐 DSH 0.1.2-rc.1 restrict ACL

- **kix-focus**：`kix_capability_call` 对被 `restrict` deny 的全局 MCP 省略 `agent` 走全局 `execute`。DSH 0.1.2-rc.1 的 `restrict` 是继承面执行 ACL（`get(name, agent)` 读作 absent），带 agent 的嵌套 execute 会 `UNKNOWN_TOOL`。scope 可见工具仍带 agent。
- **kix-guards v19**：外层 `kix_capability_call` unwrap `args.tool`，GitHub 写 main/缺 branch 与直呼同一 `checkGitHubWrite`。
- **单测**：mock agent 视图应用 deny；MCP 带 agent 的 execute 模拟 `UNKNOWN_TOOL`。
- **宿主**：GitHub MCP 环境变量对齐 `GITHUB_PERSONAL_ACCESS_TOKEN`（另见 systemd `EnvironmentFile=-/root/.dsh/mcp.env`）。**须重启 dsh-web** 才装载新插件；本会话已加载的旧模块不会热更。

## v1.3.15（2026-09-09）运行时修复批次入库：执行终态单源、门禁加固、视觉豁免、本机回环免 token

- **工具执行终态单源（`execution-result.cjs`，四根）**：kix-discipline 原先用 `result && !result.isError` 判成功，导致非零 bash `exitCode`（canonical `{kind:'foreground', exitCode:N}`）与后台 spawn（`{kind:'background', jobId}`）都被记成 green/lint 证据。kix-settle 早已按 canonical 形状判定，但 settle 已 require discipline、反向依赖成环，故抽出第三处共用模块，终态形状与语义只定义一次。
- **门禁/焦点/编排/纪律/信号/停滞/浏览器/预算/成本/路由加固与回归补测**：四变体同步（`kix-stalled` 补单元测试）。修的是既有的机械误判与边界，不改范式语义。
- **视觉桥豁免**：只对真正具备视觉能力的模型调整接管条件，保留 bridge / `subagent_vision` / 原生 `read_image` 与提供方配置。
- **`kix-webauth`（部署面插件 + overlay 行）**：web 绑定回环且请求 Host 回环时跳过浏览器一次性 token（Host/Origin 反 DNS-rebinding 栅栏保留），非回环 / LAN / `--trusted-host` 行为与上游一致；单元测试 `kix-webauth.test.js`。
- **docs/**：`kix-general-evolution`、`kix-runtime-verification`、`kix-vision-exemption` 三篇（研究阶段方案与运行态验收记录，含各自边界）。
- **门禁**：`npm test` 59 pass / 0 fail / 1 skip；四变体一致性守护通过。未覆盖：外部供应商推理、故障注入、完整 Web 会话执行记账 E2E。

## v1.3.14（2026-09-09）DSH 0.1.2 对接：web_fetch 打开、webhook→会话桥、原生模型选型留档

- **`web_fetch` 打开（`tool-web.config.fetch: true`）**：DSH 0.1.2 起宿主默认挂载 SSRF 加固的 `dsh-web-fetch-http` 提供方（公网地址校验 / 连接固定 / 同源重定向 / 字节上限），0.1.1 时代关闭的理由（无提供方 → SSRF 防护后移、目标由模型选）已消失。给 kix 的「外部语义密集 claim 至少一条可重放物证通道」补上原文取证面。实测：0.1.2 上 `web_fetch https://example.com` 返回 HTTP 200 + 解码正文；0.1.1 上同配置启动正常（无提供方时仅调用报错）。
- **`kix-webhook`：外部事件 → kix 会话（默认关）**：新增规则层插件（事件匹配 / 机器人忽略 / `maxSessions` fuse / prompt 模板插值），把一条已验证投递翻成宿主 `ctx.webhookRuntime` 的会话请求。默认档与 null 档均 `enabled: false`（发布默认关）；HTTP 入口与签名密钥属部署面，参考行在 `dsh/preset/patches/kix-webhook.reference.yml` + 覆盖层 `kix-webhook.runtime-overlay.yml`。激励面两副本字节一致，身份组登记只比两副本（classic/en 不部署——其组成不挂 webhookRuntime，多副本只会成悬空行）。实测（隔离 DSH_HOME + 真实 home 各一轮）：签名 POST → 202 → 新建 `webhook-*` 会话（preset=kixparadigm、system prompt 含 kixParadigm、prompt 由模板生成）→ 会话真实执行。
- **两条新机制事实（写进插件头与参考文件）**：①**profile 的 patch 覆盖不到 preset 组成内部的行**（配置面探针：预设 `disabled:true` + patch 只覆盖 `config` → 插件仍不加载），启用必须改预设文件；②**预设是 lazy mount**——冷启动后、任何会话之前的投递只回 202、不起会话；③**202 ≠ 处理成功**：入口校验失败才回 4xx/5xx，规则/建会话失败只写宿主日志。
- **原生子代理模型选型：验证可用、不默认开**：`dsh-tool-subagent.modelSelectionSettings`（0.1.1 无此字段）实测在 kix 组成下可用——schema 多出 `provider`/`model`/`reasoning_effort`、`subagent/model-selection-policy` 事件写入会话、`list_subagent_models` 返回白名单路由。未默认开的两条机械理由：宿主缺 `model-selection-settings` 行时**挂载即抛错**（非降级，会拖垮整个 preset）；白名单只认已注册 provider，写死等于把预设绑到某台机器的模型目录。步骤与实测边界见 `dsh/README-DSH.md`。
- **门禁**：`npm test` 50 pass / 0 fail / 1 skip（含 kix-webhook 单测 13 条）· `check-dsh-consistency` CONSISTENCY OK（`kix-webhook.js/.test.js: 2 copies byte-identical`）· `kix4.test.js` composition parity PASS（default/null 均 33 行）· `audit-selection-pressure-history --check` exit 0 · 0.1.2-rc.1 上端到端复验（web_fetch + webhook→会话）· 独立观察者只读复核（4 findings 全部修复：null parity、启用指引、202 语义、缺服务测试覆盖）。

## v1.3.13（2026-09-08）自举审计闭环：单源、悬空引用、守护布局无关

- **能力地图单源**：`skills/kixpower/dsh-capability-map.md` 经 diff 确认是 `memories/dsh-capability-map.md` 的旧子集（140 vs 202 行，无独有内容），删除重复副本。全部锚点由 `§数字` 改标题——classic 是 §6、默认档是 §4，只有标题「动态 Cordis 插件实测机制事实」两档都能命中；引用方 `kix-stalled.js`/`kixpower-v39-legacy-notes.md`/`kixpower-workflow.template.md` 同步改标题锚点。
- **悬空引用系统性清零**：默认档不部署 `DSH-ADAPTATION.md`/`PLUGINIZATION-ROADMAP.md`/`agents/`，却有 13 处按「preset 根」断言引用（含 `skills/kixpower/SKILL.md` 的「冲突时以该文件为准」权威指针）。13 处改为「classic 档」限定；新增 `dsh/preset/agents` 指针（与 `skills` 同款 120000 gitlink）并在安装时物化，货架内 `../../agents/*.agent.md` 5 条断链归零——四变体 `checkMarkdownLinks` failures=0（此前安装副本 5 条）。
- **守护自身布局无关**：`PLUGIN_IDENTITY_GROUPS` 由仓库路径改按变体名解析（只认已知仓库路径/安装目录名，外仓同名目录不并入）→ 安装布局下 `kix-consistency.test.js` 从 160 passed/3 failed 变为 168/0；live 探测支持仓库/安装两种布局并补安装布局断言；新增「默认档共享货架指针就位」门禁（探针移走指针即 FAIL 点名）。
- **安装器镜像语义**：`copyTree` 只对**指针条目**按源裁剪（普通目录绝不裁剪——安装副本 `memories/` 是 kix-mem 经验库根，误删即数据丢失）；复制保留 mtime 使重复安装幂等；`ensureDefaultShelf` 每次调用都做镜像同步并裁剪，修掉「packed 路径货架永不重同步」；安装日志把「镜像裁剪」与「目标侧独有」分开，不再谎报「保留未删」。
- **元规则可证伪**：registry 11 条各加 `proof{file,contains}`，校验 support 归属 → 文件存在 → 字面命中 → 非纯注释行，并排除 `PRESSURE_REGISTRY` 声明块——堵住 4/11 条 proof 的自指空转（改形真实载体即 4 条点名失败）。审计面改为显式契约 + `findUnscopedBullets` 反向断言（preamble/缩进/编号 bullet 同样被抓）；新增只读 `--deaths` 计数（7 通道 depth-0 调用 + 首末日期 + 根数），死亡条款从注释变成可结算，并补文档与 `KIX_SESSION_ROOTS`。
- **易变事实与卫生**：yml 断言数/工具数/包数去数字改稳定引用；发布脚本去掉个人路径；persona 恢复被压缩误删的行为约束（不得据此拒绝任务/按风险/执行）并与 en 对齐（4481/4500、9464/9500）；`kix-settle` ②③ 编号对齐头部；`incentive-lessons` 求助索引补 ⑨⑩㉑；根 README 与 `dsh/README-DSH.md` 事实纠正。
- **验收路径**：两路独立审查（单源 lens / 规则是负债 lens）→ 修复 → 独立 reviewer 攻击修复本身（3🔴：裁剪越界、proof 自指、指针未入库）→ 再修 → 独立 QA 复验 FAIL（指针未入版本控制、货架不自裁剪）→ 三修 → 复验 PASS（11/11，含 6 个负向探针）。门禁：`npm test` 25/25、`check-dsh-consistency` OK、registry `--check` exit 0、`test:pressures` 24/24、`install-lib` 20/20、安装副本 `kix-consistency` 168/0、四变体断链 0。

## v1.3.12（2026-09-03）skill 增量瘦身 + 运行层回仓 + 提交前语言 lint 回补

- **kixparadigm skill 279→126 行 / 24.7→10.1KB（字节 -59%）**：删除全部有替代承载的内容（VS Code 机制对齐→`DSH-ADAPTATION.md` 权威；机械保障复述→插件地图；认知本体→persona 锚点），保留 skill 独有增量（盲点图谱唯一展开版、三通道 prompt 模板、review epoch 冻结模板、跨厂商判据、碰撞方式、例外条款、留痕梯子、验证方法增量）。双通道逐条对比（执行方+跨厂商观察者）后修复 3 处 + 回补 8 项：修复 kix-settle 陈旧指针（classic 组成无此插件，标注"仅激励面"）、「阶段二相性」命名漂移断链（对齐 persona 实际标题「二相性与 review epoch」）、删除「测行为不测实现」三重注入；回补零载体误删（结算权与证据源分离/不加改变语义的安全网/silent_failure 检测/项目独有门禁/能失败的检查/tool_failure 两半句/Skill 渐进披露机制事实/盲点两处同步义务）。真源 `dsh/preset-classic/skills/kixparadigm/SKILL.md` 经目录指针共享默认档，三处部署 md5 一致。经验库卫生纪律经 memories grep 反证不补（`ai-agent-practices.md` 已承载）。
- **激励面回补 3 项血统矫正（registry 盲区产物）**：PRESSURE_REGISTRY（v1.3.11）只审计存量承诺、无入册审计——对照被禁用经典块逐条核验，发现 4 项有实证血统的矫正从未入册。回补 3 项：盲点图谱压缩列表（8 方向一行，并入三通道 bullet 尾部——推翻 v1.3.9「盲点图谱仍只在 classic」子决策）、提交前标准 lint/test（血统为旧版 SKILL.md 的 2026-08-12 实证注记，仓内 git 无 trace、文本传承）、编曲地板④「发布默认不做+用户明确指示即已决策不再逐次问」（v1.2.11 产品投诉整改血统，并入成员档 bullet；retirement 由 member-selection 条目显式独立于菜单存废）。marker 不变，registry 10/10 匹配，+372B 常驻预算内；补丁均为行为承诺非机制引用（避开 v1.3.1 悬空教学先例）。成本纪律收敛侧按⑲「单次经验只作候选」降级 candidate 不入常驻（机械面 kix-cost 已承载）。与 v1.3.6 菜单回补（⑰⑱）、v1.3.9 原因句回补同构——激励面缩减后第四次实证回补，结构性成因入 lessons ㉑。
- **分派判据注入（依赖×肥瘦二维裁决，lessons ①⑥ 浓缩）**：选择压段新增「分派先判依赖与肥瘦」bullet，置于「执行载体先于拆步」紧前，形成"先判派不派/怎么派，再判自己干时的载体"配对。判据三支：独立且够肥（数十秒级）→合并一条消息并行分派；独立而微小→直派串行（E2E 实证扇出固定开销不回本：小任务并行墙钟 34.8s vs 75.5s、非 cache token 2.7K vs 11.3K）；顺序依赖→一次派发背走整链自带 PASS 门，禁拆碎片并行再由主线程对账（①实证病灶：8 次碎片派发→5 次冗余巡检→20+ 滞后结算注入）。承载体例：⑬ 已验证「抽象原理句不足以完成载体归属，可操作裁决维度才有效」。registry 入册 `dispatch-dependency-weight`（choice-pressure+memory；retirement：两次匹配分派探针无墙钟/上下文净收益即删），条目 10→11，测试同步。classic/en 档不注入：classic persona 贴顶（4498/4500）、en 余量 110 chars 不足一句判据，且 lessons ①⑥ 跨档可读（memory 层共享）——差异记录在案，不为形式同步扩预算。教训⑥ 扇出模式本体仍候选，本判据只裁"何时并行"，不钦点扇出载体。
- **常驻层信息密度审计（-104c，克制收敛）**：逐 bullet 过承载归属后仅压两处——写码前 bullet 删 Rust/TS lint 命令清单（触发已由 kix-discipline 插件机械提醒承载，工具链命令是模型常识，保留"提交前跑标准 lint/test"承诺本体）；卡住时 bullet 删 experience 调用语法（工具 schema 自述参数，留 orchestration-lessons 指针）。主发现是常驻层已处于高密度态：11 bullets 中 9 个纯判据无口号，其余 2 个（三通道/执行载体）每个分句均有实证血统；v1.3.9 原因句回补与 v1.3.12 三项血统矫正已两次证明"激进压缩→回补"循环存在，本轮在 registry retirement 条款均未满足处停手。3181→3077c / 1442→1422 tokens。disabled 经典块（L37，~1900c）为不注入会话的回退资产，不占运行时预算，未动。
- **运行层回仓（`~/.dsh/.agent-presets` → 仓库 4 根身份组）**：orchestration v12 sleep 状态门（措辞 OR `inflightBackgroundDispatches>0`）+ 测试 + lessons ⑬；classic 运行层领先的 discipline（`.dsh/settings.yaml` 为 artifact、node heredoc 不算测试）、focus（tokenized `kix_capability_search` + 目录含 search/call）、route（grok/xai 作 cross hop、跳过未付费 deepseek parent）提升到全部 preset 根，避免身份组漂移。不搬运 runtime `skills/` 目录（incentive 仓库侧是指针）也不灌 Copilot 家目录第三方 skill。
- **cross-vendor provider 自动 failover**：`kix-route` 不再在首个 QUOTA/402 后直接丢掉异质观察。cross child 遇 QUOTA/AUTH/RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT 时熔断当前 provider，并由宿主标准 `{kind:'retry'}` 在同一 child 内重走路由；默认最多换 2 家不同的健康异厂商（总计最多 3 家），无备用或耗尽才按零证据终止。上下文过长/请求格式等非可用性错误不换厂商；`crossProviderFailovers: 0` 可禁用。
- **kixpower 成员 role-first 常驻化**：修正 generic `subagent` 常驻、`reviewer/dev/qa` 隐藏导致的 role drought。三成员现在直接可见，职责命中优先专用成员；generic 仅承接无归属 Explore/研究。重大审查按风险并发 2–4 个 `subagent_reviewer` 实例、每路不同 lens；`subagent_cross` 是厂商独立维度，可补/替一观察路但不替代 reviewer 契约。保留 `kix_capability_call` 成员兼容入口和 Sprint `current_sprint` 自动注入；lite/thinker/vision/fork 仍按需。delegation audit 改为只解析真实 `type: tool/call` 事件并按源文件路径计数，杜绝 header/schema/label 假阳性。
- **提交前按语言语法检查回补**：persona 把 clippy/fmt 清单交给插件后，kix-discipline 实际只 gate 测试——CI 红来自未跑 fmt/clippy 的化石。现按扩展名记账（Rust 拆 fmt/clippy 两族 AND；JS/Go/Python 各一桶），`git commit` 与 turn-stopping remind 不 deny；`cargo test`/`npm test` 不算 lint；文档/artifact 不记账。VS Code Copilot 恢复 `pre-commit-lint-check.ps1`（对暂存文件跑 rustfmt --check / gofmt；prettier/ruff 仅在项目本地配置存在时跑；失败才 deny；clippy/eslint 仍走插件记账）。

## v1.3.11（2026-09-01）结算职责分离 + 执行载体与选择压校准

- **kix-settle v5 分离终局裁决与证据生产**：commit-blind 只在根 settlement authority 生效，depth/parent lineage 标记的 evidence child 不再递归结算并覆盖自己的原始报告；源码/测试编辑后无终态验证的提醒仍覆盖所有 agent。verdict 检测从全文关键词收窄为终稿前 12 个可见行中的独立结论行，代码块、规范讨论与元引用不再误触发。已有终态执行证据、仅 1–2 个源码/测试文件且无 fresh observer 的根会话按 session id 稳定 1/16 盲抽样：有效反例重估风险分类，零 finding 只算弱证据、不自动降强度。验证记账补齐 `probe` 的真实 `exit_code/timed_out` 字段，失败或超时不再误清账；`run_code` 继续接受无 exit code 的结构化成功结果。默认 persona/经典中英文认知层补一句式 falsifier，pressure registry 与会话审计报告抽样候选；null persona 保持消融不注入新选择压。
- **执行载体选择前移到步骤拆分之前**：按整段机械工作的上下文字节、调用往返、共享状态/控制流和跨工具变换收益选择 run_code，而不是拆成单步后逐项默认 native；机械取数/计算的临时 JS/TS 直接进入 run_code，不再包装成 `bash node -e`/heredoc；bash/probe/native 保留给已有项目脚本、shell 原生 CLI 或整段一个输出已决策就绪的操作。语义判断、编辑、审批、破坏性/发版等外部副作用和逐步观察验证仍走 native，不设调用配额，null 消融面不动。会话史实证与回收判据进入 orchestration lessons ⑬。
- **常驻行为承诺去口号化**：默认 persona 将每条承诺显式归入 plugin/audit、激励/选择压、memory 或删除；新增 `audit-selection-pressure-history.cjs` 与 10 条 pressure registry，CI 阻止未登记 bullet，并以会话史候选审计路由、独立观察、inline 程序包装和上下文肥输出。修复 experience 坏指针，删除 skill/core 的“复杂任务自动 CEO/固定角色序列”承诺；审计候选不作为配额或 hard gate。

## v1.3.10（2026-08-31）run_code 信任姿态对齐 + Code Mode 进入活跃选择压

- **退役 `run_code` 1b 静态能力扫描**：用户明确选择让 Code Mode 对齐 DSH 官方的 bash-equivalent trust posture；worker 只提供 containment，不是 security boundary。旧门禁用字符级 API 塑形维护 `path/util/crypto`、fs 只读和 fetch 域名白名单，既误拦 `assert/url/zlib`、`openSync(..., 'r')`、普通 `constructor` 内省，又可被 computed property / `globalThis` / dynamic codegen 绕过；限制真实、保护不可强制。现删除 1b hook、专属 span/fs/fetch 解析链、`netAllowlist` 注释和伪安全断言，保留 orchestration 仍消费的 `executableJsSurface`、所有终端/Git/SQL/控制平面/GitHub 门禁，以及 `tools.*` 子调用的完整 pre-execute。新增真实 worker E2E 覆盖 builtin、`Function`、空环境、临时 fs 写、短生命周期 child process 与 loopback fetch。残余风险如实保留：原生副作用不再逐动作审计，且 worker 终止不保证回收派生 OS 进程。

- **Code Mode 进入活跃选择压但不成为默认**：默认 `persona-incentive` 原先未呈现 `run_code`，能力存在却容易被忽略；现在把 JS/TS 的确定性筛选、聚合、批处理、局部控制流与跨工具变换作为可选执行形态，并同步 classic / EN persona。语义判断仍留主线程，单步操作、需可回放证据的验证/观察与审批动作仍走 native，且明确按实测成本在 run_code、bash/probe 间选择、不钦点默认工具，避免重演 run_code 文本地位过高导致的 ROLE_DROUGHT；null 消融面不动。

## v1.3.9（2026-08-26）激励面原因句回补 + 写时身份组分簇

- **激励面补回二相性/异质性的「为什么」**：1.3.8 把活锚点换成 review epoch 手续后，默认会话不再每轮看见「两阶段不互泄漏」和「同权重会共享盲点」。手续仍由插件强制；原因句压回既有三通道/二相性两条，不新开章节、不灌经典全文。classic/en persona 与 `kixparadigm-core.instructions.md` 同步；null 消融面不动。写码前补回交付前三问（真实链路 / 证据维度 / 独立验证）——settle 只盯有没有跑，不盯证据对不对；盲点图谱仍只在 classic。
- **写时身份组不再重复检查变体差异**：`checkPluginPair` 与 `runAllZh` 共用 `PLUGIN_IDENTITY_GROUPS`。语言中立插件仍 4 根比对；`kix-budget` 按 incentive（default+null）与 classic（zh+en）两簇；`kix-probe` / `kix-settle` / `kix-mem` 只比实际存在的 incentive 面副本。写 `kix-settle.js` 不再误报 classic/en missing，写 `kix-budget.js` 不再把设计差异当漂移。CI 去掉硬编码豁免名单。伴侣 `*.test.js` 才归一到源码簇；独立 smoke（如 `kix4.test.js`）按自身名字，不映射成不存在的 `*.js`。语法跳过看原始 basename，已存在测试文件不再误开源码语法检查。
- **发版卫生**：live 身份组断言从本文件位置找回仓库根，不再绑 `process.cwd()`——`npm test` 会 `cd` 进 plugins 再跑 `node --test`，cwd 耦合会把 4 副本检查误判成 0 copies skipped。
- **伤重复操作，不回仪式**：`pushTargetsProtectedRef` / `isForcePush` / `isGhDestructive` / `reviewShellMutation` 都按本条调用参数判定——不再把同行 `gh pr create --base main` 当成受保护分支 push，不再把后段 `rm -f` 当成 force-push，不再把 `grep`/`commit -m`/`node -e` 里的 `gh repo delete` 或 `writeFileSync` 字面量当成真删除/真写入。JS 数据面剥离在 regex/division 歧义时仍空白化字符串/注释，不再回退扫原文；`python -c` 同样先剥字符串/注释再判 `open(`/`os.remove(`。shell heredoc 正文不当命令——`cat > deploy.sh <<EOF` 里写 `git push --force origin main` 不再硬拦。`python3 script.py -c` / `python3 -m pytest -c` / `node script.js --eval` 是脚本或模块 argv，不是解释器源。`git push -o …main…` 的 option 值不是目标分支；`#` 注释里的 `>` / `--force` / `main` 不是命令参数。除法后字符串里的 `/` 不当正则结束。`#` 注释里的 `;`/`&&`/`|` 不拆成后续命令。管道喂 SQL 先剥引号/注释再判，`echo "never DROP…" | mysql` 不再硬拦。`git push` 说明里的 `--force`/`main` 不是 flag 或 refspec。提交说明里的 `git -C` 不是仓库根。`grep TRUNCATE | psql` 是过滤模式，不是 SQL。除法后的 `//`/`/*` 注释不当正则结束。review epoch 对 `git branch`/`git config`/`stash`/`remote`/`tag`/`notes`/`worktree`/`reflog` 按参数分读写——`git branch -a` / `git stash list` / `git tag --points-at HEAD` 放行，`-D` / `stash drop` / `tag v1` 仍拦。`kix_discipline_spec` 落盘失败返回 `ok: false`（ctx.fs 失败回退 node:fs）；`kix-signal` 看见磁盘上完整 `spec.md` 不再催再调一遍。

## v1.3.8（2026-08-24）provider 熔断 + 递归 review epoch + terminal settle

- **subagent lifecycle parent 绑定闭环（发版审查修复）**：宿主 `subagent/start` / `subagent/end` 是 scope-keyed 单参数事件，`parent` 不作为第二实参传入。kix-route、kix-orchestration、kix-settle 改为在 start publication 边界通过 `ctx.agents.get(info.id).session.header.parentSession` 恢复父代理；orchestration/settle 再按 `runId` 缓存到 end，覆盖 end 前 child 已从 registry 移除。真实单参数事件与递归 child 回归关闭了 QUOTA parent steer、递归 review tree、QA return 和 fresh observer 原先的静默失效。
- **环境同步伪 symlink 展开**：`sync-dsh-preset.ps1` 只展开显式声明的仓库内目录指针（默认 preset 注入 `dsh/preset/skills`），兼容 Windows `core.symlinks=false` 文本指针与原生 symlink，并统一 Windows 8.3 短路径/长路径表示；普通单行文件保持文件语义，缺失/越界声明 fail-closed。避免把 `skills` 指针复制成错误的 `skills/skills`，并让 target-only / dry-run 幂等统计基于展开后的真实来源。新增 Node 驱动的 PowerShell 7 / Windows PowerShell 5.1 回归。
- **子代理 QUOTA/402 provider 熔断闭环**：kix-route 在 prepend 的 `agent/request-error` 边界识别 child 首轮首步 `QUOTA`/HTTP 402，阻止旧 child 进入宿主 LLM retry，并将其按零证据反馈给父代理。HTTP 402/Insufficient Balance 进程内硬熔断，其他 QUOTA 保留可配置 TTL；健康 child 仍统一跳过 unhealthy provider。反馈不再命令立即重派，只有该异质视角仍是当前 claim 的未解决信息缺口时才由协调线程另派；429/网络/非首轮失败沿用宿主既有 retry 契约。
- **递归 review epoch 与 artifact 新鲜度**：kix-orchestration 识别 `review_stage` / `review_policy: read-only` / 绝对 `artifact_root` 元数据，把整个递归 review tree 绑定到同一冻结 revision。树内最后一个 child 结算前，协调线程不能编辑该 artifact；只读观察者仍可递归派 probe、运行验证和在 artifact 外写临时 reproducer，但 `edit`/`write`、常见 shell 写入及 Git 状态变更会被拒绝。结算时复算 HEAD、tracked diff、status 与 untracked 内容指纹；变化使旧 review/APPROVE 失效。
- **terminal settle 与 revision 绑定**：kix-settle 跨初始 cwd 统计源码/测试编辑，复用 kix-discipline 的测试/build/lint/typecheck/verify 分类；foreground 只按真实 exitCode=0 记账，background 必须由 `job_output` 到 terminal success，且只清当前 edit generation。subagent spawn 不再算 fresh，只有 `subagent/end=completed` 且有 closing message 才算；工具名不再伪装实际 provider 独立性，也不因同 provider/APPROVE/失败调用机械补票。
- **native sandbox schema 与会话权限对齐**：kix-focus 在 system-prompt assembly 读取当前 session 的有效 sandbox/approval；danger-full-access 或 approval=never 时，从 bash/pwsh/write/edit 的模型可见 schema 删除不可用的 sandbox_permissions/justification，不修改执行定义与 run_code SDK。严格 native 桥接不再逼模型伪造站立权限或空 justification；较窄 + ask 会话仍保留真实 denial 后的一次性升级。新增 full/never、narrow/ask、session override 与零突变回归。
- **宿主 native optional 根修**：DSH 仅在模型直呼 wire clone（native/both，以及 code 模式唯一的 run_code 传输工具）中把根级 optional 且原 schema 不接受 null 的字段投影为 `original | null`；Code Mode SDK 与原 ToolDefinition 保持不变。agent-loop 在模型调用进入调度、tool/call 持久化、guards 和 validation 前，把这些 synthetic null 规范化为 omission；required、未知、nested、原生 nullable、false/0/空串及程序化/Code Mode 子调用均不改。权限配对、strict-wider 与 allowed-once 审批继续由原执行契约强制。
- **tool_failure 分类勘误**：参数/schema 错误首错禁止原样重试，仅确认 native schema 不可满足时换呈现；sandbox denial 只按 denial/approval 契约处理，不得换面绕权限；网络/服务暂态错误仅在幂等且无未知副作用时最多 3 次总尝试（含首次）。同步事实源、classic 与 en 镜像，并删除“tool_failure 已由 kix-guards 机械强制”的失实声明。

## v1.3.7（2026-08-23）独立观察者分级 + 审查去重 + 写后结算

- **同步与路由契约加固**：`scripts/sync-dsh-preset.ps1` 改为纯 ASCII、Windows PowerShell 5.1/PowerShell 7 通用实现，移除 `??` 与 UTF-8 无 BOM 解析依赖；仍保持只新增/覆盖、不删除目标独有文件。共享 `consistency-lib.cjs` 新增 `subagent_cross` 配置契约门，要求工具行固定绑定非降级的 `kix-route:cross` 哨兵且路由插件启用，并以正反例回归防止未来同厂商误结算。

- **独立简约与语言原生语义 observer（candidate scoped trial）**：kixpower-review 阶段 2.2 在用户明确点名 KISS/DRY/SOLID/YAGNI/LoD、跨模块重构/抽象/重复结构，或语义面明显超出主线程覆盖时，恰好派 1 个独立 discovery observer；小改/格式/生成物不触发。观察者复用现有只读 reviewer 的 `perspective-discovery` 模式，不读 review 草稿、历史评论、known list 或其他结论；五原则只作 lens，目标语言原生语义与项目/安全契约优先，不给严重度/修法。主线程回流前冻结 own candidates，回流后按源码/契约核验，并记录 candidates/verified_unique/overlap/rejected/context_insufficient 供至少 3 次匹配任务后的晋退判断。不进 persona、不拆五角色、不替代阶段 2.5 claim verification。

- **ZCode 移植回馈的 DSH 原生吸收**：review 发布前在 fresh 复核完成后 GET 历史 review/inline/issue comments，并连同 PR/issue 与 AGENTS/ADR/consilium/remediation/QA sign-off 建 `{source,status,rationale}` known list；已声明取舍无新反证不重复发布，有新证据则引用原决策作重新审议。deterministic gate 改为从当前 CI workflow + manifest/scripts 推导，保留 build tags/features/target/文件模式与环境前提；同源模型一致不增加独立置信，major+ 仍需可复算证据。大型审查正交视角、机械等价验证、修复红绿结算、观察 prompt 防渗入均按 n=1/Tier 2 进入 candidate memories，不升 persona/固定拓扑。
- **kix-consistency 写后结算**：修复 pre 只检查旧文件导致的首写盲点；成功 write/edit 后按实际文件重跑相关子检查，初始全绿后同次写入引入 persona 超预算或 plugin 镜像漂移会在同一次 post-execute advisory，修复旧漂移不再收到过期提醒，失败/被拦/取消写入不结算，ask 已确认不重复提示；写后 I/O 异常静默降级，非 accept 下游不空耗 remindOnce。新增 persona/plugin 首写、修复消旧提醒、失败短路、异常隔离、非 accept 与 waterfall context 保真回归，四副本继续字节一致。

## v1.3.6（2026-08-21）激励面选择压 + settle v2 + 可选 contract

- **kix-settle v2（高置信提交时刻结算）**：出生证明 PR#33 审查实验（merry，glm-5.2）。4 个 fresh 评审人全部 request-changes，唯一 LGTM 来自写过结论的主代理；拉取式记忆在发布 review 前未被查询。现有 kix-settle 只盯「有编辑且无执行」，审查类无编辑交付打不中。机制：无工作区编辑 + 终稿像审查结论（LGTM / APPROVE / request-changes / 可以合并）+ 本会话未派独立观察者 → advisory steer（每会话一次）。清账 = 派过 `subagent` / `subagent_cross` / `subagent_reviewer`（含 `kix_capability_call` 代理）。不阻断、不规定验证方式。进行中/软赞不触发。明确不升格：契约长度假说已被本实验处决；注入裁剪不进机制。契约二分 / 严重度校准进 `incentive-lessons` ⑯。default / null byte-identical；classic 仍无 settle（设计如此）。
- **可选 `contract` 槽接到 `kix_discipline_spec`（EXP2 第一杠杆接线）**：S3 草稿已有「必须不变 / 必须改变 / 必须成立 / 契约歧义与解读假设」，落档工具此前丢弃该行。现与 `mode` 同级可选：写入 `kix-discipline/spec.md`、round-trip、不进完整性判定、不做内容质量解析、缺省不 deny。四副本 byte-identical。
- **激励面恢复选择压（思考层仍是激励面，能力自选）**：活 persona = 压缩思考锚点 + 效用准则 + 属性路由。`skill-filesystem` 启用；默认档 `skills/` 相对链接 classic 货架（仓库单源）。`kix_capability_search` 增 `kix-surface` 组（空查询第一组：skill/experience 常驻直呼；成员档走 capability_call；`/kixpower-*` 写在 hint）。不恢复仪式流水线、不搬 `agents/*.md`、不改默认名、null 消融面保持最小、不打开 kix-budget。死亡条件：两轮真实任务 skill/`kix-surface` 零调用 → 收回货架或该组。
- **安装面**：`npm pack` 丢弃 git symlink，Windows `core.symlinks=false` 把链接检出成文本指针。安装器跟随目录链接 / git 文本指针，并在打包后默认档无货架时从 classic 物化到 DSH_HOME（不改包内源树）。zh/en `install-lib.js` byte-identical。
- **picker / README**：默认不再写「质量持平经典版 / 无常驻三通道 / 无 skills」。选择器是任务属性，不是「半价 = 没有脑子」。
- **局限**：宿主插件快照按名缓存，磁盘改完须重启才加载；启发式只辨大效应（n=1 PR）。

## v1.3.5（2026-08-20）web_search 恢复常驻 + 工具描述压缩

- **web_search 三分法回滚（默认 preset）**：曾尝试把 `web_search` 从常驻挪到 `ACTIVATABLE_TOOLS` 渐进披露。评估否决——低频工具断 KV 缓存一次的成本（cacheRead:input 实测 127:1，长会话全价重读）远超省下的 ~660 tok/步常驻税；且 `tool-web` 是 preset 行注册的 scope-local 工具，`restrict` deny 裁不到（旧测试把 web_search 塞进全局视图断言 deny 含它 = 假绿）。本版：`agent.cordis.yml` 的 `tool-web` 恢复常驻；`ACTIVATABLE_TOOLS.web_search` 删除；`kix-focus` deny 清单不再假装能裁它；capability 目录 search 组改回「常驻可直接调用」。
- **工具 schema 文案压缩（常驻税）**：缩短 `kix_capability_call` / `kix_tool_activate` / `kix_tool_deactivate` / `kix_discipline_spec` / `probe` / `experience` 的 description（保留行为锚点与何时用/何时不用；砍机制复述）。job 组 hint 改为「list 确认存在 → output 读结果 → kill 停止」。
- **测试**：`kix-focus.test.js` 改断言——`web_search` 不在 ACTIVATABLE、restrict deny 不含它、常驻性由 cordis 行决定。四副本 identical（default / classic / null / en-classic）。
- **npm 经典模式**：1.3.4 已修好 variants 安装面，本版保持 `kixparadigm` + `kixparadigm-classic`；en 仍为 `kixparadigm-classic-en`。

## v1.3.4（2026-08-20）persona 预算口径修正 + 经典模式随 npm 安装（1.3.1–1.3.4 首次进 registry）

- **发版收口**：npm 上一次是 `kixparadigm@1.3.0` / `kixparadigm-en@1.2.23`。1.3.0 tarball **含** `dsh/preset-classic/`，但安装器只认单一 `presetDir`，postinstall 只把默认激励面拷到 `~/.dsh/.agent-presets/kixparadigm/`——用户反馈「发布的包没有经典模式」= 安装面漏装，不是打包漏文件。本版 `package.json#kixparadigm.variants` 声明 `kixparadigm` + `kixparadigm-classic`，安装器逐变体拷贝；en 包安装 id 对齐 `kixparadigm-classic-en`。`npm i -g kixparadigm` 后模式列表应同时出现两者。en 包从 1.2.23 跳到 1.3.4（中间 1.3.0–1.3.3 未单独发 en）。
- **背景**：kix-consistency 运行时报警「dsh/preset persona 5510 chars > 4500」。归因（git 考古 + 逐块测量）：**测量口径失真，非真实膨胀**——v1.3.0 激励面转正后，`dsh/preset` 含 disabled 经典 persona 遗产块 4160 chars（死文本，不注入会话），旧 `extractPersona`「首个 text 块到锚点」口径把它计入「常驻预算」，而真实活跃层（persona-incentive）仅 **1274 chars / 225 estTok**（预算 4500/2600 的 28%/9%）。四根实测：classic 4131/2271 ✅、null 190（无预算挂载）、en 9137/1651 ✅——**瘦身成果一直都在，被冤枉的是尺子**。
- **修复①（测量口径）**：`extractPersona` 重写为「活跃常驻层」语义——只计 agent-instructions 锚点前**非 disabled** 条目的 text 块（6 空格缩进内容，不含条目脚手架）；条目级 `disabled: true` 按精确 2 空格缩进锚定，text 内容行内出现同字样不误判；锚点缺失仍报错（结构损坏不放行）；disabled 块全部存在时 persona='' 测量真值。
- **修复②（预算单源）**：新 `PERSONA_BUDGETS` 常量进 lib（zh 4500/2600、en 9500/2600）——曾双源漂移：`runAllZh` 硬编码 **6000/3400**、运行时插件本地常量 **4500/2600**，同一检查两套阈值（CI 放行、运行时报警的分裂根源），这正是本库使命要消灭的双源形态，阈值自己却逃逸了单源。`runAllZh`/`runAllEn`/kix-consistency.js 三处消费点全部改饮 `lib.PERSONA_BUDGETS`。
- **单测**：kix-consistency.test.js **122/122**（111 基线 + 8 新增：disabled 遗产块不计 / text 行内字样不误判 / 超预算仍拦（口径修正≠放松）/ 锚点缺失报错 / PERSONA_BUDGETS 导出 / 插件无本地字面量 / runAllZh 无 6000 硬编码）。三文件（consistency-lib.cjs / kix-consistency.js / kix-consistency.test.js）× 4 源副本 identical。
- **一并收编**：kix-budget 劝告文案去通道点名（只定价不路由，与 v7 编曲保育同构）已同步 default+null（L3 配对一致）。`preset-null` 仍是消融对照，**不**随 npm 安装（只进 tarball 的 `dsh/` 树，variants 不声明）。
- **上轮勘误**：曾报「CLI 不查 persona 预算（文档-实现漂移）」——误：CLI 经 `runAllZh` 查了，真实问题是阈值双源（本条修复②）。grep 单点证据导致的错误结论，已修正归因。

## v1.3.3（2026-08-20）run_code 三块受控能力放开（kix-guards v16）

- **背景（用户指示，接 run_code 能力面讨论）**：v13 一刀切拦截全部 require/import/fetch/fs 直写，组合层被迫绕道 bash 文本解析（格式脆弱）或逐工具往返（丢上下文经济性）。本次放开三块**低风险、可静态判定**的面，其余拦截不变：
  ① **纯函数内置模块白名单**——`node:path`/`node:util`/`node:crypto`（含无前缀形与 `path/posix`、`util/types` 子路径），加载调用+安全成员链放行；链内出现 `constructor`/`process`/`fetch(`/`eval(`/`WebSocket` 守卫 trim 到仅加载调用（`path.constructor("…")()` 代码生成仍拦）。
  ② **fs 只读元数据**——允许 `require/import('node:fs'|'node:fs/promises')`；stat/readdir/readFile/realpath/access 等只读面放行；写 API（writeFile/rm/mkdir/rename/open/…Sync 全系名单）按**调用模式**拦截——FWRITE_RE 在 fs 已加载时对**剥离数据面后的语法面**匹配（字符串提及零误伤），deny 引导改用 write/edit 工具。fs span 仅覆盖加载调用不延伸链，`require('node:fs').writeFileSync(…)` 直链写保留 v15 拦截语义。
  ③ **fetch 字面量 URL 域名白名单**——`cfg.netAllowlist`（默认 `api.github.com,github.com`，支持 `*.suffix` 通配）；**仅引号字符串字面量**，模板 URL（`${}` 表达式不可静态判定、blank 会隐藏实参代码——自查发现的绕过路径）、变量/拼接 URL、相对 URL 一律不 blank → 命中黑名单 fail-closed deny；第二参含 `process`/`constructor`/`eval(` 同样不豁免。轮询+聚合场景（等 CI 状态）放开。
- **实现机制**：`collectAllowedSpans` 在原文做字符级精确 span 匹配（起点在字符串/注释/模板 raw 内 = 数据面跳过；`.`/`?.` 前缀 = 属性调用 `a.fetch(` 不豁免）→ `runCodeSurface` 先 `executableJsSurface` 等长剥离（偏移稳定）再 span 等长空白化 → 黑名单照常匹配残留面。非白名单内容不进 spans → 原文保留 → 拦截（fail-closed 不变量）。v13 全部歧义规则（regex/division/tagged-template/U+2028）原样保留。
- **不变量**：v15 deny 集除三块白名单外逐例保留（263 基线仅 1 例语义翻转：`import("fs")` 裸加载无写调用 deny→allow，按 v16 语义注明）；child_process/process/eval/Function/constructor/WebSocket/未知模块照旧 deny。
- **已知局限（如实声明，API 塑形层非安全边界，真机械层是 sandbox）**：`globalThis['re'+'quire']` 拼接混淆不拦（v15 同级覆盖）；fs 别名（`const w=fs.writeFile; w(…)`）不拦（v15 同级）；fetch Host 头注入属 SSRF 上游防护——白名单域名本身是信任边界。
- **单测**：286 组全绿（263 基线 + 23 新增：纯模块 6 / fs 只读与写拦 7 / fetch 白名单与 fail-closed 9 / hostAllowed 纯函数 1 / cfg.netAllowlist 配置实例 1）。8 副本 identical（源 + dsh/preset-classic + dsh/preset-null + en/preset-classic-en + 宿主 kixparadigm{,-classic,-null,-classic-en}），每副本独立跑测全绿；sync-dsh-preset.ps1 DryRun 幂等（相同 41/更新 0）。kixincentive/kixincentive4f 的 guards 为独立演化版（md5 异源），不在一致性契约内未动。
- **生效条件（挂账）**：宿主按 preset 名缓存插件快照——**须重启 DSH 进程后新会话复验**：①三块放行真实可用（run_code 真机 fetch/import）②等价面 5 拦 3 放不回归 ③cfg.netAllowlist 经 agent.cordis.yml 配置链生效。
- **退役条件**：若实测出现经三块开口的真实破坏事故（fs 写绕过 / 白名单域 SSRF 被利用），回退 v15 一刀切并在源文件头记录第二轮出生证明。

## v1.3.2（2026-08-20）kix-settle 投递端补齐 + 插件面全开（用户裁决）

- **插件全开裁决（用户，2026-08-20）**：默认 preset 全部 6 个未挂载插件恢复启用——kix-discipline / kix-orchestration / kix-consistency / kix-commands / kix-signal（移除 `disabled: true`）+ kix-stalled（注释态转启用）。**依据（诚实分级）**：①常驻认知层缩减（persona 激励面）有 EXP1 实测（½ 成本），但**插件层关闭无对照实验**——v2 冻结锚点（49f820…）中这 5 个插件本就是 disabled，是实验配置继承而非 v1.3.0 新决策；②"关了更好"从未双臂归因（⑨ 纪律），用户裁决：缩减只属于常驻层，插件全开。kix-stalled 为 candidate 状态（1 次夹具 E2E），按全开裁决启用，晋级/退役条件不变。prompts/ 目录（5 个 kixpower 流程文件，~64KB）从 classic 复制到默认+null，kix-commands 五个 `/kixpower-*` 命令完整可用。
- **kix-settle 只观察不投递的半成品修复（会话实弹审计发现）**：初版（v1.3.0，2026-08-19）只实现了 post-execute 状态记账（edits/execs/executedSinceLastEdit），注释声称的"交付时（agent/turn-stopping）单发按零结算 steer 提醒"从未落地——`makeUserMessage`/`settleText` 定义后零调用、`reminded` 字段预留未读、`apply()` 内无 `agent/turn-stopping` 处理器。本次补齐投递端：回合收尾时若存在工作区编辑且最后一次编辑后无任何新进程执行（probe/run_code/python/pytest 均算清账）→ `agent.steer()` 单发一次 advisory 提醒（reminded 置位，每会话一次）；防御包裹保证投递绝不阻断回合。语义与 kix-discipline 的 green gate 互补但更宽。
- **修复路径**：参照 kix-discipline 既有投递模式（`agent/turn-stopping` + `agent.steer(makeUserMessage(...))`）——宿主事件与投递 API 均有同族实证，非发明新机制。
- **单测**：新建 `kix-settle.test.js`（10 断言）——监听器注册（post-execute + turn-stopping）、记账（edit/write 计数、工作区外不计、probe/run_code/执行类 bash 清账）、投递（有编辑无执行→steer 单发且含按零结算语义、有执行→不提醒、无编辑→不提醒）、reminded 单发不重复。宿主副本（`/root/.dsh/.agent-presets/kixparadigm`）同测全绿。
- **同步**：源仓库 `dsh/preset/` + `dsh/preset-null/`（消融变体同修）+ 宿主安装副本两处（kixparadigm / kixparadigm-null）四副本 identical；kix4 冒烟 27/27 全绿（含 kix-probe/kix-mem 既有断言与三件套构成 parity）。
- **真实会话行为实测（2026-08-20，宿主重启后）**：构造「1 处工作区编辑 + 末次编辑后无执行 + 回合收尾」场景——宿主在 `agent/turn-stopping` 注入唯一一条 `source.plugin=kix-settle, form=notice` user 消息，文本与 `settleText()` 逐字一致；会话记录全量核对恰 1 条（reminded 单发成立）。同时实证宿主插件快照缓存：磁盘同步后必须重启宿主（PID 139078→144237）才加载修复版。
- **生效条件**：宿主按 preset 名缓存插件快照（v1.3.0 已知宿主缺陷）——磁盘修复对运行中进程不生效，**重启宿主或换 preset 名后 settle 投递才真正上线**（本条即重启后实测闭环）。

## v1.3.1（2026-08-20）kix-guards v15：预算线结算 steer（v14 死亡证明）

- **哲学自检驱动**（`kix-discipline/philosophy-selfcheck-v131.md` F1 裁决）：commit 预算线从硬 DENY 降为**结算 steer**——超预算不拦 commit（可逆、本地），post 成功后注入一次对账提醒（v12 控制平面同款 pending 机制，每会话一次）：①迭代节奏真实变快（CI 修复链）→ 同步 commit_budget 到 progress.md；②预算合理而提交超速 → 收敛粒度或拆分 Sprint。硬帽 fuse（`COMMIT_HARD_CAP`=10 次/小时，含 amend，不可配）保留硬 DENY——失控 thrash 不响应 steer，由 fuse 熔断（41-step gate / token 预算 hard gate 同族）。
- **删除 v14 `detectFailureDrivenBonus`**（出生/死亡证明见插件头注释）：commit message regex 分类推断「失败驱动」意图无出生证明（无「预算线拦断合法修复链」事故记录）；文本启发式意图分类与 v1.2.15 判死删除的 shell 命令机械提取同类负债（`chore:`/`test:` 常规提交误计为失败驱动、`.ci-failed` 等标记文件无创建者=死代码、零单测）；病根是定价错误——预算线 DENY 拦可逆 commit 只为强迫记账，把会计问题定价成失控问题，v14 是误定价逼出的代偿。
- **`COMMIT_BUDGET_DEFAULT` 6→3 回退**：v14 的提升无实测数据支撑；steer 化后错误默认的代价只是一次提醒，不再是拦断。near-miss 结构化日志（commits/budget/source）为测度点，攒 sprint 数据后校准默认值与 fuse 阈值。退役条件：实测出现「steer 无响应且 fuse 前已造成不可逆破坏」→ 预算线回硬 DENY 并记第二轮出生证明。
- **en 版本锚同步**：`en/scripts/check-consistency.cjs` 期望版本 1.3.0→1.3.1（自检 H2 修复；kix-guards 四份镜像失步 H1 随本条同步一并消除）。
- **单测**：kix-guards 新增 v15 组——超预算放行+结算提醒注入（含 commits/budget/来源断言）、remindOnce 无二次提醒、fuse 硬帽回归、`budgetSteerMessage` 纯函数；常数断言回退 3。
- **kix-guards v15.1（源仓库豁免覆盖变体目录）**：`isSourceRepoPresetPath` 正则 `/preset(?:\/|$)/` → `/preset[-\w]*(?:\/|$)/`——`dsh/preset-null/`、`dsh/preset-classic/`、`en/preset-classic-en/` 源路径编辑不再被裸 `agent.cordis.yml` 兜底分支误 remind（出生证明：本日会话实弹编辑 preset-null yml 触发误报）。安装面检查先于豁免执行，安装副本路径仍拦；新增 5 断言含 Windows 反斜杠变体与安装面反例。
- **browser 常驻裁决（用户，2026-08-20）**：默认/null preset 的 kix-browser 行保持常驻。依据：常驻路径 live E2E 闭环通过（open(200)/snapshot 真实 DOM/type 过滤生效/Ctrl+a+Delete 恢复/screenshot 落盘；CDP 不可达时 launch 兜底正常）+ 浏览器验证工作流高频 + 1KB schema 税接受（EXP3 ⑦ 常驻工具不被仪式性滥用）。出生证明从「宿主 effect bug 绕行」改写为本裁决（原证明已随 bug 修复失效）；死亡条款：连续一个月真实使用 <2 次 → 注释回退渐进披露。en-classic 保持注释态渐进披露（与 zh-classic 冻结锚一致）。
- **persona 悬空声明裁剪（F2，默认 preset）**：v1.3.0 重排后 persona 教了四个未挂载机制（kix_discipline_spec 工具 / 门禁已挂载 kix-discipline·orchestration / /kixpower-* 命令 / kix-budget hard gate），本会话工具面逐一证伪。修正：需求三检契约改为「工作区 kix-discipline/spec.md 目录即约定」（不依赖未挂载插件）；门禁清单只列实际挂载的 kix-guards（含 v15 语义）；预算句改诚实表述「本部署未启用，自觉提前交接」；/kixpower-* 指派句删除；头部插件清单按实际挂载/关闭状态重写。
- **发布卫生（F3）**：删除 `dsh/preset-classic/plugins/kix-guards.js.backup`（54.7kB，原会进 npm tarball）与 `en/package.json.backup`；`git rm` 四个跟踪杂物（placeholder/temp_zstd/test_fix/tmp_test_temp.txt）；.gitignore 增 `*.backup`、`tmp_*.txt` 等防复发段。
- **安装器多变体（用户反馈「发布的包没有经典模式」）**：`PRESET_VARIANTS` 循环安装全部变体（旧 `presetId`/`presetDir` 向后兼容）；en 包 `kixparadigm` 段升级为 variants 且 id 对齐 `kixparadigm-classic-en`（v1.3.0 重命名漏改：配置仍写 `kixparadigm-en`）；`KNOWN_PRESET_IDS` 补 `kixparadigm-classic-en` 与 `kixparadigm-null`——缺前者时 zh 卸载会把仅剩 en 在装的场景误判无 owner 而删共享 vision-bridge。随 **v1.3.4** 首次进入 npm（本条代码在 1.3.1 提交，1.3.1–1.3.3 未单独 publish）。


## v1.3.0（2026-08-20）实验驱动发版：契约优先 + 激励面机制三件套 + 成本分层模型

四轮受控实验（EXP1 真实 SWE 三臂 / EXP2 歧义任务定价市场 / EXP3 无歧义任务结构工具 / EXP1-R+R2 同模型归因双臂，共 100+ runs、预注册判据、跨厂商盲审计、机械复核全绿）的结论直接转化为机制。

### 核心结论（全部物理结算，证据锚定实验工件）

1. **契约清晰度 >> 机制 >> 劝说文本**：歧义契约下 16/16 全员同错（EXP2）；无歧义契约下基线激励面 24/24 全过隐藏陷阱（EXP3）；反证定价写进 persona 三轮零行为效果（EXP2/EXP3，市场价格 persona 退役）。
2. **环境掩盖型盲点可被机制修复（同模型双臂归因闭合）**：v2 激励面精确复现 EXP1 的 `import flox` 模块级残留（stub 计数=1），三件套 preset 同模型同任务下 flox=0 且显式处理 flox→dask 传递链（EXP1-R2 臂 A vs 臂 B）。
3. **成本分层模型**：激励面小认知层（常驻 persona 小 ~70%）相对经典锚点式 ≈½ 成本（EXP1 实测 22.2 vs 42.6 min，同质量 97 vs 98）；隐含契约任务机制深验证 ≈2.3× 墙钟——**选择器是任务属性不是信仰**。
4. **模型只用有用的工具**（no-op note 安慰剂 48 run 零调用）；probe 采纳时先探测后修复（步骤 11–15 扫契约边缘 vs 首修复在 16）、零成本溢价。

### 新增机制（kixparadigm 主 preset）

- **S3 contract 字段**（kix-signal spec-draft 模板）：行为契约显式化——必须不变/必须改变/必须成立/契约歧义与解读假设（有歧义先问，无法问则显式声明解读）。直击第一杠杆：EXP2 的共同失败模式全部始于契约两可解读。中英双侧同步。

### 新增 preset：`dsh/presets4/` + `dsh/presets4-null/`（激励面机制三件套，实验血统转正）

- **kix-probe**（EXP3 冻结版+免费测度）：中性裸执行器，fresh 进程跑 Python 片段返回 stdout/stderr/exit_code + `duration_ms`；`measure=true` 附 tracemalloc 峰值（「不测量就看不见」——三轮存活缺陷的共同类）。退出码经 wrapper 精确传播；60s 超时。
- **kix-settle**（结算信号）：工作区 edit/write 计数 + 执行清账观察（probe/run_code/python 命令）。「无执行证据的结论按零结算」。**注意**：注入通道因宿主缺陷暂缓（见下），当前形态只观察计数。
- **kix-mem**（无助时刻经验救援库，用户实证发现）：`experience{list,get}` 拉取式工具 + `memories/incentive-lessons.md` 危机索引格式（头部求助索引 + 文末追加）。零常驻上下文成本。
- **kix-budget L3 验证补贴**：probe/run_code 重置 streak——马拉松交接建议永不惩罚探测行为。
- **kixincentive4-null**：消融变体（同插件面、persona 只剩身份行+硬约束），用于回答「效用文本本身有无贡献」。
- 原则：无强制采纳、无菜单注入、persona 不推销工具；每插件头部带出生证明（哪轮实验哪组数据）与退役条件。

### 修复与宿主 bug 记录（待报 dsh 上游）

- **kix-settle 链返回值缺陷（已修）**：post-execute handler 返回 undefined（不透传 `next()`/result）在 deepseek-v4-flash 适配器下破坏 tool-result 拼装（`reading 'kind'`，11 次判别实验锁定）；luna 适配器宽容故 EXP3 未暴露。修复=完整逻辑+链透传+防御包裹，30/30 单测。
- **宿主 preset 插件快照缓存（绕行）**：按 preset 名缓存，磁盘修复不生效——改插件必须换 preset 名或重启宿主。实验期以 `kixincentive4f`（同字节新名）绕行。**操作纪律入 README。**
- 派生 preset 依赖修复：kixincentive4-null 补齐缺失插件文件（composition 引用与 plugins/ 目录不一致会导致 mount 失败）。

### 文档与同步

- `dsh/presets4/memories/incentive-lessons.md`：九条实验锚定教训（新增第⑨条：机制归因闭合 + 代价模型 + 归因方法本身）。
- 三侧同步（仓库 / WSL2 / Windows zh+en）；实验冻结资产不动（kixincentive v2 sha 49f820… 为 EXP1-R2 归因锚点）。
- **不做的**：k4 不设默认（归因虽闭合但 n=1，与 kixparadigm 并行提供）；定价 persona 全系退役不迁移。

### 模式身份重排（发版后即时修正，随 v1.3.0 一并发布）

- **命名与默认**：激励面三件套 preset 升级为默认模式并继承名字 `kixparadigm`（`dsh/preset/`）；原锚点式经典版改名 `kixparadigm-classic`（en 侧 `kixparadigm-classic-en`）；消融变体 `kixparadigm-null`。
- **成本归属勘误**：初版 CHANGELOG 中「契约清晰用 kixparadigm（½成本）」主语错误——½ 成本属于激励面小认知层（EXP1：incentive 22.2 min vs 经典 42.6 min，persona 1,323 vs 4,514 字符 ≈ 小 70%），经典版是该对比中的高价组。已全部修正。
- **重排依据**：同模型双臂归因（EXP1-R2）显示激励面三件套是唯一修复环境掩盖型盲点的版本；经典版的不可替代面收窄为多通道验证文化与团队编排纪律。
- **遗留**：压缩后 classic 与新默认版的成本差未单独重测；`kixincentive`（v2 冻结）与 `kixincentive4f`（宿主缓存过渡别名）保留在 WSL2 侧，重启宿主后 4f 可删。

## v1.2.23（2026-08-18）kix-browser 原生浏览器自动化（按需激活）+ E2E 方法论沉淀

- **kix-browser 插件**：原生 `browser{action}` 单工具 17 动作（open/snapshot/text/click/type/press/select/hover/back/forward/reload/wait/screenshot/upload/tabs/dialog/close）——playwright-core 直驱替代 MCP 五跳链路（本宿主 MCP 解析层损坏实证：navigate/click ToolNotFound）。CDP attach 优先（`KIX_BROWSER_CDP` 接管真实浏览器，登录态保留）+ launch headless 兜底；会话跨调用持久（插件态句柄 + 串行队列）；URL 门禁（仅 http/https/about:blank）；弹窗默认驳回 + `dialog{auto}` 策略 + lastDialog 回报；playwright-core 懒 require（缺装不阻塞装载，错误带跨平台安装指引）。
- **渐进披露合规**：yml 挂载行默认注释（零常驻 schema 税）——kix-focus `ACTIVATABLE_TOOLS.browser`（新增 `pkgPath` 本地解析路径）+ browser-native 目录组，`kix_capability_call` 首用自动挂载、下一轮直呼、`kix_tool_deactivate` 卸载。源码定谳：**restrict 裁不掉本层自有注册**（dsh-tools：restriction 只过滤继承面）——preset 层插件渐进披露必须走 ACTIVATABLE 路径。
- **故意排除**（范式红线/低频）：页内任意 JS evaluate（blast-radius 红线，需要时 pwsh 直驱脚本=代码级可审查）；网络拦截/cookie/PDF/拖拽（脚本路径）。
- **质量链**：kix-browser 单测 12/12（zh/en）；E2E 真浏览器 11 步全绿（含 click 真实跳转→导航闭环→file:// 拒绝）；kix-focus 111/111（含 pkgPath 激活路径集成断言）；枚举防线先拦住一次描述漂移后同步；全插件套件 0 fail；CONSISTENCY OK；zh/en 字节镜像。
- **E2E 方法论（memories 沉淀）**：编排对照 ⑥/§5.4/① 三条量化证据——**微小子任务扇出/包链反而更慢更贵**（载体固定开销需子任务时长摊薄；稳赢项=主线程步数与 cache）；**部署卫生铁律**：E2E 对照结论仅在 preset 同步部署（diff=0）后有效（旧部署伪影 4×墙钟差实证）；wsl.exe 驱动纪律：`$(...)` 赋值与嵌套引号必坑，探针一律脚本文件经 `/mnt/c` 执行。
- **坑实录入档**：`$$eval` 字符串函数体在该版 playwright-core 返回 undefined（必须真实函数引用）；重构 open 分支误置会话门禁后被自己拦死（单测盲区=只测校验路径，E2E 补成功路径断言）。
- **仓库卫生**：`.kix-tmp/`（本地 E2E 脚本，含机器绝对路径）入 .gitignore；README 三份（zh/en/preset）补 kix-browser 行。

## v1.2.22（2026-08-18）编排纪律自迭代 + workspace/distribution 收敛

- **宽冻结回收为 exact claim**：后台观察者在飞时只冻结 `(claim, evidence cursor/measurement)`；同文件的正交 claim 与主线程综合可继续。发布依赖的最后验证改 foreground，final 前关键观察者必须结算。
- **交接与回流语义修正**：41-step gate 仅由 foreground `subagent_lite` 或 `create_goal` 完成交接，background spawn 不解锁；小结果 final-only，只有大结果落 artifact 并回路径/结论/状态。`run_code`/native 取舍压成 task-shape 一行常驻锚，删除重复候选规则。
- **门禁降噪**：正常动态窗口 + usage/tokenMeter 路径只由 token 预算 hard gate，step 41 降为计量缺失 fallback；handoff 成败改读完整 JSON envelope，报告正文引用 {"ok":false} 不再误锁。
- **工具能力恢复**：run_code 受限能力检查改为 executable-surface 扫描；字符串/注释/非 tagged template raw 可承载补丁文本，regex/division/tagged-template 歧义保留原文 fail-closed，真实 Node/network/fs/codegen 能力继续拒绝。depth-1 child 仅恢复 lite，maxDepth=2 + 静态/动态 toolFilter + proxy-target guard 拒绝 depth≥2/regular/cross/goal/workflow。
- **Escalation 调用纪律**：宿主成对校验保持不变；首次调用省略 sandbox_permissions/justification，仅真实 denial 后成对重试，approval disabled 时永不设置。
- **workspace 与 discipline 正确性**：discipline/orchestration 统一复用 session-cwd-first resolver；discipline 按 source/test/documentation/artifact 分类，只对 source 做 spec/green gate；`loadSpec()` 仅在 in-flight 期间共享 Promise，完成后释放并保持 save-after-load cache 一致。
- **验证链修复**：`kix-discipline.test.js` 异步断言由 Promise 假绿改为真实 await，并修正 pre/post/turn agent identity；补 cwd precedence、mutation classifier、foreground handoff 与 mirror-tree 回归。
- **分发单源**：`dsh/preset/plugins` 成为 commands/guards 唯一实现；Copilot installers 按 `SKILL.md` 动态发现全部 skills、只导入精选 memories；在 plugin 目录执行零参数 Node `--test`（Node 20+）动态发现插件测试；consistency 守 vision bridge 整树与 install-lib 实现镜像，删除 README/memory 易变计数契约。
- **反方门禁审查**：修复 `git --work-tree <path> commit` / `--exec-path` 等长 option 吞掉子命令的绕过，以及任意短 flag 错吞下一 token；改为 shell segment + leading command + Git option arity 解析。`verify-guards.js` 改为带 expected 的语义矩阵，可明确报告已安装 preset 与 canonical source 漂移。

## v1.2.21（2026-08-18）预算完全动态化 + 分档上调 + persona 压缩

- **budgetRatioTiers 完全动态化**：resolveBudgetTokens 改为按运行时窗口分档取比例（≤128K→0.85、≤400K→0.65、≤1M→0.40、>1M→0.35），废止 150K 默认帽——absoluteCapTokens 150K 仅作无窗口回退与用户可选硬顶；窗口不可得时不再强动作。相对 1.2.20（npm）的三档 0.35/0.30/0.25+150K 硬帽，小窗口模型交接点 45.9K→111.4K（128K 窗口）、400K 窗口 120K→260K。
- **预算分档上调**：≤128K 档 0.35→0.85、≤400K 档 0.30→0.65（用户裁决）——小窗口 handoff 固定开销占比高，尽量用满窗口、减少过早交接；斜率语义「比例随窗口递减」。
- **persona 压缩**（-884 chars zh / -1288 en，双份同步）：删除与 gate 注入/宿主工具 schema/技能目录重复的机制复述 7 行/份（预算细节/effort 分类器/工具面清单/子代理面/资源行/pwsh 括号/三检字段枚举），保留全部行为锚点——还清「机制细节由插件强制，常驻层只放思考锚点」原则债。
- **编排纪律新记忆**：memories 4→5（orchestration-lessons：顺序依赖链单元化/无依赖才并行/gate 触发仅整链交接或 create_goal）。
- **kix-focus**：subagent_lite 档位守卫（maxTokens ≤8192 反锁拦截）。
- **脱敏**：local-e2e 四脚本用户名硬编码改为脚本位置推导（$(dirname "$0")）。
- **一致性**：kix-consistency 门禁同步 5 记忆断言；zh/en 镜像 hash 一致；双包 73/73 测试绿。

## v1.2.20（2026-08-18）定版段

- **版本更新**：提升至 1.2.20，双包（zh/en）版本对齐，check-consistency 同步
- **预算分档**：resolveBudgetTokens 实现分档（0.35/0.30/0.25）上下文比例逻辑
- **镜像一致**：kix-guards、kix-guards.test、kix-budget、kix-budget.test 中英双包镜像 hash 一致

## v1.2.21 前置（2026-08-18）WSL2 rc.7 升级实测

- **升级**：WSL2 dsh `0.1.0-rc.6 → 0.1.0-rc.7`，preset 同步 + web 重启 + `DEPLOY-CHECK-ACCEPT`（28 PASS）一次通过。
- **真实任务三连（33236 API：session.create/session.prompt，preset 自动加载）**：8×3K ENDMARK 全对、3×10K BIGMARK 全对、强制全文 cat 触发㉓急剪（prune=1 + 配对 replacement=1，ctx 19.7K）；全程零持久化错误，streak 提醒注入且模型正确响应。
- **rc.7 适配裁决：零适配**——`toolResultPruner` 服务名未变；默认 `thresholdChars` 2048→8192 由插件的 config 动态感知设计自动消化（3K 不剪/10K 剪两侧行为均正确）；tool/result 形状兼容；RPC 面不变。
- **验收器**：B/C/D/E/F PASS；A/FOCUS 为谓词范围错配（小会话按设计触不到 41 步/150K/goal 生命周期）。
- **41 步 gate 实弹（session-1d549821，rc.7 首测）**：45 小文件逐步 cat + 3 大文件任务跨 41 步——**DENY 精确命中 turn=1 step=41**（realDenies=1，verifier A PASS），模型按 gate 指示经 subagent_lite 交接后继续，48/48 标记全收、零持久化错误；B FAIL 为模型自发优化（gate 后大文件改 tail 读，180 字符低于阈值，不剪正确）——㉓ 实弹证据由前轮账本（prune=1+配对 replacement）覆盖，两账本互补全谓词。
- **浏览器直连 E2E**：零依赖 CDP（Node24 WebSocket + DevTools Protocol + Edge headless，本会话 Playwright MCP 桥故障的绕行）；真实用户链路全通：点「新建会话」→ 键入任务 → 点「发送消息」→ session-92df18f1 执行（b1/b2/b3.txt BROWSEMARK 全对、cat 回读、零错误）。报告 `tmp-analyze/rc7-e2e-report.md`。

## v1.2.21 前置（2026-08-18）交付前整体自检（kix-budget v6 变更集）

- **e2e 实弹（最强证据）**：自检会话本身作为被测对象——kix-budget 在生产环境两次实弹触发（连续 8 步只读 streak steer → 第 41 步 deny 普通工具 → subagent_lite 交接 → gate 解除 → 再触发再交接，完整双循环）；活账本（110 步 / 6 回合）replay `REPLAY-ACCEPT`、verifier 六谓词全 PASS `LIVE-E2E-ACCEPT`（2 真实 deny、37 prune 全配对 replacement、0 持久化错误）。
- **verifier v2 根因修复**（`local-e2e/verify-budget-e2e.cjs`）：①纯 node 多帧 zstd 解压（DSH 每事件一帧级联流，单帧解压只出 203 字节假象——曾误导子代理产出「空账本」结论；免外部 CLI，Windows 无 zstd 可跑）②谓词 A 增加真实 deny 等价通道（`isError:true` + gate 文本；机制契约：回合内完成交接则 turn-stopping steer 按设计不触发）③谓词 C 只计 `isError:true` 结果——修复源码文件读取回显被误计为插件错误的结构性误报（8→0）。
- **测试证据链补齐**（观察者 4 GAP 全关）：git tag/remote/update-ref 写操作反例 + `--list`/`-v` 保守否决文档化断言；`{ landed }` 返回形态用例；缺 `config.thresholdChars` 回退默认 2K 用例；75K prune 线标签纠偏（pruneRatio 0.5×150K）。
- **缺陷修复**：en 包 `npm test` 链漏挂 `kix-budget.test.js`（本轮加测试时只改了 zh 链）——补挂后双包 67/67 全绿且结果完全一致。
- **自检结论（三通道）**：哲学冲突 2 项 FINDING 均被裁决反证（`agent.cordis.yml:91` persona 明文契约 + `hardHandoff:false` 逃生口 + 双循环解除实测 + 触发区 41 步/150K 远超正常回合）；能力不降（gate 只路由不改可用面，白名单为文档化交接契约）；token 效率主张 A/D/effort 证据充分、B/C 补齐至充分。zh/en 全套件 + CONSISTENCY OK；Windows 安装副本与源逐字节一致。
- **过程缺陷如实记录**：子代理两次误报（「空账本」= 单帧解压陷阱；「测试文件损坏」= 其自身编辑事故，主线程从安装副本恢复重建）——印证「子代理产出需物证裁决」纪律；lite 权限门禁拒跑全套件为按设计行为。

## v1.2.21 前置（2026-08-18）kix-budget v6 主会话闭环

- **㉑/㉕ 运行时交接 gate**：`agent/pre-step.step` 与运行时模型窗口驱动主会话状态；第 41 步或动态预算超线后，`tools/pre-execute` 拒绝普通工具，只放行 `subagent_lite`/`create_goal`；只在目标工具真实成功（含嵌套结果）后解除 gate。
- **㉓ 结果剪裁**：单结果按宿主 `toolResultPruner.config.thresholdChars`（默认 2K）在下一步边界剪裁，兼容宿主 { pruned, charsRemoved } 返回形态；保留 compaction/prune 与 tool/result replacement 账本证据。
- **㉒ 分类修正**：git `config/branch/tag/remote/update-ref` 等写操作不再被只读 allowlist 误判；模型窗口解析失败或返回空窗口均不缓存，允许下一步重试；usage 缺失时改由 tokenMeter 感知上下文。
- **验收**：Windows zh/en kix-budget 60 项全绿；WSL2 全局版本锚定 `dsh@0.1.0-rc.6` + `kixparadigm@1.2.19`/`-en@1.2.19`，当前安装副本默认配置实测 53 步 gate、40 次 paired replacement/prune，账本通过 `LIVE-E2E-ACCEPT`；F3/F4 延迟卸载账本通过 `FOCUS-E2E-ACCEPT`。
- **WSL 复验（调度纪律 trial #2）**：预检抓到 WSL 侧 `kixparadigm-en` preset 副本滞后（kix-budget.js 停在旧版：源更新后只重装了 zh 未重装 en），且 `check-deploy.sh` parity 段只比对 zh 副本、漏 en——已修为两 preset 各对自身源 cmp（parity PASS 行 2→4），重装 en 后两 preset 全 20 插件文件 wholesale hash MATCH。全套重跑五绿：DEPLOY-CHECK-ACCEPT / LIVE-E2E-ACCEPT / FOCUS-E2E-ACCEPT / GATE-CLEAR-E2E-ACCEPT / CHILD-E2E-ACCEPT。33236 API 新鲜端到端复现：发现 glm-4.7 把 child 报告放进 reasoning 块的行为方差（报告未送达 parent，E 谓词正确拒绝——不弱化），夹具第 4 步加硬为 run_code console.log 确定性打印 + 正文重述后一次通过（`--root-kix-child-trial2--/422007af-*` 五项全 PASS）。
- **F5 child E2E 闭环（verify-child-e2e v2）**：实测确认 lite child（`subagent_lite` 派发，5-6 工具只读面 + run_code）的工具面裁剪在 **SDK tools 表层面强制**——child 的 run_code 内 `tools.subagent`/`tools.kix_capability_call` 访问即 `TypeError`（"is not a function"），不存在「发出 tool/call(name∈denied) → 门禁拒绝」的记账通道（v1 谓词假设了该通道，结构性不可达成）。v2 C 谓词对齐机制现实：要求两条越权路径（subagent 直呼 + kix_capability_call 代理）的主动探测（run_code arguments 引用）与对应 `tools.X is not a function` 证据同时在场，强度不低于 v1。33236 服务 API（`session.create`/`session.prompt`）驱动真实 lite child 账本，五项全 PASS：`CHILD-E2E-ACCEPT`（ledger `--root-kix-child-lite-e2e--/a3df3195-*`）。附带发现：headless profile 不加载 agent preset（无 kix 面）；完整 `subagent` 派发的 child 是 25 工具 Claude-Code 风格面（含编排工具、无 run_code）——A 谓词的 denied 集只适用于 lite 档。

## v1.2.19（2026-08-18）v5.11/v6 运行时闭环

- **㉙ 复杂度感知 effort**：子代理首个 pre-step 使用零 token 分类器区分琐碎、常规和深任务，结合模型能力门控选择 effort；显式 effort、档位、maxTokens 仍保持权威，lite 不静默升档。
- **㉑-㉕ kix-budget**：运行时窗口、`tokenMeter`、step 计数和 session event 驱动 gate、handoff、急剪与结果 replacement；主/child 边界按运行时深度和 session header 感知。
- **㉖ run_code 文案勘误**：run_code 是保留传输名，继续存在于 child 工具面；deny 编排工具的镜像段才从子代理可见面移除。
- **E2E 验证器**：预算、focus 延迟卸载和 child deny 均只接受结构化 ledger 证据；无真实 child deny tool-call 的夹具保持拒绝。
## v1.2.15（2026-08-17）kix-consistency 泛化：自感知边界 + N 份身份组

- **该相同的数份必须相同（N ≥ 2）**：`checkIdenticalSet` 一次比 N 份（缺一份 / 任一份与锚点字节不同都失败）；身份组不再写死 zh/en 一对——按自感知 preset 根展开，加语言 / 加 preset 自然进组
- **边界即 preset 根**：preset 根 = 同时含 `agent.cordis.yml` + `preset.yml` 的目录（DSH 布局双标记压假阳性），深度 ≤2 扫描（跳过 `.*` / node_modules）。任意仓库发现 ≥2 个 preset 根才引导；单 preset / 普通项目零开销放行——触发不再按 kixparadigm 指纹硬编码，自定义布局（如 `pkgs/zh` + `pkgs/en`）同样被发现。**非 preset 根路径天然出组（CI 与写时都不比）——边界是自感知推论，不设任何逐路径豁免规则**
- **契约层自声明**：persona 预算 / memories 计数 / README 表述 / 版本对 / vision-bridge 对只对自带 `scripts/check-dsh-consistency.cjs` 的仓库开（仓库自己携带契约入口 = 自声明适用 kix 全量契约），外仓不硬套本仓常量——防过拟合；`presetRoots` 配置可显式声明身份组根覆盖扫描
- **kix-guards v13 控制平面 = 安装面（少即是多）**：v3 的裸 `agent.cordis.yml` 兜底分支删除——它误伤源仓库（v11 硬编码豁免、v13 谓词注入两轮补丁皆是给它打的），而「源 vs 安装副本」本是「该相同的数份」的领域：源/外仓 preset 写归 kix-consistency（身份组 + parity hint + 契约层）管，guards 只管安装面（`~/.dsh` / `.agent-presets`）。无豁免、无谓词、无逐路径规则——上一版（PR 内）的谓词注入机制整体移除。诚实边界：cwd 在安装目录内的相对路径写不提醒（那本就是 v12 已放行的显式自迭代）。单测 kix-guards **239 → 243**
- **parity hint（未描述形态靠提醒感知）**：根内非 plugins 路径（skills/agents/instructions/prompts/memories（无契约时）/persona（无契约时）等）写时发一次启发提醒——不断言失败，只把「其它根对应份是否需要同步/翻译」交给模型判断（翻译关系机械校验必误报，zh/en 结构本就不镜像）；remindOnce 每会话一次限噪；block/ask 强度不作用于 hint（无失败可拦）
- **shell 写入不做机械提取（评审否决）**：曾实装 pwsh/bash 命令路径提取通道（pre 登记 / post 复验），WSL2 实弹暴露连字符字符类 bug 后按「规则是负债」复审——命令文本启发式提取覆盖差（间接写不触发）、误提取风险真实、细节 bug 靠实弹才暴露，**整体删除**。shell 通道的同步感知交给软启发（write/edit 的 parity hint 已立起「其它根对应份」维度，模型在 shell 任务同样带着意识）+ CI 全量兜底。该机制从加到删的完整闭环是范式自我应用的记录
- **首派发兜底（WSL2 实弹实锤修复）**：live 会话**首次**工具派发可能解析不出会话 cwd（agent 无 session）——首写提醒永久丢失、第二写才靠状态自愈触发（复现探针 variant B/C 实证）。修复：工作区根不可解析时，从写入目标绝对路径反推「含 ≥2 preset 根」的最近祖先（同一 `discoverPresetRoots` 判定，不猜 cwd），找到即固化进会话状态。同时漂移消息去重（曾三连 missing）、pre-write 对不存在目标跳过语法检查（missing 噪音）
- **post-execute 注入合并（WSL2 实弹实锤修复，系统性）**：4 个插件 8 个注入点裸返回 accept-decision **短路瀑布**——先挂载的注入器饿死后挂载的监听器（实证：kix-discipline 首编辑注入后，kix-consistency 的 post 永远收不到同一调用，首写 hint 丢失；第二写 discipline 无待注入才放行）。修复：`consistency-lib.appendContexts`——注入点先 `await next()` 拿下游 decision 再合并自己的 contexts；非 accept 下游（block 等更强决定）原样放行。kix-guards / kix-discipline / kix-orchestration / kix-consistency 全部注入点统一走合并。单测 kix-consistency **107 → 118**（堆叠监听器首写双投递回归 + appendContexts 纯函数）
- 单测：kix-consistency **54 → 111**（外仓自定义布局 / 边界外路径 / 单根零开销 / 契约分层 / N 份漂移与缺失 / parity hint 与 remindOnce / edit 工具 / shell 零开销边界（无机械提取）/ block+ask 强度免疫 / N=3 根点名 / 双 agent 独立 / 深路径与扩展名形态 / 类别隔离 / 堆叠监听器双投递 / 首派发兜底）；kix-guards **239 → 243**；WSL2 安装副本外仓夹具实测 + 5 轮真会话实弹（3 个 mock 全漏 bug 修复后全过 + 会话恢复验证）

## v1.2.14（2026-08-17）插件化续：P5 两项机制化

- **kix-consistency 新插件**：一致性守护写时拦截——`check-dsh-consistency.cjs` 拆核为 `consistency-lib.cjs` 纯函数核心（CI 脚本与插件共用单一事实源，防「CI 一套、运行时一套」双源漂移）；写 `dsh/preset/`、`en/preset/`、README*、package.json*、vision-bridge 相关文件时按路径跑相关子检查（persona 预算 / 插件对同步 / memories 计数 / README 表述 / 版本对 / 单文件语法），失败 remind（默认）/ ask / block 可配；仅源仓库指纹工作区触发，其余零开销放行；remindOnce 每会话每类别一次
- **kix-orchestration v11**：plan.md 契约写前校验——写 `docs/sprint-N/plan.md` 时校验预算链字段（`task_sizing.derived_commit_budget` / `blast_radius.max_commits`，缺则预算静默落冷启动 3——sprint-9 事故形态）+ 任务清单存在性；只对 write 全量写入校验（edit 拿不到完整新内容，0 误报纪律不猜）；默认 remind
- 单测：kix-consistency **36** / kix-orchestration **77 → 89** 组全绿；zh/en 双包 `npm test` 全绿
- **PR#10 审查修复（三通道交叉验证）**：①kix-consistency 插件源码路由补 `.cjs`（`consistency-lib.cjs` 共享库此前不受写时守护，与 CI 动态清单口径不一致）；②挂起提醒 `pendingRemind` 单槽改 `Map<callId>`——并发多类别写入互不覆盖（投递成功才消耗的契约在并发下成立）；③kix-orchestration v11 plan 门禁补 `st.enabled` 门控（`/kix-orchestration off` 后 block/ask 不再拦）；④plan 路径正则补左边界（`mydocs/sprint-1/plan.md` 误命中）+ 任务清单接受 `*`/`+` bullet；⑤en 侧 DSH-ADAPTATION 补 P5 kix-consistency 缺失段落（PR body 声称 zh/en 同步，en 实缺）+ 断言计数修正（en 侧 69 基数漂移）；⑥补观察者点名测试缺口：Windows 反斜杠路径触发、plan 提醒不烧 sleep 槽（PR 明示 claim 此前无测试）。单测 kix-consistency **36 → 44** / kix-orchestration **89 → 96**，行为修复断言在旧代码上实证失败（区分度验证）
- **PR#10 合并前阻塞修复**：`makeUserMessage` 补非空 `id`（与 kix-discipline / kix-orchestration / kix-focus 同契约）——无 id 的 `additionalContexts` 会写入 `user/message`，DSH session restore 报 `lacks an identified message`，任意一致性提醒都可能使会话重启后无法恢复；`toRepoRel` 把绝对路径 / `./` 相对路径 / Windows 盘符路径归一成仓库相对路径后再分类，堵住「路径写法绕过守护」。单测 kix-consistency **44 → 52**
- **PR#10 WSL2 E2E 实锤**：`kix-consistency` 误把 `sandboxPolicy.workspaceRoot`（部署回退 = `process.cwd()`）当会话工作区——dsh 从 `/root` 启动时指纹检查永远失败，整插件在任意非启动目录工作区静默失效（plan 门禁不受影响，因它只看 file_path）。改为会话 `header.cwd` → `sandboxPolicy.resolve({session})` → 回退根。单测 kix-consistency **52 → 54**
- **kix-guards v11 源仓库豁免**：`targetsControlPlane` 见任意 `agent.cordis.yml` 就 deny，把源仓库事实源（`dsh/preset/`、`en/preset/`）当成安装副本误伤——维护者无法在本仓改挂载注释/计数。安装面（`~/.dsh` / `.agent-presets`）仍优先命中，`dsh/preset/../../.dsh/...` 不能绕过
- **kix-guards v12 控制平面软门禁**：安装副本写从硬 deny 降为 remind（放行 + 注入一次带 id 的提醒）。kix 自迭代 / 用户已授权改 `~/.dsh` 时不再挡正事；源仓库事实源继续豁免不提醒。force push / main / 破坏性 SQL 仍硬 deny

## v1.2.13（2026-08-17）部署复验整改

- **交接 gate 机械注入**：`kix-focus` 编曲成员（qa/dev/reviewer）capability_call 分派自动携带 `current_sprint: N`（工作区 marker `docs/.kixpower-current-sprint` 驱动，`sprintInjected` 返回）+ `kix-orchestration` v10.1 Tri-Block `[CONTEXT]` `Sprint N` 容错解析（双保险，直呼路径也兜底）
- **lite 档 Linux 可用**：`ACTIVATABLE_TOOLS` 快照 toolFilter 平台条件化（v1.2.12 只修了 agent.cordis.yml 行，capability_call 自动激活路径仍报 unknown global tool "pwsh"，部署 E2E 实锤）
- **kix-guards v10.1**：commit-on-main 整链修复——`DANGEROUS_GIT` 补 `commit`。此前纯 `git commit` 不触发 isGitWrite、分支/预算检查永不执行，main 直接 commit 静默放行（部署 E2E 实锤）
- 单测：kix-focus **102** / kix-orchestration **77** / kix-guards **219** 组全绿；WSL2 部署 E2E 三复验全过（lite / commit 拦截 / persona 规则 + 机械注入实证）

## v1.2.12（2026-08-17）iterate-verify-release（PR #6）

- subagent-lite toolFilter.allow 平台条件化（win32→pwsh、其余→bash）——原硬编码 pwsh 使 Linux 部署 tools.restrict() 报 unknown global tool、lite 档不可用（WSL2 E2E 实证）
- kix-guards v10：repoRootFromText 补 `cd <repo> && git commit`（无 -C）命令位提取——会话 cwd ≠ 仓库根时 commit 检查此前静默跳过，单元回归 142→213 组
- persona：Sprint 子代理分派契约行补 `current_sprint: N`，使 kix-orchestration 交接门禁真正触发
- jobs 常驻化 + 细分档位/goal 首次使用自动激活（capability_call 代理即挂载，kix_tool_activate 保留为显式预激活）
- kix-focus symlink 部署跨平台解析修复：候选根链 argv[1]→realpath→插件文件，WSL2 E2E 两轮实测闭环

## v1.2.11 软约束整改（DSH 版）

- 发布/评论/合并/破坏默认不做；用户明确指示（如「评论到PR」）即已决策，直接执行，kix-guards 不再逐次提问。提问只留给真正缺失的决策信息

## v1.2.10 整改（DSH 版）

- 按 KIX 自审修复「0% 误报」反例——QA 完成声明排除负向表述；控制平面门禁只拦写意图（`grep/cat/ls ~/.dsh` 放行）；终端 SQL 改为 DB 客户端命令位 + SQL payload 语句级判定；GitHub MCP 前缀可配置；跨厂商路由跳过未注册偏好候选；中英包卸载不再互相删除共享 vision-bridge；`engines` 对齐 `process.getBuiltinModule` 最低版本
- 常驻 persona 二次还债压至约 1.8K token（CN，原 3.1K）
- 新增 persona 预算/文档计数/双语插件一致性守护与 CI；vision-bridge 补纯逻辑回归并修复完整代码围栏剥离

## 更早

- v1.2.9：编曲模型（activatable 成员档 + Sprint 流程）、kix-discipline 插件化、kix-route modelPreference 配置化
- v1.2.8 及以前：见 git log

