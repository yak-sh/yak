import { equal, test, throws } from '@yaks/testing'
import { greeting, meals, replies, type Row } from './rsvp.ts'

let now = '2026-09-05T12:00:00.000Z'
let guest = (eid: string, attributes: Row['guest'] = {}): Row => ({
  entity: { eid },
  guest: {
    first_name: 'Alex',
    last_name: 'Guest',
    child: false,
    party: 'family',
    ...attributes,
  },
})
let form = (attributes: Record<string, unknown> = {}) => ({
  first_name: 'Alex',
  last_name: 'Guest',
  ...attributes,
})

test('greeting includes named adults, with natural punctuation and a fallback', () => {
  let names = ['Alex', 'Jordan', 'Casey'].map((first_name, i) =>
    guest(`guest-${i}`, { first_name })
  )
  equal(greeting([]), 'friends')
  equal(greeting([guest('unnamed', { first_name: undefined })]), 'friends')
  equal(greeting(names.slice(0, 1)), 'Alex')
  equal(greeting(names.slice(0, 2)), 'Alex and Jordan')
  equal(
    greeting([
      ...names,
      guest('child', { first_name: 'Sam', child: true }),
      guest('plus-one', { first_name: '+1' }),
    ]),
    'Alex, Jordan, and Casey',
  )
  equal(
    greeting([
      guest('child', { child: true }),
      guest('plus-one', { first_name: "Alex's +1" }),
    ]),
    'friends',
  )
})

test('replies distinguish unanswered, attending, and declined guests', () => {
  let rows = [guest('unanswered'), guest('yes'), guest('no')]
  let forms = [
    form(),
    form({ attending: 'true' }),
    form({ attending: 'false' }),
  ]
  equal(replies(rows, forms, now).map(({ rsvp }) => rsvp.attending), [
    null,
    true,
    false,
  ])
})

test('replies trim text, retain guest identities, and patch only editable fields', () => {
  let rows = [guest('invited-guest', { child: false })]
  let original = structuredClone(rows)
  equal(
    replies(rows, [form({
      first_name: '  Alex  ',
      last_name: '  Guest  ',
      dietary_restrictions: '  No peanuts.  ',
      kids_meal: 'Pasta',
      attending: 'false',
      eid: 'other-guest',
      party: 'other-party',
      child: 'true',
    })], now),
    [{
      entity: { eid: 'invited-guest' },
      guest: { first_name: 'Alex', last_name: 'Guest' },
      rsvp: {
        attending: false,
        dietary: 'No peanuts.',
        kids_meal: null,
        responded: now,
      },
    }],
  )
  equal(rows, original)
  equal(replies([], [], now), [])
})

test('children’s meal choices persist as strings with the normal menu default', () => {
  for (let meal of [null, ...meals]) {
    let [result] = replies([guest('child', { child: true })], [
      form({ kids_meal: meal }),
    ], now)
    equal(result.rsvp.kids_meal, meal || 'Normal menu is fine')
  }
})

test('replies reject invalid edits before creating patches', async () => {
  for (
    let [attributes, message] of [
      [{ first_name: '  ' }, /first name/],
      [{ first_name: 'a'.repeat(101) }, /name under 100/],
      [{ last_name: 'a'.repeat(101) }, /name under 100/],
      [{ attending: 'yes' }, /whether each guest is attending/],
      [{ kids_meal: 'Unlisted meal' }, /children’s meals/],
      [{ dietary_restrictions: 'a'.repeat(2001) }, /under 2,000/],
    ] as const
  ) {
    await throws(
      () => replies([guest('child', { child: true })], [form(attributes)], now),
      message,
    )
  }
  await throws(() => replies([guest('missing')], [], now), /reload/)
  await throws(() => replies([], [form()], now), /reload/)
})

test('replies accept text at the documented size boundaries', () => {
  let [result] = replies([guest('guest')], [
    form({
      first_name: 'a'.repeat(100),
      last_name: 'b'.repeat(100),
      dietary_restrictions: 'c'.repeat(2000),
    }),
  ], now)
  equal(result.guest.first_name.length, 100)
  equal(result.guest.last_name.length, 100)
  equal(result.rsvp.dietary.length, 2000)
})
