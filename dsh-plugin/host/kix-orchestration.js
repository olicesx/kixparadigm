// kix-orchestration 的宿主移植：补回生命周期事件里的 label。
//
// review epoch 用分派的 description 把「哪次调用」对到「哪个子代理」。新宿主的
// subagent/start 不再带 label，工具结果也只回子代理名字。这里按父会话的派发
// 先后记下 description，在子代理创建时对上 id，再补进 subagent/start 的 info。

'use strict'

const orchestration = require('../plugins/kix-orchestration.js')
const { trackDelegations } = require('./delegations.js')

module.exports = {
  name: orchestration.name,
  inject: orchestration.inject,
  apply(ctx, config) {
    const labels = new Map() // childId -> description
    trackDelegations(ctx, (args) => String(args.description || ''), (agent, label) => {
      if (label !== undefined) labels.set(String(agent.id), label)
    })
    ctx.on('subagent/end', (info) => { if (info && info.id) labels.delete(String(info.id)) })

    const withLabel = (handler) => (info, ...rest) => handler(
      info && info.label === undefined && labels.has(String(info.id))
        ? { ...info, label: labels.get(String(info.id)) }
        : info,
      ...rest,
    )
    // ctx 是 Cordis 的 Proxy：只拦 on，其余原样透传（方法保持绑定到真 ctx）。
    const view = new Proxy(ctx, {
      get(target, key) {
        if (key === 'on') return (event, handler, options) => target.on(event, event === 'subagent/start' ? withLabel(handler) : handler, options)
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    return orchestration.apply(view, config)
  },
}
