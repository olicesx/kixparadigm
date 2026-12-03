# dsh-vision-bridge

kixParadigm 的无缝识图桥，一个独立的 DSH / DSH Desktop 插件（profile 层）。

主模型不支持图片时，在输入框粘贴/拖入的图片会被自动调用智谱 **GLM-4.6V** 转成文字描述后再提交，主模型全程只收到纯文本，绕开「模型不支持图片」的拦截。

## 安装

```bash
dsh plugin --profile web add dsh-vision-bridge
```

或在 DSH Desktop 插件页添加。装到哪个 profile 都行，不限于 kixParadigm 模式。

## 配置

需要一个智谱凭据（二选一）：

- `settings` 的 `llm-pi-ai.providers.zai-vision`，或
- 环境变量 / `~/.dsh/.credentials.yaml` 里的 `ZAI_CODING_CN_API_KEY`

默认走智谱 Coding Plan 订阅端点 `api/coding/paas/v4`，模型 `glm-4.6v`。

## 工作方式

- 服务端注册两个路由：`/api/dsh-vision-bridge/capabilities`（查当前模型是否声明 image 输入）与 `/api/dsh-vision-bridge/describe`（转描述）。
- client 面在 `conversation.input.dock` 注入：发现当前模型无视觉时，把附加图片先转描述再提交。
- 元数据探测只读模型能力，绝不从该路由读取或外发图片以外的会话内容。

## License

[MIT](LICENSE)
