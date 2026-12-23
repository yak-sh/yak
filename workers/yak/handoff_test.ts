// Custom-domain sign-in handoff (handoff.ts): the security contract, as pure
// logic. The platform authenticates, then hands a customer's own hostname a
// one-time token it spends for a host-only cookie. The token is bound to the
// person and the host, single-use, and short-lived; `opener` refuses every way
// it can be misused, and `handoffTo` mints only for a directory-verified host.
// These functions carry no Cloudflare import, so this suite runs in plain Deno.
import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertRejects } from '@std/assert'
import {
  consented,
  consenting,
  HANDOFF,
  handoffTo,
  opener,
  safeNext,
  spender,
} from '@yaks/platform/handoff'
import { opened, seal } from '@yaks/platform/token'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'

let SECRET = 'handoff-test-secret'
let sec = () => Math.floor(Date.now() / 1000)

// The meta store's create-only write, as `spender` asks it: an eid that
// already stands is refused as stale, the way the graph's guard refuses it.
let store = () => {
  let spent = new Set<string>()
  return (bundles: Bundle[]) => {
    for (let { entity: { eid } } of bundles) {
      if (spent.has(eid)) throw new Stale(eid, 'entity', 'eid', eid)
      spent.add(eid)
    }
    return Promise.resolve()
  }
}

let tokenFor = (
  hand: { person: string; host: string; jti?: string; exp?: number },
) =>
  seal(
    'handoff',
    { jti: crypto.randomUUID(), exp: sec() + 60, ...hand },
    SECRET,
  )

// A directory that vouches for exactly one customer hostname.
let dir = {
  serves: (host: string) =>
    Promise.resolve(host == 'good.com' ? { space: { eid: 'space-1' } } : null),
}

test('opener: a valid token names its person and is spent', async () => {
  let spend = spender(store())
  let t = await tokenFor({ person: 'u-1', host: 'good.com' })
  assertEquals(await opener(t, SECRET, 'good.com', spend), {
    person: 'u-1',
    space: null,
  })
})

test('opener: expired, tampered, wrong-host, wrong-secret refused', async () => {
  let spend = spender(store())
  // expired
  assertEquals(
    await opener(
      await tokenFor({ person: 'u-1', host: 'good.com', exp: sec() - 1 }),
      SECRET,
      'good.com',
      spend,
    ),
    null,
  )
  // tampered — signed under another secret
  let bad = await seal('handoff', {
    person: 'u-1',
    host: 'good.com',
    jti: 'j',
    exp: sec() + 60,
  }, 'other')
  assertEquals(await opener(bad, SECRET, 'good.com', spend), null)
  // wrong host — a token minted for other.com replayed on good.com
  assertEquals(
    await opener(
      await tokenFor({ person: 'u-1', host: 'other.com' }),
      SECRET,
      'good.com',
      spend,
    ),
    null,
  )
})

test('opener: a token is single-use — a replay is refused', async () => {
  let spend = spender(store()) // one store across both calls
  let t = await tokenFor({ person: 'u-1', host: 'good.com' })
  assertEquals(await opener(t, SECRET, 'good.com', spend), {
    person: 'u-1',
    space: null,
  }) // spent
  assertEquals(await opener(t, SECRET, 'good.com', spend), null) // refused
})

test('spender: a store that cannot answer is a failure, not a spend', async () => {
  let down = spender(() => Promise.reject(new Error('store is down')))
  await assertRejects(() => down('j'), Error, 'store is down')
})

test('safeNext: only a same-host relative path survives', () => {
  assertEquals(safeNext('/recipes?a=1'), '/recipes?a=1')
  assertEquals(safeNext('https://evil.com'), '/')
  assertEquals(safeNext('//evil.com'), '/')
  assertEquals(safeNext('recipes'), '/')
})

test('handoffTo: mints only for a directory-verified custom host', async () => {
  // a stranger's host the directory does not vouch for: never
  assertEquals(
    await handoffTo(SECRET, dir, 'u-1', 'https://stranger.com/x'),
    null,
  )
  // our own zone: not a handoff (backTo handles it)
  assertEquals(
    await handoffTo(SECRET, dir, 'u-1', 'https://foo.yaks.app/x'),
    null,
  )
  // not https
  assertEquals(await handoffTo(SECRET, dir, 'u-1', 'http://good.com/x'), null)
  // a verified customer host: a handoff URL whose token is bound to it
  let to = await handoffTo(SECRET, dir, 'u-1', 'https://good.com/recipes?a=1')
  assertMatch(to ?? '', new RegExp(`^https://good\\.com${HANDOFF}\\?t=`))
  let u = new URL(to!)
  assertEquals(u.searchParams.get('next'), '/recipes?a=1')
  let hand = await opened<{ person: string; host: string; space: string }>(
    'handoff',
    u.searchParams.get('t')!,
    SECRET,
  )
  assertEquals(hand?.person, 'u-1')
  assertEquals(hand?.host, 'good.com')
  assertEquals(hand?.space, 'space-1')
  assertEquals(
    await opener(
      u.searchParams.get('t')!,
      SECRET,
      'good.com',
      spender(store()),
    ),
    {
      person: 'u-1',
      space: 'space-1',
    },
  )
  assertEquals(
    await handoffTo(
      SECRET,
      dir,
      'u-1',
      'https://good.com/',
      Date.now(),
      {},
      'another-space',
    ),
    null,
  )
})

let back = 'https://good.com/recipes'
let consent = await consenting(SECRET, 'u-1', back, 'space-1')
test('handoff consent belongs to its person, destination and space', async () => {
  assertEquals(await consented(SECRET, 'u-1', back, 'space-1', consent), true)
  for (
    let [person, to, space] of [
      ['u-2', back, 'space-1'],
      ['u-1', back + '/other', 'space-1'],
      ['u-1', back, 'space-2'],
    ]
  ) assertEquals(await consented(SECRET, person, to, space, consent), false)
})

test('custom-domain handoff retains query and selected draft or book fragment', async () => {
  for (let route of ['new', 'book']) {
    let next =
      `/studio?mode=preview#${route}/00000000-0000-4000-8000-000000000001`
    let to = await handoffTo(SECRET, dir, 'u-1', 'https://good.com' + next)
    assertEquals(new URL(to!).searchParams.get('next'), next)
  }
})
