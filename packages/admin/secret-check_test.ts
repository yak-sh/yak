import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import {
  checkAnswer,
  checked,
  kindOf,
  peerAnswer,
  type Report,
  SECRET_PEER,
  secretLines,
} from './secret-check.ts'

let here = {
  STRIPE_KEY: 'rk_live_abc123',
  STRIPE_WEBHOOK_SECRET: 'whsec_one',
  STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_one',
  SESSION_SECRET: 'shared-session',
}
let there = {
  STRIPE_KEY: 'sk_test_xyz',
  STRIPE_WEBHOOK_SECRET: 'whsec_two',
  SESSION_SECRET: 'shared-session',
}
let NAMES = [
  'STRIPE_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CONNECT_WEBHOOK_SECRET',
  'SESSION_SECRET',
  'VAULT_KEY',
]

// The peer, reached in-process: its door over `there`.
let peerFetch =
  ((url: string, init: RequestInit) =>
    peerAnswer(new Request(url, init), there, NAMES)) as typeof fetch

test('a prefix says the kind and mode, and nothing else is answered', () => {
  equal(kindOf('sk_live_x'), { kind: 'Stripe secret key', mode: 'live' })
  equal(kindOf('rk_test_x'), { kind: 'Stripe restricted key', mode: 'test' })
  equal(kindOf('whsec_x'), { kind: 'Stripe webhook secret' })
  equal(kindOf('anything'), { kind: 'other' })
})

test('the check names equal pairs and matches against a peer, never a value', async () => {
  let r = await checked(here, NAMES, { at: 'yaks.fyi', fetch: peerFetch })
  equal(r.same, [['STRIPE_WEBHOOK_SECRET', 'STRIPE_CONNECT_WEBHOOK_SECRET']])
  equal(r.secrets.find((s) => s.name == 'VAULT_KEY'), {
    name: 'VAULT_KEY',
    present: false,
  })
  equal(r.peer, {
    at: 'yaks.fyi',
    same: ['SESSION_SECRET'],
    distinct: ['STRIPE_KEY', 'STRIPE_WEBHOOK_SECRET'],
    absent: ['STRIPE_CONNECT_WEBHOOK_SECRET'],
  })
  let text = JSON.stringify(r) + secretLines(r).join('\n')
  for (let v of Object.values({ ...here, ...there })) {
    equal(text.includes(v), false)
  }
})

test('the peer door refuses a short nonce', async () => {
  let r = await peerAnswer(
    new Request(`https://yaks.fyi${SECRET_PEER}`, {
      method: 'POST',
      body: JSON.stringify({ nonce: 'x', macs: {} }),
    }),
    there,
    NAMES,
  )
  equal(r.status, 400)
})

test('only an owner is answered, and each answer is audited first', async () => {
  let rows: Bundle[] = []
  let host = (role: string | null) => ({
    who: () => Promise.resolve({ person: 'p', role }),
    write: (m: { entities: Bundle[] }) =>
      Promise.resolve(void rows.push(...m.entities)),
    names: NAMES,
    peers: ['yaks.fyi'],
    fetch: peerFetch,
  })
  let url = 'https://yaks.app/api/secret-check?peer=yaks.fyi'
  equal((await checkAnswer(new Request(url), here, host('member'))).status, 403)
  equal(rows.length, 0)
  let ok = await checkAnswer(new Request(url), here, host('owner'))
  equal(ok.status, 200)
  equal(((await ok.json()) as Report).peer?.at, 'yaks.fyi')
  equal(
    (rows[0].admin_action as { operation: string }).operation,
    'secret_check',
  )
  let elsewhere = await checkAnswer(
    new Request('https://yaks.app/api/secret-check?peer=evil.example'),
    here,
    host('owner'),
  )
  equal(elsewhere.status, 400)
})
