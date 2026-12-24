import { equal, test } from '@yaks/testing'
import { subscriptionDecision } from './route.ts'

let now = Date.parse('2026-12-24T06:55:00Z')
let at = '2026-12-24T06:52:00Z'
let codex = { account: 'codex-home', name: '.codex', plan: 'codex' }
let claude = { account: 'claude-home', name: '.claude', plan: 'claude' }
let offers = [
  {
    provider: 'codex',
    runner: 'codex' as const,
    plan: 'codex',
    model: 'sol',
    name: 'sol',
    grade: 'strong',
  },
  {
    provider: 'claude',
    runner: 'claude' as const,
    plan: 'claude',
    model: 'opus',
    name: 'opus',
    grade: 'strong',
  },
]
let week = {
  provider: 'codex',
  account: codex.account,
  window: 10080,
  used: 47,
  resets: '2026-12-26T22:39:43Z',
  at,
  overage: true,
  overage_at: at,
}
let hours = { ...week, window: 300, used: 90, resets: '2026-12-24T08:00:00Z' }
let ask = (readings: typeof week[], realtime = false) =>
  subscriptionDecision({
    offers,
    readings,
    accounts: [codex, claude],
    grade: 'strong',
    work: 'code',
    now,
    realtime,
  })

test('a weekly-only Codex plan can route with a credit balance', () => {
  let { chosen, skipped } = ask([week])
  equal(chosen?.account, codex.account)
  equal(skipped, [{
    account: claude.account,
    why: 'no current weekly reading',
  }])
})

test('Codex does not route past its weekly or reported secondary window, even in realtime', () => {
  for (
    let readings of [[{ ...week, used: 100 }], [week, hours], [week, {
      ...hours,
      window: 720,
      used: 100,
    }]]
  ) {
    equal(ask(readings, true).chosen, undefined)
  }
  equal(ask([week, { ...hours, at: '2026-12-23T00:00:00Z' }]).chosen, undefined)
  equal(ask([week, { ...hours, resets: at }]).chosen?.account, codex.account)
})

test('no route names a reason for each account and keeps Claude overage disabled', () => {
  let other = { ...week, provider: 'claude', account: claude.account, used: 10 }
  let { chosen, skipped } = ask([{ ...week, used: 80 }, other])
  equal(chosen, undefined)
  equal(skipped, [
    { account: codex.account, why: '17.9 points over its weekly pace' },
    { account: claude.account, why: 'paid overage is enabled' },
  ])
})
