// An app texts a customer who gave it their number (T-7396), the way it
// emails one: the customer's `phone{number}` and the words they agreed to,
// then a `text{}` + `doc{body}` + `deliver{to}` row, written by someone who
// may send (an editor, or the app's worker through `env.APP`). The text
// leaves from the app's own number and is paid from the space's budget; a
// visitor to an `open` app cannot send one; nobody who has not agreed is
// texted. Telnyx is in memory at its HTTP boundary.
import { test, until } from '@yaks/testing'
import {
  assertAlmostEquals,
  assertEquals,
  assertStringIncludes,
} from '@std/assert'
import * as apps from './apps.ts'
import { stamp, storeName } from './directory.ts'
import { endpoints } from './endpoints.ts'
import { PER_SEGMENT } from '@yaks/billing/text-spend'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'

let NUMBER = '+12695550100'
let texted: { from: string; to: string; text: string }[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({ data: [{ phone_number: NUMBER }] })
  }
  let sent = await req.json()
  texted.push({ from: sent.from, to: sent.to, text: sent.text })
  return Response.json({ data: { id: `msg-${texted.length}` } })
})

await using p = platform({ PHONE_SENDER: { via: 'telnyx' } })
let { env } = p
// The provider's settings are secrets the config names (config.ts).
Object.assign(env, { TELNYX_API: telnyx.url, TELNYX_API_KEY: 'a-key' })
let { dir, space, app } = await seeded(env, 'open')
await dir.apply({
  entities: [{ entity: { eid: app.eid }, phone: { number: NUMBER } }],
}, ADA_OWNS)

let owner = await as(ADA)
let apply = async (bundles: unknown[], cookie?: string) =>
  await apps.fetch(
    visit('/cookbook/api/apply', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...cookie ? { cookie } : {},
      },
      body: JSON.stringify({ entities: bundles }),
    }),
    env,
  )
let rows = async (q: string) => {
  await p.object(storeName(space, app)).alarm()
  await p.settled()
  let res = await apps.fetch(
    visit(`/cookbook/api/query?q=${encodeURIComponent(q)}`, {
      headers: { cookie: owner },
    }),
    env,
  )
  return await res.json() as Record<string, Record<string, unknown>>[]
}
let spent = async () => (await dir.at(space.eid))?.meter?.texts ?? 0

// A host who gave their number and agreed, in the words the page showed.
let customer = (eid: string, number: string, agreed: boolean) => [
  { entity: { eid }, phone: { number } },
  ...agreed
    ? [{
      // An alias: the store derives the consent's eid from `person`.
      entity: { eid: `$consent-${eid}` },
      sms_consent: {
        person: eid,
        consent: 'Text me reminders about my album.',
        at: new Date().toISOString(),
      },
    }]
    : [],
]
let reminder = (to: string, body: string) => ({
  entity: { eid: crypto.randomUUID() },
  doc: { body },
  text: {},
  deliver: { to },
})

let host = crypto.randomUUID(), stranger = crypto.randomUUID()
let before = await spent()
let wrote = await apply([
  ...customer(host, '+12695550142', true),
  ...customer(stranger, '+12695550143', false),
  reminder(host, 'Your album closes in 1 day.'),
  reminder(stranger, 'Your album closes in 1 day.'),
], owner)
let settled = await until(async () => {
  let found = await rows('.text&?deliver&?delivered&?bounced')
  return found.every((t) => t.delivered || t.bounced) && found.length == 2
    ? found
    : null
}, { label: 'both texts settled' })
let paid = await spent() - before

test("an app's text to a customer who agreed leaves from the app's number, paid from the space's budget", () => {
  assertEquals(wrote.status, 200)
  assertEquals(texted, [{
    from: NUMBER,
    to: '+12695550142',
    text: 'Your album closes in 1 day.',
  }])
  assertAlmostEquals(paid, PER_SEGMENT)
})

test('a customer who did not agree to texts is not texted, and the text says why', () => {
  let refused = settled.find((t) => t.deliver?.to == stranger)
  assertStringIncludes(
    String(refused?.bounced?.reason),
    'has not agreed to texts',
  )
})

let seen = await (await apps.fetch(
  visit(`/cookbook/api/query?q=${encodeURIComponent('.phone')}`),
  env,
)).json()
test('a visitor to an open app does not read the numbers it texts', () => {
  assertEquals(seen, [])
})

let visitor = await apply([
  ...customer(crypto.randomUUID(), '+12695550144', true),
  reminder(host, 'Free prizes!'),
])
test('a visitor to an open app cannot send a text, as with a letter', async () => {
  assertEquals(visitor.status, 403)
  await visitor.body?.cancel()
  assertEquals(texted.length, 1)
})

// A space whose budget is spent: the text waits for the 1st, the way a
// letter over the month's allowance does, and is no fault of ours.
await stamp(env, {
  entities: [{
    entity: { eid: space.eid },
    budget: { dollars: 0 },
    starter: { dollars: 0 },
  }],
})
let unpaid = crypto.randomUUID()
await apply(
  [reminder(host, 'Your album closes today.')].map((r) => ({
    ...r,
    entity: { eid: unpaid },
  })),
  owner,
)
let [over] = await until(async () => {
  let found = await rows(`.entity.eid=${unpaid}&?bounced&?delivered`)
  return found[0]?.bounced || found[0]?.delivered ? found : null
}, { label: 'the unpaid text settled' })
test("a text the space's budget cannot pay is bounced in the budget's words, not sent", () => {
  assertEquals(texted.length, 1)
  let reason = String(over.bounced?.reason)
  assertStringIncludes(reason, 'texts go again on the 1st')
  assertEquals(reason.includes('fault on our side'), false, reason)
})
