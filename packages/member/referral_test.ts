import { equal, test } from '@yaks/testing'
import type { RecordedReferral } from '@yaks/platform/directory-types'
import { type HandCredit, handCredit } from './referral.ts'

let people: Record<string, string> = { 'a@x.co': 'ada', 'b@x.co': 'bo' }

// A directory of two people, holding the referrals written to it.
let held = (built = false) => {
  let referrals = new Map<string, RecordedReferral>()
  let rewarded: RecordedReferral[] = []
  let dir = {
    personAt: (email: string) => Promise.resolve(people[email] ?? ''),
    referral: (invitee: string) =>
      Promise.resolve(referrals.get(invitee) ?? null),
    signingUp: () => Promise.resolve(true),
    built: () => Promise.resolve(built),
    stamp: ({ entities }: { entities: Record<string, unknown>[] }) => {
      let row = entities[0].referral as RecordedReferral
      referrals.set((row as { invitee: string }).invitee, row)
      return Promise.resolve()
    },
  } as unknown as HandCredit
  let ask = (invitee: string, inviter: string, role: string | null = 'owner') =>
    handCredit(
      dir,
      { role, platform: 'yak' },
      { invitee, inviter },
      (r) => Promise.resolve(rewarded.push(r)),
    )
  return { ask, referrals, rewarded }
}

let one = held(true)
let refused = await Promise.all([
  one.ask('b@x.co', 'a@x.co', 'editor'),
  one.ask('b@x.co', 'a@x.co', null),
  one.ask('nobody@x.co', 'a@x.co'),
  one.ask('b@x.co', 'nobody@x.co'),
])
let written = one.referrals.size

test('only a platform owner credits a sign-up, and only between people', () => {
  equal(refused.map((r) => r.status), [403, 403, 404, 404])
  equal(written, 0)
})

let two = held(true)
let first = await two.ask('b@x.co', 'a@x.co')
let again = await two.ask('b@x.co', 'b@x.co')

test('a sign-up is credited once, and a builder’s month given at once', () => {
  equal(first.body, { credited: true, inviter: 'ada', rewarded: true })
  equal(again.body, { credited: false, already: true, inviter: 'ada' })
  equal(two.rewarded.length, 1)
})

let three = held()
let early = await three.ask('b@x.co', 'a@x.co')

test('a newcomer who has not built is credited, with no month yet', () => {
  equal(early.body, { credited: true, inviter: 'ada', rewarded: false })
  equal(three.rewarded.length, 0)
})
