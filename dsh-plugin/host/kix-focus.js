// kix-focus 的宿主移植：渐进披露目录 + 首次使用自动激活。
//
// vendored 正文只在构建期换掉 tools API 调用点（见 scripts/build.mjs 的 PATCHES）。
// 这里替换按需档位的激活配置：persona/toolFilter/backgroundMode 已被宿主移除，
// 档位只带预算帽，角色与工具面由 kix-members 在子代理创建时施加。

'use strict'

const focus = require('../plugins/kix-focus.js')
const { TIERS } = require('./tiers.js')

const { ACTIVATABLE_TOOLS, RESIDENT_TOOLS } = focus.__internals

const delegation = (toolName, provider = 'spawn') => ({
  package: '@deepseek-ai/dsh-tool-subagent',
  config: { provider, toolName, maxDepth: 2, agentOptions: { maxTokens: TIERS[toolName].maxTokens } },
})

ACTIVATABLE_TOOLS.subagent_lite = delegation('subagent_lite')
ACTIVATABLE_TOOLS.subagent_thinker = delegation('subagent_thinker')
ACTIVATABLE_TOOLS.subagent_vision = delegation('subagent_vision')
ACTIVATABLE_TOOLS.subagent_fork = delegation('subagent_fork', 'fork')

// 新宿主随行注册的常驻工具：自带 schema，不归入「其他按需」目录组。
for (const name of ['wait_agent', 'list_subagent_models', 'present', 'web_search', 'web_fetch', 'read_image', 'experience', 'probe']) RESIDENT_TOOLS.add(name)

module.exports = {
  name: focus.name,
  inject: focus.inject,
  apply(ctx, config) {
    // 宿主的解析拦截层把 @deepseek-ai/* 交给正在运行的那份安装。本地目录安装
    // （link）时它按包的 peerDependencies 逐名放行，所以这两个包必须列在那里。
    return focus.apply(ctx, { resolvePkg: (name) => import(name), ...config })
  },
}
