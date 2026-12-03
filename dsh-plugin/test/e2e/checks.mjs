// e2e 断言：对 driver 产出的记录逐条检查，宿主形态（dsh web / DSH Desktop）无关。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/** @returns 是否全部通过；逐条打印结果。 */
export function report(label, out, workspace) {
  const requests = (key) => out.requests.filter((request) => request.key === key)
  const inScenario = (name) => { const { requests: [from, to] } = out.scenarios[name]; return out.requests.slice(from, to) }
  const main = (name) => inScenario(`kixparadigm/${name}`).filter((request) => request.key === `SCENARIO:${name}`)
  const lastResult = (request) => request.results.at(-1) ?? ''
  const MEMBER_HIDDEN = ['subagent', 'subagent_cross', 'subagent_reviewer', 'workflow', 'ask_user_question', 'send_message', 'interrupt_agent']

  const checks = {
    '两个模式都健康且可选': () => {
      for (const id of ['kixparadigm', 'kixparadigm-classic']) {
        const preset = out.presets.find((entry) => entry.id === id)
        assert.ok(preset, `缺少模式 ${id}`)
        assert.equal(preset.broken, undefined)
      }
    },
    '会话跑完且没有计划外的 agent 错误': () => {
      for (const [name, scenario] of Object.entries(out.scenarios)) assert.equal(scenario.error, undefined, `${name}: ${scenario.error}`)
      const unexpected = out.errors.filter((error) => !error.includes('Insufficient Balance')) // quota 场景的预期失败
      assert.deepEqual(unexpected, [])
    },
    '默认模式的 persona 与工具面': () => {
      const [request] = requests('SCENARIO:menu')
      assert.match(request.system, /KIX-incentive/)
      assert.doesNotMatch(request.system, /run_code|\{\{/)
      // browser 在默认档常驻（与上游默认档一致）；经典档不常驻（仅按需激活）。
      for (const tool of ['subagent_reviewer', 'subagent_qa', 'subagent_dev', 'subagent_cross', 'kix_capability_search', 'experience', 'probe', 'workflow', 'present', 'browser']) assert.ok(request.tools.includes(tool), `缺少 ${tool}`)
      for (const tool of ['apply_patch', 'run_code']) assert.ok(!request.tools.includes(tool), `不应出现 ${tool}`)
    },
    '经典模式的 persona': () => {
      const request = requests('SCENARIO:menu')[1]
      assert.match(request.system, /编曲模型/)
      assert.doesNotMatch(request.system, /run_code|vision-bridge|\{\{/)
      assert.ok(!request.tools.includes('browser'), 'browser 不应在经典档常驻')
    },
    '技能货架与流程命令可达': () => {
      const [request] = requests('SCENARIO:menu')
      const catalog = request.users.find((user) => user.kind === 'skill-catalog')
      assert.match(catalog.text, /kixpower/)
      assert.ok(out.commands.every(({ commands }) => ['kixpower', 'kixpower-new', 'kixpower-review', 'kix-orchestration'].every((name) => commands.includes(name))))
      assert.equal(out.command.result.result.kind, 'success')
      assert.match(lastResult(main('experience').at(-1)), /kixpower/)
    },
    'reviewer 子代理：成员 persona + 裁剪后的工具面 + 编排被拒': () => {
      const [first, second] = requests('CHILD:reviewer')
      assert.match(first.system, /You are kixpower-reviewer/)
      assert.doesNotMatch(first.system, /KIX-incentive/)
      for (const tool of MEMBER_HIDDEN) assert.ok(!first.tools.includes(tool), `子代理不应看到 ${tool}`)
      assert.match(lastResult(second), /编排留主线程/)
      assert.equal(requests('CHILD:nested').length, 0)
    },
    '思考强度：常规 high、架构类 max、机械 off': () => {
      assert.equal(requests('CHILD:reviewer')[0].effort, 'high')
      assert.equal(requests('CHILD:generic')[0].effort, 'max')
      assert.equal(requests('CHILD:lite')[0].effort, 'off')
    },
    'cross 路由到异厂商；单厂商时派发失败并说明': () => {
      assert.equal(requests('CHILD:cross')[0].provider, 'zai-mock')
      assert.match(lastResult(main('cross-single').at(-1)), /需要与主模型不同厂商/)
    },
    'lite 首次使用自动激活，只有四个工具': () => {
      const [child] = requests('CHILD:lite')
      assert.equal(child.tools.length, 4)
      assert.match(child.system, /fast mechanical subagent/)
      assert.equal(child.maxTokens, 8192)
    },
    'thinker 走同族 + max；vision 无图像模型时明确失败': () => {
      const [child] = requests('CHILD:thinker')
      assert.equal(child.provider, 'deepseek-mock')
      assert.equal(child.effort, 'max')
      assert.match(lastResult(main('vision').at(-1)), /需要声明 image 输入/)
    },
    '冷恢复的子代理保持角色与工具面': () => {
      const [first, second] = requests('CHILD:resume')
      assert.match(second.system, /kixpower-qa/)
      assert.deepEqual(second.tools, first.tools)
    },
    'review epoch 冻结被审目录，结算后放行': () => {
      const results = main('epoch').map(lastResult)
      assert.ok(results.some((text) => /review epoch 尚未结算/.test(text)), '主线程编辑应被拒')
      assert.ok(results.some((text) => /after\.js/.test(text) && /Created file/.test(text)), '结算后应放行')
      assert.match(lastResult(requests('CHILD:epoch').at(-1)), /正在只读观察/)
    },
    '经代理派发的 review epoch 同样能结算': () => assert.match(lastResult(main('epoch-proxy').at(-1)), /after-proxy\.js/),
    '危险 git 被拦': () => assert.match(lastResult(main('guard').at(-1)), /BLAST RADIUS/),
    '源码编辑触发契约与验证提醒': () => {
      const kinds = main('edit').at(-1).users.map((user) => user.kind)
      for (const kind of ['plugin:kix-signal', 'plugin:kix-discipline', 'plugin:kix-settle']) assert.ok(kinds.includes(kind), `缺少 ${kind}`)
    },
    '需求契约落盘': () => assert.ok(fs.existsSync(path.join(workspace, 'kix-discipline/spec.md'))),
    'probe 执行并受会话沙箱约束': () => {
      assert.match(lastResult(main('probe').at(-1)), /sum 2/)
      if (process.platform === 'darwin' || process.platform === 'linux') assert.match(lastResult(main('probe-escape').at(-1)), /PermissionError|Read-only file system|not permitted/)
    },
    'provider 402：熔断并通知父线程': () => {
      const notice = main('quota').at(-1).users.find((user) => user.kind === 'plugin:kix-route')
      assert.match(notice.text, /provider-quota/)
      assert.doesNotMatch(notice.text, /自动 failover 已用/)
    },
  }

  let failed = 0
  for (const [name, check] of Object.entries(checks)) {
    try {
      check()
      console.log(`ok   ${name}`)
    } catch (error) {
      failed++
      console.log(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 6).join('\n     ')}`)
    }
  }
  console.log(`${label}：${Object.keys(checks).length - failed}/${Object.keys(checks).length} 通过`)
  return failed === 0
}
