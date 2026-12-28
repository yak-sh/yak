// A visitor who isn't signed in talks to a Mossvale villager through the
// app's own store: answered, offered a job only they agree to, held to one
// day's calls across every villager, and keeping it all once they sign in.
import type { Bundle, Comp } from '@yaks/graph'
import { assert, assertEquals } from '@std/assert'
import { system } from '@yaks/fp'
import { cleanup, test } from '@yaks/testing'
import words from '../../apps/vale/vocab.json' with { type: 'json' }
import {
  CHAT,
  eidOf,
  GUEST_TOOLS,
  talks,
  TOKENS,
} from '../../apps/vale/villagers.ts'
import { flat } from '../../apps/vale/terrain.ts'
import { rows as beasts } from '../../apps/vale/beasts_fixture.ts'
import { rows as items } from '../../apps/vale/items_fixture.ts'
import { workerOf } from '../../apps/vale/worker.js'
import { vale } from './models-probe.ts'

let BOB = 'b0000000-0000-4000-8000-0000000000b0'
let hero = crypto.randomUUID(), guest = crypto.randomUUID()
let ids = new Map<string, string>()
let talk = (id: string) => {
  if (!ids.has(id)) ids.set(id, crypto.randomUUID())
  return ids.get(id)!
}
// The store's time, which a case moves: a browser asks once a second.
let time = Date.now()
// Wren first offers more than the game lets her give, then what it does.
let offers = ['10 coin', '4 coin']
let game = workerOf(flat(5))
// The app's own door, as its worker is handed it.
let APP = {
  fetch: async (path: string) =>
    Response.json(
      await v.read(
        new URL(path, 'http://store/').searchParams.get('q')!,
        v.app.eid,
      ),
    ),
}
let v = await vale((_, n) =>
  offers[n - 1]
    ? {
      response: '',
      tool_calls: [{
        name: 'offer',
        arguments: {
          villager: eidOf('wren'),
          player: hero,
          give: offers[n - 1],
          take: '2 jelly',
        },
      }],
      usage: { prompt_tokens: 1000, completion_tokens: 50 },
    }
    : {
      response: 'Bring me two jellies.',
      usage: { prompt_tokens: 1000, completion_tokens: 50 },
    }, {
  access: 'open',
  manifest: words,
  env: {
    CLOCK: { ...system, now: () => time },
    DISPATCH: {
      get: () => ({ fetch: async (req) => await game.fetch(req, { APP }) }),
    },
  },
})
let space = (await v.dir.space('ada'))!
await v.dir.stamp({
  entities: [
    { entity: { eid: space.eid }, visitor_share: { percent: 50, calls: 3 } },
    { entity: { eid: v.app.eid }, app: { version: 1, worker: 'vale' } },
    { entity: { eid: BOB }, person: {} },
  ],
})
// The designs the app's seed gives its store, which prices are worked out from.
let seeded = await v.send('/apply', [...beasts, ...items] as Bundle[])
assertEquals(seeded.status, 200, await seeded.text())
let say = (id: string, body: string): Bundle[] => [
  ...talks(['wren', 'pip'], talk),
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session: talk(id) },
    content: { body },
    using: { model: CHAT, effort: 'low' },
    sending: {
      instructions: 'Be a villager.',
      tokens: TOKENS,
      tools: GUEST_TOOLS,
    },
  },
]
let send = (rows: Bundle[]) => v.send('/apply', rows, null, guest)
let ok = async (r: Response) => assertEquals(r.status, 200, await r.text())
// Bob, signed in at the browser the guest played from.
let bob = (path: string, body?: unknown) =>
  v.env.STORE.get(v.env.STORE.idFromName('ada/vale')).fetch(
    new Request(`http://store${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'x-store': 'ada/vale',
        'x-yak-app': v.app.eid,
        'x-yak-access': 'open',
        'x-yak-policy': String(v.app.policy),
        'x-yak-person': BOB,
        'x-yak-via': guest,
        'x-yak-browsers': guest,
      },
      ...body ? { body: JSON.stringify(body) } : {},
    }),
  )

test("a visitor's talk with a villager is answered, bounded and theirs after sign-in", async () => {
  cleanup(v.close)
  await ok(await send([{ entity: { eid: hero }, player: {} }]))
  await ok(await send(say('wren', 'Any work?')))
  await v.settled()
  let lines = `.entry.session=${talk('wren')}&.output&?content&?refusal`
  let bodies = (rows: Bundle[]) =>
    rows.map((b) => (b.content as Comp | undefined)?.body).filter(Boolean)
  assertEquals(bodies(await v.read(lines, null, guest)), [
    'Bring me two jellies.',
  ])
  let offered = v.asked[0].input.tools as { function: { name: string } }[]
  assertEquals(
    offered.map((t) => t.function.name).sort(),
    [...GUEST_TOOLS, 'tool_call'].sort(),
  )
  // The job is the villager's own, and the visitor's page can tell it came of
  // their talk; nobody else reads the talk, the app's owner included.
  // The offer the game would void was turned back with why, in the same turn,
  // and never written.
  assert(JSON.stringify(v.asked[1].input).includes('at most 5 coin'))
  let deals = await v.read('.deal&?created', null, guest)
  assertEquals(deals.map((b) => (b.deal as Comp).give), ['4 coin'])
  let [deal] = deals
  assertEquals((deal.deal as Comp).speaker, eidOf('wren'))
  assertEquals((deal.created as Comp).via, talk('wren'))
  assertEquals(await v.read(lines), [])
  assertEquals(await v.read(lines, null, crypto.randomUUID()), [])
  await ok(
    await send([{
      entity: { eid: crypto.randomUUID() },
      agreed: { deal: deal.entity.eid, villager: eidOf('wren'), player: hero },
    }]),
  )
  // Open chat stays a signed-in person's.
  let aloud = await send([{
    entity: { eid: crypto.randomUUID() },
    chat: { level: 'mossvale', player: hero },
    doc: { body: 'hello all' },
  }])
  assertEquals(aloud.status, 403)
  // Three calls were the day's: another villager is no fresh allowance.
  let before = v.asked.length
  // Asked within the second, another villager is refused as the same one is.
  let soon = await send(say('pip', 'And you?'))
  assertEquals(soon.status, 429, await soon.text())
  time += 1000
  await ok(await send(say('pip', 'And you?')))
  await v.settled()
  assertEquals(v.asked.length, before)
  let [held] = await v.read(
    `.entry.session=${talk('pip')}&.output&?refusal`,
    null,
    guest,
  )
  assertEquals((held?.refusal as Comp | undefined)?.code, 'limit')
  // Signed in at that browser, the talk is found, kept and goes on.
  let mine = `(.talk.by=${BOB}|.talk .created.via=${guest}) ?talk ?created`
  let found = async () =>
    await (await bob(`/query?q=${encodeURIComponent(mine)}`)).json() as Bundle[]
  assertEquals((await found()).length, 2)
  await ok(
    await bob('/apply', [{ entity: { eid: talk('wren') }, talk: { by: BOB } }]),
  )
  assert((await found()).some((b) => (b.talk as Comp).by == BOB))
  assertEquals(
    bodies(await (await bob(`/query?q=${encodeURIComponent(lines)}`)).json()),
    ['Bring me two jellies.'],
  )
})
