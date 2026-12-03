# dsh-plugin-kixparadigm

把 [kixParadigm](https://github.com/olicesx/kixparadigm) 做成 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 与 [DSH Desktop](https://github.com/anywhere-labs/dsh-desktop) 的插件：一个 bundle，为编码会话新增两个 Agent 模式。

> English: [README.en.md](README.en.md)

## 这是什么

装好后，在新会话的**模式选择器**里多出两个模式：

| 模式 | 一句话 | 适合 |
|------|--------|------|
| **kixParadigm** | 激励面——Agent 按「已验证收益」自选工作方式，关键结论交独立子代理复核，技能/经验按需取用 | 大多数编码任务 |
| **kixParadigm 经典** | 常驻完整思考锚点 + kixpower 多角色编排说明 + `/kixpower` 系列命令 | 复杂协作 / 研究范式 |

两个模式都带：评审 / 测试 / 开发 / 机械四类子代理成员、跨厂商复核路由、危险 `git` 与 SQL 拦截、需求与验证纪律、停滞检测、`/kixpower-*` 流程命令、`probe`（受沙箱约束的 Python 探针）与 `experience`（危机教训库）。

门禁与提醒**只作用于这两个模式的会话**；停用插件即全部移除。

## 安装

**DSH Desktop（推荐，一键）**：插件页 →「添加插件」，粘贴 GitHub 子目录地址：

```
https://github.com/tuoro/kixparadigm/tree/main/dsh-plugin
```

点「安装」→「立即启用」，在新会话的模式选择器里就能选 kixParadigm / kixParadigm 经典，无需重启。（`dist/` 随仓库提交，装时零构建；本地目录路径或已发布的 npm 包名也可以。）

**命令行 DSH**：

```bash
dsh plugin --profile web add https://github.com/tuoro/kixparadigm/tree/main/dsh-plugin
```

重启 `dsh web` 后在模式列表选择。

> GitHub 安装会固定到当时的 commit，且 Desktop 的「更新」不覆盖 GitHub/本地来源——要更新就重新「添加插件」装一次。想要可被「更新」按钮升级的体验，把本包发布到 npm 后用包名 `dsh-plugin-kixparadigm` 安装即可。

## 可选配置（缺了只影响对应档位，不影响其余）

- **跨厂商复核**（`subagent_cross`）需要至少第二家模型厂商；单厂商部署时该档位派发会明确报错并建议改用同厂商复核。
- **识图子代理**（`subagent_vision`）需要一个声明接受图片输入的模型。
- **浏览器自动化**（`kix-browser`）在默认档常驻，但首次使用需自备 `playwright-core`（懒加载，没装时工具可见、调用才报错并给出安装指引）。
- **外部事件桥**（`kix-webhook`）随默认档分发但默认关闭：要用得在该行 `config` 填 `enabled: true` + workspace/凭据，并由宿主提供 `webhookRuntime`（实验件）。
- **主会话预算硬门禁**（`kix-budget`）随包但默认 `disabled`（与上游一致）；本包已把它适配到新宿主的异步派发（启用后「一次成功委派即完成交接」），在 `compaction` 组里取消 `disabled` 即生效。
- **无缝识图桥**是**独立插件** `dsh-vision-bridge`（源仓 `dsh/vision-bridge/`），单独 `dsh plugin add` 安装（任何 profile 都可），需智谱视觉凭据。
- **本机免 token**（`kix-webauth`）是部署面的 `--patch` 覆盖层（鉴权旁路），**不随任何公开插件分发**，按源仓 `dsh/preset/patches/` 的说明在本机手动应用。
- **会话历史补丁 / 压缩绝对上限**：原来靠给宿主 `node_modules` 打补丁，DSH Desktop 宿主封在只读 `app.asar` 里**物理上做不到**。历史补丁只影响读取 0.1.x 旧日志（Desktop 新装无此需求）；压缩退回宿主原生按窗口比例（大窗口模型触发点比原来标定的 200K 晚）。详见 [docs/porting.md](docs/porting.md)。

## 与上游的关系

`dsh/preset`、`dsh/preset-classic` 是唯一事实源；本目录的 `scripts/build.mjs` 从中生成 `dist/`，只做「DSH 0.2.2+ 契约」要求的变换，每条变换都带断言，上游文本一变即构建失败。宿主在 0.2.1–0.2.3 间移除了子代理行的 `persona`/`toolFilter`、前后台派发、`agent/request` 改路由、哨兵模型名、`native`+PTC 并存等机制；这些差异在 `host/` 下的适配层消化，kix 插件逻辑不感知宿主版本。详见 [docs/porting.md](docs/porting.md)。

## 开发

`dsh-plugin/` 是纯预构建发布包（无 `scripts`/`devDependencies`，这样 GitHub 一键装不被 pnpm 的构建闸拦下）；构建与测试工具在仓库同级目录 `dsh-plugin-dev/`：

```bash
cd ../dsh-plugin-dev && npm install                 # 装构建工具（js-yaml）
npm run build                         # 从源重建 ../dist（改了源后要提交 dist）
npm run verify:dist                   # 校验已提交的 dist 与源一致（防漂移）
npm test                              # build + 单元/产物断言
node test/e2e/run.mjs <含 node_modules/@deepseek-ai/dsh 的目录>   # 真实宿主端到端
node test/e2e/desktop.mjs <已构建的 dsh-desktop-next 目录>        # DSH Desktop Host 进程内端到端
```

## License

[MIT](LICENSE) © kixparadigm contributors
