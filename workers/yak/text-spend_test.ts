// A paid text is charged once it went: at once when its provider answers the
// send, or when `went` later finds a send its provider did not answer, which
// is never refused, since it already went (@yaks/billing/text-spend `charged`).
import { ledger } from './model-spend.ts'
import { equal, test } from '@yaks/testing'
import { assertAlmostEquals } from '@std/assert'
import { type Texter, Unsure } from '@yaks/host/senders'
import { stamp } from './directory.ts'
import { charged, PER_SEGMENT } from '@yaks/billing/text-spend'
import { seeded, signedPlatform as platform } from './testing.ts'

await using p = platform()
let { env } = p
let { dir, space } = await seeded(env, 'open')
let spent = async () => (await dir.at(space.eid))?.meter?.texts ?? 0

let listed = false
let phone = charged(
  ledger(env),
  space,
  {
    send: () => Promise.reject(new Unsure('voip.ms did not answer sendSMS')),
    went: () => Promise.resolve(listed ? { id: 'sms-1' } : null),
  } satisfies Texter,
)
let text = { to: '+12695550142', text: 'Your album closes in 1 day.' }
let look = () => phone.went!(text, new Date().toISOString())

let cutting = charged(ledger(env), space, {
  send: () => Promise.resolve({ sent: 'Short.' }),
})
// Read before the budget is taken away below.
let start = await spent()
await cutting.send({ to: '+12695550142', text: 'word '.repeat(400) })
let cutCharge = await spent() - start

let before = await spent()
let unanswered = await phone.send(text).catch((e) => e)
let unlisted = await look()
let unseen = await spent() - before

// The budget is spent by the time the text is found.
await stamp(env, {
  entities: [{
    entity: { eid: space.eid },
    budget: { dollars: 0 },
    starter: { dollars: 0 },
  }],
})
listed = true
let found = await look()
let charge = await spent() - before

test('a text its sender cut is charged for the words that went', () => {
  assertAlmostEquals(cutCharge, PER_SEGMENT)
})

test('an unanswered send is charged nothing, nor a look that finds it not sent', () => {
  equal(unanswered instanceof Unsure, true)
  equal(unlisted, null)
  assertAlmostEquals(unseen, 0, 1e-12)
})

test('a send found sent later is charged then, even past the budget', () => {
  equal(found, { id: 'sms-1' })
  assertAlmostEquals(charge, PER_SEGMENT)
})
