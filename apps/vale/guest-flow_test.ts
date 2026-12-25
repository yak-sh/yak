// A visitor's own page over a store in memory: they talk to a villager, take
// the job offered, and find both again once they sign in at that browser.
import { whole } from '@yaks/query'
import { writeLog } from '@yaks/sqlite/writes'
import { test, until } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { api } from '@yaks/api'
import { apiDoc } from '@yaks/api/vocab'
import { loadVocab } from '@yaks/vocab'
import { type Actor, graph, signed } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { asking, listed } from '@yaks/platform/listing'
import { pair } from '../../packages/sync/testing.ts'
import { appVocab } from '../../workers/yak/vocab.ts'
import { comp } from './bundle.ts'
import { conversations } from './conversations.ts'
import { deals } from './deals.ts'
import { seedDesigns } from './designs_fixture.ts'
import { type Bundle, connect, type Me } from './net.ts'
import type { Frame } from './play.ts'
import { GIVERS } from './quests.ts'
import { village } from './village.ts'
import { born, CHAT, eidOf, GUEST_TOOLS, TOKENS } from './villagers.ts'
import words from './vocab.json' with { type: 'json' }

seedDesigns()
let app = appVocab(words)
let vocab = loadVocab([...app.docs, apiDoc], app.keywords)
let db = open(':memory:')
let rows = storage(db, vocab)
rows.install()
let store = graph({ vocab, storage: rows })
let hero = crypto.randomUUID(), browser = crypto.randomUUID()
let person = crypto.randomUUID()
let wren = GIVERS.find((g) => g.id == 'wren')!
store.apply(GIVERS.filter((g) => g.level == wren.level).map(born), {
  trusted: true,
})
// A deployed store holds the models its provider offers.
store.apply([{
  entity: { eid: identityEid('model', [CHAT]) },
  model: { name: CHAT },
  doc: { title: CHAT },
}], { trusted: true })
store.apply(signed([{ entity: { eid: hero }, player: {} }], { via: browser }))

let sheet = {
  name: 'Bramble',
  lvl: 1,
  bag: [],
  worn: {},
  quests: [],
} as unknown as Frame['sheet']
let near = { id: 'wren', name: wren.name, near: 2 }
let frame = {
  level: wren.level,
  body: { x: 0, z: 0 },
  sheet,
  mobs: [],
  forming: [],
  others: [],
  givers: [near],
  talk: near,
} as unknown as Frame

let page = async (actor: Actor) => {
  let socket = pair()
  let handler = api({
    graph: store,
    writes: writeLog(db),
    authenticate: () => actor,
    socketTimer: () => {},
    upgrade: () => ({
      socket: socket.server,
      response: new Response(null, { status: 101 }),
    }),
  })
  await handler(
    new Request('http://guest.test/ws', { headers: { upgrade: 'websocket' } }),
  )
  let skew = 0
  let opened = connect(new URL('http://guest.test/'), vocab, {
    fetch: handler,
    connect: () => socket.client,
    timer: () => {},
    time: () => Date.now() + skew,
  })
  let net = opened.world()
  net.choose(hero)
  let talk = conversations(net), deal = deals(net, talk)
  let folk = village(net, deal, talk)
  // A deal counts from the next whole second after the store takes it, so
  // once the page has opened its clock runs ahead of the store's.
  skew = 2_000
  let me: Me = {
    person: actor.by ?? null,
    via: browser,
    name: null,
    role: null,
    reads: true,
    writes: true,
    signIn: '/signin',
  }
  for (let part of [talk, deal, folk]) part.me(me)
  let notes: string[] = []
  let tick = () => {
    folk.tick(frame)
    notes.push(...deal.tick(wren.level).map((n) => n.text))
  }
  // A villager is spoken to before the store has answered; the line waits.
  tick()
  folk.engage('wren')
  assertEquals(folk.ready(), false)
  assertEquals(folk.near(), wren.name)
  assert(folk.to('Hello'))
  socket.server.emit('open')
  socket.client.emit('open')
  await until(() => (tick(), folk.ready()), { label: 'villagers' })
  return { net, talk, deal, folk, notes, tick, close: opened.close }
}

test('a visitor talks, takes the job offered, and keeps both when they sign in', async () => {
  let fetchBefore = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    let request = url instanceof Request ? url : new Request(url, init)
    let asked = new URL(request.url).search.slice(1).split('&')
      .map(decodeURIComponent).join('&')
    return Response.json(listed(await store.read(asking(whole(asked))), asked))
  }
  let close: (() => void)[] = []
  try {
    let guest = await page({ via: browser })
    close.push(guest.close)
    // Only a conversation is heard, and it writes no line of open chat.
    guest.folk.leave()
    assertEquals(guest.folk.to('Wren, any work?'), null)
    guest.folk.engage('wren')
    let line = { entity: { eid: crypto.randomUUID() }, chat: {}, doc: {} }
    let said = guest.folk.to('Any work?')!(line as Bundle)
    assert(said.every((b) => !b.chat && !b.doc))
    let sending = comp(said.at(-1), 'sending')
    assertEquals(sending.tools, GUEST_TOOLS)
    assertEquals(sending.tokens, TOKENS)
    assert(!String(sending.instructions).includes('tell them with tell'))
    await guest.net.client.mutate(said)
    let session = guest.talk.of('wren')

    // What the villager's own turn writes: nobody's name, through the talk.
    let offer = crypto.randomUUID()
    store.apply(
      signed([{
        entity: { eid: offer },
        deal: {
          villager: eidOf('wren'),
          player: hero,
          give: '1 coin',
          take: '3 tusk',
          speaker: eidOf('wren'),
        },
      }], { via: session }),
      { trusted: true },
    )
    await until(
      () => (guest.tick(), guest.notes.join().includes('offers you')),
      { label: 'offered' },
    )
    assertEquals(guest.deal.standing(sheet, 'wren').length, 1)
    assertStringIncludes(guest.deal.agree('wren', offer)!, 'You agreed')
    let taken = (p: typeof guest) => () => (
      p.tick(), p.deal.standing(sheet, 'wren')[0]?.state == 'taken'
    )
    await until(taken(guest), { label: 'agreed' })
    let agreement = `.agreed.deal=${offer}&?created`
    await until(async () => {
      let [row] = await store.read(whole(agreement))
      let created = comp(row, 'created')
      return created.via == browser && !created.by
    }, { label: 'stored with the visitor’s provenance before sign-in' })

    // The limit is said by the villager, and never as the platform's words.
    store.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session },
      output: {},
      refusal: { code: 'limit' },
      content: { body: 'You have asked this app for as many answers' },
    }], { trusted: true })
    await until(() => (guest.tick(), !!guest.folk.spent()), { label: 'spent' })
    let last = guest.folk.lines().at(-1)!
    assertEquals(last.player, 'wren')
    assertStringIncludes(last.text, 'Sign in')
    // Spoken to again, they answer from the lines written for them.
    store.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session },
      output: {},
      refusal: { code: 'limit' },
    }], { trusted: true })
    await until(
      () => (guest.tick(), guest.folk.lines().at(-1)!.text == wren.greets),
      { label: 'written line' },
    )

    // Signed in at that browser, before the store names the hero's person.
    let theirs = await page({ by: person, via: browser })
    close.push(theirs.close)
    assertEquals(theirs.talk.of('wren'), session)
    await until(taken(theirs), { label: 'kept' })
    await until(async () => {
      let [row] = await store.read(whole(`.entity.eid=${session}&.talk`))
      return comp(row as Bundle, 'talk').by == person
    }, { label: 'adopted' })
  } finally {
    for (let stop of close) stop()
    globalThis.fetch = fetchBefore
  }
})

// Two heroes nowhere near took all of a villager's tonics an hour ago.
let ago = { trusted: true, now: new Date(Date.now() - 3_600_000).toISOString() }
let soon = {
  trusted: true,
  now: new Date(Date.now() - 3_590_000).toISOString(),
}
for (let _ of [1, 2]) {
  let far = crypto.randomUUID(), deal = crypto.randomUUID()
  let via = crypto.randomUUID(), villager = eidOf('wren')
  store.apply(signed([{ entity: { eid: far }, player: {} }], { via }), ago)
  store.apply(
    signed([{
      entity: { eid: deal },
      deal: {
        villager,
        player: far,
        give: '1 tonic',
        take: '10 tusk',
        speaker: villager,
      },
    }], { via: crypto.randomUUID() }),
    ago,
  )
  store.apply(
    signed([{
      entity: { eid: crypto.randomUUID() },
      agreed: { deal, villager, player: far },
    }], { via }),
    soon,
  )
}

test('what a villager holds counts the deals of heroes this page has not met', async () => {
  let p = await page({ via: browser })
  try {
    await until(() => (p.tick(), p.deal.holds('wren').get('coin')), {
      label: 'stock',
    })
    assertEquals(p.deal.holds('wren').get('tonic'), undefined)
  } finally {
    p.close()
  }
})

test('a villager is told the jobs on the board, and no longer once one is taken', async () => {
  let job = crypto.randomUUID(), villager = eidOf('pip')
  store.apply(
    signed([{
      entity: { eid: job },
      deal: { villager, give: '1 coin', take: '3 tusk', speaker: villager },
    }], { via: crypto.randomUUID() }),
    { trusted: true },
  )
  let p = await page({ via: browser })
  let told = () => {
    p.tick()
    let line = { entity: { eid: crypto.randomUUID() } } as Bundle
    let rows = p.folk.to('Any work?')?.(line) ?? []
    return String(comp(rows.at(-1), 'sending').instructions)
  }
  let pip = GIVERS.find((g) => g.id == 'pip')!.name
  let pinned = new RegExp(`a job from ${pip}, Bring 3 .*handed in to ${pip}`)
  try {
    await until(() => pinned.test(told()), { label: 'on the board' })
    p.deal.agree('pip', job)
    await until(() => !pinned.test(told()), { label: 'off the board' })
  } finally {
    p.close()
  }
})
