import { equal, test } from '@yaks/testing'
import { freest, subscriptionDecision } from './route.ts'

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

test('the first reading of a new week counts, though its reset is rounded up', () => {
  let at = '2026-12-26T22:57:26.703Z'
  let fresh = { at, overage_at: at, used: 0, resets: '2027-01-02T22:57:27Z' }
  equal(
    subscriptionDecision({
      offers,
      readings: [{ ...week, ...fresh }],
      accounts: [codex],
      grade: 'strong',
      work: 'code',
      now: Date.parse('2026-12-26T23:06:00Z'),
      realtime: true,
    }).chosen?.account,
    codex.account,
  )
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

let fableOffer = {
  ...offers[1],
  model: 'fable',
  name: 'fable',
  grade: 'frontier',
}
let fableWeek = {
  ...week,
  provider: 'claude',
  account: claude.account,
  used: 32,
  resets: '2026-12-29T07:53:24Z',
  overage: false,
}
let fableCap = { ...fableWeek, used: 9, model: 'fable' }

test('subscriptions count the full week, adding a held reset only once', () => {
  let choose = (resets?: string[]) =>
    subscriptionDecision({
      offers: [...offers, fableOffer],
      readings: [fableWeek, fableCap],
      accounts: [{ ...claude, resets }],
      grade: 'strong',
      work: 'code',
      now,
    })
  equal(choose(), {
    eligible: true,
    skipped: [{
      account: claude.account,
      why: '4.0 points over its weekly pace',
    }],
  })
  equal(choose(['2026-12-25T00:00:00Z']).chosen?.under, 96)
})

test('automatic account choice counts Fable use with and without a held reset', () => {
  let choose = (resets?: string[]) =>
    freest({
      accounts: [{ ...claude, resets }],
      readings: [fableWeek, fableCap],
      now,
    })
  equal(choose(), {
    account: claude.account,
    why: '.claude is 4 points over its weekly pace',
    under: -4,
    full: true,
  })
  equal(choose(['2026-12-25T00:00:00Z'])?.under, 96)
})

test('mid code on Codex runs its strong model, other work its own tier', () => {
  let terra = { ...offers[0], model: 'terra', name: 'terra', grade: 'mid' }
  let sonnet = { ...offers[1], model: 'sonnet', name: 'sonnet', grade: 'mid' }
  let choose = (work: 'code' | 'security', accounts = [codex]) =>
    subscriptionDecision({
      offers: [
        ...offers.map((o) => ({ ...o, work: ['code', 'security'] })),
        { ...terra, work: ['code', 'security'] },
        { ...sonnet, work: ['code', 'security'] },
      ],
      readings: [week, { ...week, ...claudeWeek }],
      accounts,
      grade: 'mid',
      work,
      now,
    }).chosen?.model
  let claudeWeek = {
    provider: 'claude',
    account: claude.account,
    overage: false,
  }
  equal(
    [choose('code'), choose('security'), choose('code', [claude])],
    ['sol', 'terra', 'sonnet'],
  )
})
