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

**DSH Desktop**：插件页 →「添加插件」→ 填 `dsh-plugin-kixparadigm`（发布到 npm 后）或选本地目录；装好后在新会话模式选择器里选用，无需重启。

**命令行 DSH**：

```bash
dsh plugin --profile web add dsh-plugin-kixparadigm
```

重启 `dsh web` 后在模式列表选择。

## 可选配置（缺了只影响对应档位，不影响其余）

- **跨厂商复核**（`subagent_cross`）需要至少第二家模型厂商；单厂商部署时该档位派发会明确报错并建议改用同厂商复核。
- **识图子代理**（`subagent_vision`）需要一个声明接受图片输入的模型。
- **浏览器自动化**（源仓的 `kix-browser`）与**无缝识图桥**不随本包分发——前者依赖用户自备 `playwright-core`，后者是部署面服务；需要时按源仓说明单独部署。

## 与上游的关系

`dsh/preset`、`dsh/preset-classic` 是唯一事实源；本目录的 `scripts/build.mjs` 从中生成 `dist/`，只做「DSH 0.2.2+ 契约」要求的变换，每条变换都带断言，上游文本一变即构建失败。宿主在 0.2.1–0.2.3 间移除了子代理行的 `persona`/`toolFilter`、前后台派发、`agent/request` 改路由、哨兵模型名、`native`+PTC 并存等机制；这些差异在 `host/` 下的适配层消化，kix 插件逻辑不感知宿主版本。详见 [docs/porting.md](docs/porting.md)。

## 开发

```bash
npm test                                      # 构建 + 单元/产物断言
node test/e2e/run.mjs <含 node_modules/@deepseek-ai/dsh 的目录>   # 真实宿主端到端
node test/e2e/desktop.mjs <已构建的 dsh-desktop-next 目录>        # DSH Desktop Host 进程内端到端
```

## License

[MIT](LICENSE) © kixparadigm contributors
