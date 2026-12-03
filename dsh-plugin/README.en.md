# dsh-plugin-kixparadigm

Packages [kixParadigm](https://github.com/olicesx/kixparadigm) as a plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and [DSH Desktop](https://github.com/anywhere-labs/dsh-desktop): one bundle that adds two agent modes to coding sessions.

> 中文: [README.md](README.md)

## What it is

Once installed, the mode picker of a new session gains two modes:

| Mode | In one line | For |
|------|-------------|-----|
| **kixParadigm** | Incentive surface — the agent chooses its own workflow by expected verified value and has key conclusions reviewed by independent subagents; skills and crisis lessons load on demand | Most coding tasks |
| **kixParadigm 经典** | The full thinking anchors plus the kixpower multi-role orchestration manual and the `/kixpower` commands | Complex collaboration / research |

Both carry reviewer / QA / dev / mechanical subagents, cross-vendor review routing, guards for destructive `git` and SQL, requirement and verification discipline, stall detection, the `/kixpower-*` commands, `probe` (a sandbox-bound Python probe) and `experience` (a crisis-lesson library).

Guards and reminders apply **only to sessions in these modes**, and disabling the plugin removes them all. Prompts and skills are written in Chinese.

## Install

**DSH Desktop**: Plugins → Add plugin → `dsh-plugin-kixparadigm` (once on npm) or pick the local directory. The mode appears in a new session's picker without a restart.

**Command-line DSH**:

```bash
dsh plugin --profile web add dsh-plugin-kixparadigm
```

Restart `dsh web` and pick the mode.

## Optional configuration (a gap only affects that tier)

- **Cross-vendor review** (`subagent_cross`) needs a second model provider; on a single-vendor deployment that tier fails loud and suggests same-vendor review instead.
- **The vision subagent** (`subagent_vision`) needs a model that declares image input.
- **Browser automation** (the upstream `kix-browser`) and the **seamless vision bridge** are not shipped here — the first needs a user-provided `playwright-core`, the second is a deployment-side service.

## Relationship to upstream

`dsh/preset` and `dsh/preset-classic` are the single source of truth; `scripts/build.mjs` generates `dist/` from them, applying only the transforms the DSH 0.2.2+ contract requires, each guarded by an assertion that fails the build when upstream text changes. The host removed subagent-row `persona`/`toolFilter`, foreground/background dispatch, route rewriting in `agent/request`, sentinel model names, and `native`+PTC coexistence between 0.2.1 and 0.2.3; the `host/` adapter layer absorbs those differences so the kix plugin logic stays version-agnostic. See [docs/porting.md](docs/porting.md).

## Development

```bash
npm test
node test/e2e/run.mjs <dir containing node_modules/@deepseek-ai/dsh>
node test/e2e/desktop.mjs <built dsh-desktop-next dir>
```

## License

[MIT](LICENSE) © kixparadigm contributors
