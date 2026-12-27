import { equal, test, throws } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { keyed, unkeyed } from '@yaks/key'
import { type Removed, removing, restoring } from './addresses.ts'
import { type Signin, TRIES } from './signin-rules.ts'

let NOW = Date.parse('2026-12-27T12:00:00Z')
let until = new Date(NOW + 60_000).toISOString()
let PHONE = '+12695550142'
let ada = (email?: string, number?: string): Bundle => ({
  entity: { eid: 'ada' },
  person: {},
  ...email ? { email: { address: email } } : {},
  ...number ? { phone: { number } } : {},
})
let was = (address: string) => keyed('signin_email', 'ada', address)
let code = (eid: string, person?: string): Signin => ({
  entity: { eid },
  signin: {
    email: 'new@x.y',
    code: 'c',
    expires: until,
    tries: 0,
    ...person ? { person } : {},
  },
})
let take = (
  address: string,
  remain: string[],
  row: Bundle,
  earlier: Bundle[] = [],
  codes: Signin[] = [],
) =>
  removing(
    { person: 'ada', address, remain, eid: 'gone', until },
    row,
    earlier,
    codes,
  )
let on = (wrote: Bundle[], eid: string) =>
  wrote.filter((b) => b.entity.eid == eid)

test('removing the main address puts an earlier one in its place, and keeps what puts it back', () => {
  let wrote = take('new@x.y', ['old@x.y'], ada('new@x.y'), [was('old@x.y')])
  equal(on(wrote, 'ada'), [
    { entity: { eid: 'ada' }, email: { address: 'old@x.y' } },
  ])
  equal(on(wrote, 'gone')[0].signin_removed, {
    person: 'ada',
    email: 'new@x.y',
    promoted: 'old@x.y',
    until,
  })
})

test('removing an earlier address leaves the main one', () => {
  let wrote = take('old@x.y', ['new@x.y'], ada('new@x.y'), [was('old@x.y')])
  equal(on(wrote, 'ada'), [])
  equal(on(wrote, was('old@x.y').entity.eid), [
    unkeyed('signin_email', 'old@x.y'),
  ])
})

test('removing a number takes its consent to texts, and never the email', () => {
  let wrote = take(PHONE, ['new@x.y'], ada('new@x.y', PHONE))
  equal(on(wrote, 'ada'), [{ entity: { eid: 'ada' }, phone: null }])
  equal(wrote.some((b) => b.sms_consent === null), true)
})

test('codes already sent to a removed address are spent, but not one proving it for another account', () => {
  let wrote = take('new@x.y', [PHONE], ada('new@x.y', PHONE), [], [
    code('open'),
    code('hers', 'ada'),
    code('theirs', 'bea'),
  ])
  equal(on(wrote, 'open')[0].signin, { tries: TRIES })
  equal(on(wrote, 'hers')[0].signin, { tries: TRIES })
  equal(on(wrote, 'theirs'), [])
})

test('the last address, a stranger’s, and one whose others just changed are refused', async () => {
  await throws(() => take('new@x.y', [], ada('new@x.y')), 'only address')
  await throws(
    () => take('eve@x.y', ['new@x.y'], ada('new@x.y')),
    'does not sign you in',
  )
  await throws(
    () => take('new@x.y', ['old@x.y'], ada('new@x.y', PHONE)),
    'just changed',
  )
})

let removed: Removed = {
  person: 'ada',
  email: 'new@x.y',
  promoted: 'old@x.y',
  until,
}
let back = (
  o: {
    kept?: Removed | null
    by?: string
    row?: Bundle
    earlier?: Bundle[]
    holders?: Bundle[]
    now?: number
  } = {},
) =>
  restoring(
    'gone',
    o.kept === undefined ? removed : o.kept,
    o.by ?? 'old@x.y',
    o.row ?? ada('old@x.y'),
    o.earlier ?? [],
    o.holders ?? [],
    o.now ?? NOW,
  )

test('putting the main address back returns the one promoted to an earlier address', () => {
  equal(back(), [
    { entity: { eid: 'gone' }, tombstone: {} },
    { entity: { eid: 'ada' }, email: { address: 'new@x.y' } },
    was('old@x.y'),
  ])
})

test('putting an address back never replaces a main one chosen since', () => {
  let wrote = back({ row: ada('third@x.y'), earlier: [was('old@x.y')] })
  equal(wrote.slice(1), [was('new@x.y')])
})

test('an address is not put back late, twice, from a mailbox removed since, or off another account', async () => {
  let lapsed = 'can’t put the address back'
  await throws(() => back({ now: NOW + 60_000 }), lapsed)
  await throws(() => back({ kept: null }), lapsed)
  await throws(() => back({ row: ada('third@x.y') }), lapsed)
  await throws(
    () => back({ holders: [{ entity: { eid: 'bea' }, person: {} }] }),
    'another account',
  )
  await throws(
    () =>
      back({
        kept: { person: 'ada', phone: PHONE, until },
        row: ada('old@x.y', '+12695550199'),
      }),
    'Another mobile number',
  )
})
