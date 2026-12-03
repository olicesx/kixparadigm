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

**DSH Desktop (recommended, one step)**: Plugins → Add plugin, paste the GitHub subdirectory URL:

```
https://github.com/tuoro/kixparadigm/tree/main/dsh-plugin
```

Click Install → Enable now; kixParadigm / kixParadigm 经典 then appear in a new session's mode picker, no restart. (`dist/` is committed, so the install needs no build; a local directory path or a published npm name also work.)

**Command-line DSH**:

```bash
dsh plugin --profile web add https://github.com/tuoro/kixparadigm/tree/main/dsh-plugin
```

Restart `dsh web` and pick the mode.

> A GitHub install pins to the commit, and Desktop's "Update" does not cover GitHub/local sources — to update, add the plugin again. For the update-button experience, publish to npm and install by the name `dsh-plugin-kixparadigm`.

## Optional configuration (a gap only affects that tier)

- **Cross-vendor review** (`subagent_cross`) needs a second model provider; on a single-vendor deployment that tier fails loud and suggests same-vendor review instead.
- **The vision subagent** (`subagent_vision`) needs a model that declares image input.
- **Browser automation** (`kix-browser`) is resident in the default mode but needs a user-provided `playwright-core` to actually run (lazy-loaded; the tool is visible, and only invoking it errors with install guidance when absent).
- **External-event bridge** (`kix-webhook`) ships with the default mode but is off by default: set `enabled: true` plus workspace/credentials in its row `config`, and the host must provide `webhookRuntime` (experimental).
- **Main-session budget hard gate** (`kix-budget`) ships but is `disabled` by default (as upstream); it is adapted to the new host's always-async dispatch (once enabled, a successful delegation completes the handoff). Remove `disabled` in the `compaction` group to enable.
- **The seamless vision bridge** is a **separate plugin** `dsh-vision-bridge` (`dsh/vision-bridge/` in the repo), installed on its own with `dsh plugin add` into any profile; needs a Zhipu vision credential.
- **Token-free local access** (`kix-webauth`) is a deployment-side `--patch` overlay (an auth bypass) and is **not shipped in any public plugin**; apply it by hand per `dsh/preset/patches/`.
- **Session-history patches / compaction absolute caps** relied on patching the host `node_modules`, which is **physically impossible** on the sealed `app.asar` Desktop host. The history patch only affected reading 0.1.x legacy logs (a fresh Desktop install has none); compaction falls back to the host's native window-ratio (large-window models compact later than the tuned 200K). See [docs/porting.md](docs/porting.md).

## Relationship to upstream

`dsh/preset` and `dsh/preset-classic` are the single source of truth; `scripts/build.mjs` generates `dist/` from them, applying only the transforms the DSH 0.2.2+ contract requires, each guarded by an assertion that fails the build when upstream text changes. The host removed subagent-row `persona`/`toolFilter`, foreground/background dispatch, route rewriting in `agent/request`, sentinel model names, and `native`+PTC coexistence between 0.2.1 and 0.2.3; the `host/` adapter layer absorbs those differences so the kix plugin logic stays version-agnostic. See [docs/porting.md](docs/porting.md).

## Development

`dsh-plugin/` is a pure prebuilt package (no `scripts`/`devDependencies`, so a GitHub one-click install is not blocked by pnpm's build gate); the build and test tooling lives in the sibling `dsh-plugin-dev/`:

```bash
cd ../dsh-plugin-dev && npm install                 # install build tooling (js-yaml)
npm run build                         # rebuild ../dist from source (commit dist after source changes)
npm run verify:dist                   # assert the committed dist matches source (drift guard)
npm test                              # build + unit/package assertions
node test/e2e/run.mjs <dir containing node_modules/@deepseek-ai/dsh>
node test/e2e/desktop.mjs <built dsh-desktop-next dir>
```

## License

[MIT](LICENSE) © kixparadigm contributors
