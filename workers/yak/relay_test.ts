/// <reference lib="deno.ns" />
// Presence on the Store, end to end: an app declares a component nobody
// stores, and the object hands it between the people watching.
//
// This is the whole point of the `sync: peers` tier — a value that reaches
// everyone and is kept by no one — so the test is mostly about the ways it
// stops: the writer clears it, a late subscriber still learns it, and a
// connection going away un-says everything it was saying, including across an
// eviction that took the value itself with it. The duration's own clock is
// proven where a clock can be held, in @yaks/api's relay_test.ts.
import { assert, assertEquals } from '@std/assert'
import type { Frame } from '@yaks/api'
import type { Actor, Bundle } from '@yaks/graph'
import type { Level } from '@yaks/member'
import { seededState, state } from './testing.ts'
import { socketDirectory } from '../../packages/directory/testing.ts'
import type { Time } from '@yaks/durable-object/object-state'
import { Store } from './graph.ts'
import { cleanup, clock, test, until } from '@yaks/testing'

let wire = (actor: Actor | null = { by: ADA }) => {
  let sent: Frame[] = []
  let closed: number[] = []
  let held: unknown = { read: { person: actor?.by }, writer: { actor } }
  return {
    sent,
    closed,
    readyState: 1,
    send: (data: string) => void sent.push(JSON.parse(data)),
    close: (code: number) => void closed.push(code),
    serializeAttachment: (v: unknown) => {
      held = JSON.parse(JSON.stringify(v))
    },
    deserializeAttachment: () => held,
  }
}

let APP = 'a0000000-0000-4000-8000-000000000001'
let ADA = 'b0000000-0000-4000-8000-000000000002'
let EVE = 'd0000000-0000-4000-8000-000000000004'
let CAKE = 'c0000000-0000-4000-8000-000000000003'
let owner = { app: APP, person: ADA, role: 'owner', title: 'Ada' }

// An app's own vocab.json: a recipe it keeps, and where each cook's finger is,
// which it does not keep at all.
let SCHEMA = JSON.stringify({
  $defs: {
    recipe: {
      component: true,
      properties: { serves: { type: 'number' } },
    },
    presence: {
      component: true,
      sync: 'peers',
      durable: 'connection',
      pace: '100ms',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        name: { type: 'string' },
      },
    },
  },
})

let headers = (): Record<string, string> => ({
  'x-store': 'ada/cookbook',
  'x-yak-app': owner.app,
  'x-yak-person': owner.person,
  'x-yak-role': owner.role,
  'x-yak-title': owner.title,
  'x-yak-policy': '1',
})

let post = (store: Store, path: string, body: string | unknown[]) =>
  store.fetch(
    new Request(`http://store${path}`, {
      method: 'POST',
      headers: headers(),
      body: typeof body == 'string' ? body : JSON.stringify(body),
    }),
  )

let get = (store: Store, path: string) =>
  store.fetch(new Request(`http://store${path}`, { headers: headers() }))

let subscribe = async (
  store: Store,
  ws: ReturnType<typeof wire>,
  query = '.recipe',
) => {
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: query, id: 'r' }),
  )
  await until(() => ws.sent.some((f) => f.id == 'r'))
  return ws
}

let kitchen = (
  ctx: ReturnType<typeof state>,
  access: string,
  time?: Time,
) => {
  let members: Record<string, Level> = { [ADA]: 'owner' }
  let env = { STORE: socketDirectory(APP, members, { access }) }
  let wake = () => new Store(ctx, env, undefined, time)
  return { wake, members }
}

let stock = async (store: Store, access: string) => {
  assertEquals((await post(store, '/vocab', SCHEMA)).status, 200)
  assertEquals(
    (await store.fetch(
      new Request('http://store/vocab', {
        headers: { ...headers(), 'x-yak-access': access },
      }),
    )).status,
    200,
  )
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
    recipe: { serves: 8 },
  }])
}

let stocked = (access: string) =>
  seededState((ctx) => stock(kitchen(ctx, access).wake(), access))
let cookbooks = { private: stocked('private'), open: stocked('open') }

// A cookbook with one recipe in it, and cooks watching it.
let watching = async (
  access: keyof typeof cookbooks = 'private',
  now = Date.now,
) => {
  let ctx = await cookbooks[access]()
  let timers = clock()
  let scheduled = Promise.resolve()
  let timer: Time['timer'] = (fn, ms) => {
    let cancel = timers.after(ms, fn)
    // A peer write waits for the batch it joined. Advance once the batch
    // schedules a callback, so tests can await delivery without sleeping.
    scheduled = scheduled.then(() => timers.advance(ms))
    return cancel
  }
  cleanup(async () => {
    for (let turn = scheduled;; turn = scheduled) {
      await turn
      if (turn == scheduled) return
    }
  })
  let { wake, members } = kitchen(ctx, access, { now, timer })
  let store = wake()
  await store.door
  let watch = async (actor: Actor | null = { by: ADA }, opening = false) => {
    let ws = wire(actor)
    ctx.live.push(ws)
    await subscribe(store, ws)
    if (!opening) ws.sent.length = 0
    return ws
  }
  return { ctx, store, watch, wake, members }
}

let relay = (ws: { sent: Frame[] }) => ws.sent.flatMap((f) => f.relay ?? [])
let says = (eid: string, comp: Bundle[string]) => [{
  entity: { eid },
  presence: comp,
}]

test('a finger moves, and only the other cooks hear it', async () => {
  let { store, watch } = await watching()
  let ada = await watch(), bert = await watch()

  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3, y: 9, name: 'Ada' }) }),
  )
  await until(() => relay(bert).length)
  assertEquals(relay(bert), says(CAKE, { x: 3, y: 9, name: 'Ada' }))
  assertEquals(ada.sent, []) // its own graph already has it

  // And the shop kept none of it: the row reads as it was written.
  let [b] = await (await get(store, '/query?q=.recipe')).json() as Bundle[]
  assertEquals(b.presence, undefined)
})

test('a paced mover is heard at 10Hz; a flooder is closed', async () => {
  // Advance the pace clock independently of frame delivery.
  let time = clock(Date.now())
  let { store, watch } = await watching('private', time.now)
  let ada = await watch(), bert = await watch()
  let move = (ws: ReturnType<typeof wire>, x: number) =>
    store.webSocketMessage(
      ws,
      JSON.stringify({ relay: says(CAKE, { x }) }),
    )

  for (let x = 0; x < 10; x++) {
    await move(ada, x)
    await time.advance(100)
  }
  await until(() =>
    relay(bert).at(-1)?.presence &&
    (relay(bert).at(-1)?.presence as { x: number }).x == 9
  )
  assertEquals(relay(bert).at(-1)?.presence, { x: 9 })
  bert.sent.length = 0

  let flood = await watch()
  await move(flood, 10)
  await move(flood, 11)
  for (let x = 12; x < 19; x++) await move(flood, x)
  let late = await watch({ by: ADA }, true)
  assertEquals(late.sent[0].relay, says(CAKE, { x: 11 }))
  assertEquals(flood.closed, [])

  await move(flood, 19) // the eighth rejected relay closes only the flooder
  assertEquals(flood.closed, [1008])
  assertEquals(ada.closed, [])
  await until(() => relay(bert).at(-1)?.presence === null)
  assertEquals(relay(bert).at(-1), says(CAKE, null)[0])
  assertEquals(late.closed, [])
  await move(flood, 20)
  assertEquals(relay(bert).at(-1), says(CAKE, null)[0])
  await move(ada, 21)
  await until(() =>
    (relay(late).at(-1)?.presence as { x?: number } | null)?.x == 21
  )
  assertEquals(relay(late).at(-1), says(CAKE, { x: 21 })[0])
})

test('a cook who arrives late sees the fingers already on the page', async () => {
  let { store, watch } = await watching()
  let ada = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3, y: 9, name: 'Ada' }) }),
  )

  // A cook who subscribes after the move is told it in her opening frame,
  // beside the set — she never saw the write that put it there.
  let cleo = await watch({ by: ADA }, true)
  let [first] = cleo.sent
  assertEquals(first.relay, says(CAKE, { x: 3, y: 9, name: 'Ada' }))
})

test('a cook who leaves takes her finger with her', async () => {
  let { store, watch } = await watching()
  let ada = await watch(), bert = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3, y: 9, name: 'Ada' }) }),
  )
  await until(() => relay(bert).length)
  bert.sent.length = 0

  await store.webSocketClose(ada)
  await until(() => relay(bert).length)
  assertEquals(relay(bert), says(CAKE, null))
})

test('clearing it is the component set to null, like anywhere else', async () => {
  let { store, watch } = await watching()
  let ada = await watch(), bert = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3, y: 9, name: 'Ada' }) }),
  )
  await until(() => relay(bert).length)
  bert.sent.length = 0
  await store.webSocketMessage(ada, JSON.stringify({ relay: says(CAKE, null) }))
  await until(() => relay(bert).length)
  assertEquals(relay(bert), says(CAKE, null))
})

test('a finger lost to an eviction is still taken away', async () => {
  let { store, watch, wake } = await watching()
  let ada = await watch(), bert = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3, y: 9, name: 'Ada' }) }),
  )
  await until(() => relay(bert).length)

  // The object is evicted. Its memory went with it — the value is gone, and a
  // cook arriving now is told nothing …
  let woken = wake()
  let late = await subscribe(woken, wire())
  assert(!late.sent[0].relay)

  // … but the keys rode the attachment, so Ada leaving still un-says it.
  bert.sent.length = 0
  late.sent.length = 0
  await woken.webSocketClose(ada)
  await until(() => relay(bert).length && relay(late).length)
  assertEquals(relay(bert), says(CAKE, null))
  assertEquals(relay(late), says(CAKE, null))
})

test('a durable component sent to the relay door is not stored by it', async () => {
  let { store, watch } = await watching()
  let ada = await watch(), bert = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({
      relay: [{ entity: { eid: CAKE }, recipe: { serves: 1 } }],
    }),
  )
  assertEquals(bert.sent, [])
  let [b] = await (await get(store, '/query?q=.recipe')).json() as Bundle[]
  assertEquals((b.recipe as { serves: number }).serves, 8)
})

test('an open-app visitor cannot take or clear another cook’s relayed value', async () => {
  let { store, watch } = await watching('open')
  let ada = await watch(),
    guest = await watch({ via: 'guest-browser' }),
    bert = await watch()
  await store.webSocketMessage(
    ada,
    JSON.stringify({ relay: says(CAKE, { x: 3 }) }),
  )
  await until(() => relay(bert).length)
  bert.sent.length = 0
  for (let comp of [{ x: 9 }, null]) {
    let attacker = await watch({ via: 'other-browser' })
    await store.webSocketMessage(
      attacker,
      JSON.stringify({ relay: says(CAKE, comp) }),
    )
    await until(() => attacker.sent.some((f) => f.refused))
    assertEquals(attacker.sent.find((f) => f.refused)?.refused?.error, 'Denied')
    assertEquals(relay(bert), [])
    assertEquals(relay(await watch({ by: ADA }, true)), says(CAKE, { x: 3 }))
    await store.webSocketClose(attacker)
    assertEquals(relay(bert), [])
  }
  // The rightful sender still owns the lifetime after the refused takeover.
  await store.webSocketClose(ada)
  await until(() => relay(bert).length)
  assertEquals(relay(bert), says(CAKE, null))
  assertEquals(guest.closed, [])
})

test('relay admission uses the vouched socket actor, ignoring a bundle’s claim', async () => {
  let { store, watch } = await watching('open')
  let guest = await watch({ via: 'guest-browser' }), bert = await watch()
  await store.webSocketMessage(
    guest,
    JSON.stringify({
      relay: [{ ...says(CAKE, { x: 9 })[0], $actor: { by: ADA } }],
    }),
  )
  await until(() => guest.sent.some((f) => f.refused))
  assertEquals(guest.sent.find((f) => f.refused)?.refused?.error, 'Denied')
  assertEquals(relay(bert), [])
  assertEquals(relay(await watch({ by: ADA }, true)), [])
})

test('a malformed relay batch never leaves a held value for another subscriber', async () => {
  let { store, watch } = await watching()
  for (
    let [bad, error] of [
      [says(CAKE, { x: 'wrong type' }), 'Refused'],
      [says(CAKE, { unknown: 3 }), 'Refused'],
      [[{ presence: { x: 3 } }], 'Refused'],
      [
        [{ ...says(CAKE, { x: 3 })[0], $was: { recipe: { serves: 2 } } }],
        'Stale',
      ],
    ]
  ) {
    let ada = await watch(), bert = await watch()
    await store.webSocketMessage(ada, JSON.stringify({ relay: bad }))
    await until(() => ada.sent.some((f) => f.refused))
    assertEquals(ada.sent.find((f) => f.refused)?.refused?.error, error)
    assertEquals(relay(bert), [])
    assertEquals(relay(await watch({ by: ADA }, true)), [])
    assertEquals(
      (await (await store.door).graph.get([CAKE]))[0].presence,
      undefined,
    )
  }
})

test('a hibernated editor loses their socket when their seat is removed', async () => {
  let { ctx, store, watch, wake, members } = await watching()
  members[EVE] = 'editor'
  let eve = await watch({ by: EVE }), bert = await watch()
  await store.webSocketMessage(
    eve,
    JSON.stringify({ relay: says(CAKE, { x: 3 }) }),
  )
  await until(() => relay(bert).length)
  assertEquals(await (await store.door).graph.get([EVE]), [])

  delete members[EVE]
  let woken = wake()
  let late = wire()
  ctx.live.push(late)
  await subscribe(woken, late)
  late.sent.length = 0
  await woken.webSocketMessage(
    eve,
    JSON.stringify({ relay: says(CAKE, { x: 4 }) }),
  )
  assertEquals(eve.closed, [1012])
  assertEquals(relay(late).filter((b) => b.presence), [])

  // A new connection can relay once the directory restores its seat.
  members[EVE] = 'editor'
  let head = { ...headers(), 'x-yak-person': EVE, 'x-yak-role': 'editor' }
  let actor = await (await woken.door).authenticate(
    new Request('http://store/ws', { headers: head }),
  )
  let back = wire(actor)
  ctx.live.push(back)
  await subscribe(woken, back)
  await woken.webSocketMessage(
    back,
    JSON.stringify({ relay: says(CAKE, { x: 5 }) }),
  )
  await until(() =>
    relay(late).some((b) => (b.presence as { x?: number })?.x == 5)
  )
  assertEquals(back.closed, [])
  assertEquals(await (await woken.door).graph.get([EVE]), [])
})

test('an open-app guest can keep moving a new ephemeral entity without storing it', async () => {
  let { ctx, store, watch } = await watching('open')
  let guest = await watch({ via: 'guest-browser' }), observer = wire()
  ctx.live.push(observer)
  await subscribe(store, observer, '.presence')
  let eid = 'e0000000-0000-4000-8000-000000000005'
  for (let x of [1, 2]) {
    await store.webSocketMessage(
      guest,
      JSON.stringify({ relay: says(eid, { x }) }),
    )
    await until(() =>
      relay(observer).some((b) => (b.presence as { x?: number })?.x == x)
    )
    assertEquals(guest.sent.filter((f) => f.refused), [])
    assertEquals(await (await store.door).graph.get([eid]), [])
  }
})

test('an app-local grant admits a relaying editor with no kernel role', async () => {
  let { store, watch } = await watching()
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: 'e0000000-0000-4000-8000-000000000005' },
      grant: { app: APP, person: EVE, access: 'editor' },
    }])).status,
    200,
  )
  let head = headers()
  head['x-yak-person'] = EVE
  delete head['x-yak-role']
  await (await store.door).authenticate(
    new Request('http://store/ws', { headers: head }),
  )
  let eve = await watch({ by: EVE }), observer = await watch()
  await store.webSocketMessage(
    eve,
    JSON.stringify({ relay: says(CAKE, { x: 4 }) }),
  )
  await until(() => relay(observer).length)
  assertEquals(relay(observer), says(CAKE, { x: 4 }))
  assertEquals(eve.sent.filter((f) => f.refused), [])
})
