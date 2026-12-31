/// <reference lib="deno.ns" />
// A client graph and a server graph in one process, with the transports
// pointed at each other: a write on one appears on the other, the server's
// answer reconciles the client, a refusal puts the client back, and a dropped
// socket catches up on what it missed. No network, no timers, no sleeps — the
// harness is the wire.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, dead, Refused, token } from '@yaks/graph'
import { REACHABILITY_PROBE } from '@yaks/trace/browser'
import { at, boxGraph, client, comp, COOK, pair, server } from './testing.ts'
import { Dropped, wire } from './socket.ts'
import { MOVED, WriteRefused } from './outbound.ts'
import { sync } from './sync.ts'

let dal = (eid = 'r1'): Bundle => ({
  entity: { eid },
  doc: { title: 'Dal' },
  recipe: { serves: 4, course: 'dinner' },
})

test('a local apply lands on the server, minus what is local-tier', async () => {
  let srv = server()
  let c = client(srv)
  c.graph.apply([{ ...dal(), draft: { text: 'more cumin?' } }])

  // Local first: the page has it before anything crossed the wire.
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(comp(at(c.graph, 'r1'), 'draft').text, 'more cumin?')

  await c.idle()
  assertEquals(comp(at(srv.graph, 'r1'), 'doc').title, 'Dal')
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(comp(at(srv.graph, 'r1'), 'draft'), {}) // never left the client
  assertEquals(c.trouble, [])
  c.wire.close()
})

// Capture the HTTP integrations at module load; cases check both the
// optimistic image and the authoritative answer without timing server boot.
let numberedServer = server()
// Two recipes the client knows nothing about: a number the client guessed
// for the recipe would be one of theirs.
numberedServer.graph.apply([{ entity: { eid: 'x1' }, recipe: {} }, {
  entity: { eid: 'x2' },
  recipe: {},
}])
let numberedClient = client(numberedServer)

numberedClient.graph.apply([dal()])
let optimisticNumber = at(numberedClient.graph, 'r1')?.entity.num
let optimisticWriter = comp(at(numberedClient.graph, 'r1'), 'created').by
await numberedClient.wire.idle()

test("the server's number and stamps land back on the client", () => {
  let srv = numberedServer
  let c = numberedClient
  assertEquals(optimisticNumber, undefined) // none until told
  assertEquals(optimisticWriter, undefined)
  let held = at(c.graph, 'r1')
  assertEquals(held?.entity.num, at(srv.graph, 'r1')?.entity.num)
  assertEquals(held?.entity.num, 3)
  // A stamp only the server could write: its door named the writer.
  assertEquals(comp(held, 'created').by, COOK)
  assert(comp(held, 'created').at)
  c.wire.close()
})

test('a second client sees the bundles, and a delete arrives as gone', async () => {
  let srv = server()
  let a = client(srv)
  let b = client(srv)
  b.wire.subscribe('.recipe.course=dinner&?doc', 'dinners')
  await b.idle()

  a.graph.apply([dal()])
  await a.idle()
  assertEquals(comp(at(b.graph, 'r1'), 'doc').title, 'Dal')
  assertEquals(comp(at(b.graph, 'r1'), 'recipe').serves, 4)

  a.graph.apply([{ entity: { eid: 'r1' }, $delete: true }])
  await a.idle()
  // Gone from the set: the components are off it, and no query finds it.
  assertEquals(comp(at(b.graph, 'r1'), 'recipe'), {})
  assertEquals((b.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 0)
  a.wire.close()
  b.wire.close()
})

test('a subscriber hears an edit that pushes an entity out of the set', async () => {
  let srv = server()
  let a = client(srv)
  let b = client(srv)
  b.wire.subscribe('.recipe.course=dinner', 'dinners')
  await b.idle()

  a.graph.apply([dal()])
  await a.idle()
  assertEquals((b.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 1)

  a.graph.apply([{ entity: { eid: 'r1' }, recipe: { course: 'pudding' } }])
  await a.idle()
  assertEquals((b.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 0)
  a.wire.close()
  b.wire.close()
})

test('a server refusal reverts the client and is reported', async () => {
  let srv = server()
  srv.graph.use({
    name: 'the cook',
    hooks: {
      precondition: (bundles) => {
        for (let b of bundles) {
          let r = b.recipe as { serves?: number } | undefined
          if (r?.serves != null && r.serves > 12) {
            throw new Refused('a recipe serves at most 12')
          }
        }
        return bundles
      },
    },
  })
  let c = client(srv)
  c.graph.apply([dal()])
  await c.idle()

  c.graph.apply([{
    entity: { eid: 'r1' },
    doc: { body: 'for the whole street' },
    recipe: { serves: 40 },
  }])
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 40) // optimistic
  await c.idle()

  // Put back exactly as it stood: the property restored, the one this batch
  // introduced cleared.
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(comp(at(c.graph, 'r1'), 'doc').body, undefined)
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(c.trouble.length, 1)
  assertEquals(c.trouble[0].refused?.error, 'Refused')
  assertEquals(c.trouble[0].reverted, true)
  c.wire.close()
})

test('a refused store write keeps local and relayed values', async () => {
  let srv = server()
  srv.graph.use({
    name: 'the cook',
    hooks: {
      precondition: (bundles) => {
        if (
          bundles.some((b) =>
            (b.recipe as { serves?: number } | undefined)?.serves == 40
          )
        ) throw new Refused('a recipe serves at most 12')
        return bundles
      },
    },
  })
  let a = client(srv)
  let b = client(srv)
  a.wire.subscribe('.recipe.course=dinner', 'dinners')
  b.wire.subscribe('.recipe.course=dinner', 'dinners')
  a.graph.apply([dal()])
  await a.idle()
  await b.idle()

  a.graph.apply([{
    entity: { eid: 'r1' },
    recipe: { serves: 40 },
    pointing: { x: 3 },
    draft: { text: 'more cumin?' },
  }])
  await a.idle()

  assertEquals(comp(at(a.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(comp(at(a.graph, 'r1'), 'pointing').x, 3)
  assertEquals(comp(at(b.graph, 'r1'), 'pointing').x, 3)
  assertEquals(comp(at(a.graph, 'r1'), 'draft').text, 'more cumin?')
  assertEquals(comp(at(srv.graph, 'r1'), 'pointing'), {})
  assertEquals(a.trouble[0].reverted, true)
  a.wire.close()
  b.wire.close()
})

let refusedNewEntity = (() => {
  let srv = server()
  srv.graph.use({
    name: 'the cook',
    hooks: {
      precondition: () => {
        throw new Refused('the box is closed')
      },
    },
  })
  let c = client(srv)
  return c
})()

refusedNewEntity.graph.apply([dal()])
await refusedNewEntity.wire.idle()

test('a refused write on an entity the server never had leaves it bare', () => {
  let c = refusedNewEntity
  assertEquals(comp(at(c.graph, 'r1'), 'recipe'), {})
  assertEquals(comp(at(c.graph, 'r1'), 'doc'), {})
  assertEquals((c.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 0)
  assertEquals(c.trouble[0].reverted, true)
  c.wire.close()
})

let refusedDelete = await (async () => {
  let srv = server()
  srv.graph.use({
    name: 'the cook',
    hooks: {
      precondition: (bundles) => {
        if (bundles.some(dead)) throw new Refused('recipes are forever')
        return bundles
      },
    },
  })
  let c = client(srv)
  c.graph.apply([dal()])
  await c.idle()

  return { srv, c }
})()

test('a delete waits for the server, and a refused one leaves the entity', async () => {
  let { srv, c } = refusedDelete
  c.graph.apply([{ entity: { eid: 'r1' }, $delete: true }])
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 4) // not optimistic
  await c.idle()
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(c.trouble.length, 1)
  assertEquals(c.trouble[0].refused?.error, 'Refused')
  assertEquals(c.trouble[0].reverted, false)
  c.wire.close()
})

let stored = (() => {
  let g = boxGraph()
  g.apply([dal()])
  return g.storage.read('*') as Bundle[]
})()

let deletedServer = server()
deletedServer.graph.storage.tx((tx) => tx.patch(stored))
let deletedClient = client(deletedServer)
deletedClient.graph.storage.tx((tx) => tx.patch(stored))

deletedClient.graph.apply([{ entity: { eid: 'r1' }, $delete: true }])
let optimisticDeleted = comp(at(deletedClient.graph, 'r1'), 'recipe').serves
await deletedClient.wire.idle()

test("an accepted delete lands from the server's answer", () => {
  let srv = deletedServer
  let c = deletedClient
  assertEquals(optimisticDeleted, 4) // one round trip
  assertEquals(comp(at(c.graph, 'r1'), 'recipe'), {})
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe'), {})
  assertEquals(c.trouble, [])
  c.wire.close()
})

// A row the page read from the server, never held by its replica: its `$was`
// is the server's to judge, and the write answers with the server's word.
let guarding = async (serves: number) => {
  let srv = server()
  srv.graph.apply([dal()])
  let c = client(srv)
  let answer = await Promise.resolve(c.wire.apply([{
    entity: { eid: 'r1' },
    recipe: { serves: 6 },
    $was: { recipe: { serves: await token(serves) } },
  }])).catch((error: Error) => error)
  await c.idle()
  return { srv, c, answer }
}

test('a guarded write on a row the replica never held goes to the server', async () => {
  let { srv, c, answer } = await guarding(4)
  assertEquals(comp((answer as Bundle[])[0], 'recipe').serves, 6)
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe').serves, 6)
  assertEquals(comp(at(c.graph, 'r1'), 'recipe').serves, 6)
  c.wire.close()
})

test('a stale guard on a row the replica never held is refused by the server', async () => {
  let { srv, c, answer } = await guarding(5)
  assertEquals((answer as WriteRefused).refusal.error, 'Stale')
  assertEquals(comp(at(srv.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(at(c.graph, 'r1'), undefined)
  c.wire.close()
})

test('a dropped socket resubscribes and catches up on what it missed', async () => {
  let srv = server()
  let a = client(srv)
  let b = client(srv)
  b.wire.subscribe('.recipe.course=dinner', 'dinners')
  await b.idle()

  a.graph.apply([dal(), dal('r2')])
  await a.idle()
  assertEquals((b.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 2)

  // The socket goes; the client is deaf and does not know it.
  b.socket()!.close()
  assertEquals(b.wire.connected(), false)
  a.graph.apply([{ entity: { eid: 'r2' }, $delete: true }])
  a.graph.apply([dal('r3')])
  await a.idle()
  assertEquals((b.graph.read('.recipe.course=dinner&*') as Bundle[]).length, 2) // stale

  b.fire() // the one reconnect the backoff scheduled
  await b.idle()
  assert(b.wire.connected())
  assertEquals(b.trouble, []) // recovered, so nothing to say
  // The set as it now stands: the new one arrived, the deleted one left.
  assertEquals(
    (b.graph.read('.recipe.course=dinner&*') as Bundle[]).map((x) =>
      x.entity.eid
    )
      .sort(),
    ['r1', 'r3'],
  )
  a.wire.close()
  b.wire.close()
})

test('an incomplete socket packet refetches open queries without clearing visible rows', async () => {
  let srv = server()
  srv.graph.apply([dal()])
  let c = client(srv)
  c.wire.subscribe('.recipe&*', 'recipes')
  await c.idle()
  let first = c.socket()!
  let sent = first.sent.length
  let bad = '{"frames":[{"id":"recipes","bundles":[{"doc":{"title":"incomplete'
  first.emit('message', bad)
  assertEquals(c.wire.connected(), false)
  assertEquals(comp(at(c.graph, 'r1'), 'doc').title, 'Dal')
  assertEquals(first.sent.length, sent)
  srv.graph.apply([{ ...dal(), doc: { title: 'New dal' } }])
  c.fire()
  await c.idle()
  assert(c.wire.connected())
  assertEquals(comp(at(c.graph, 'r1'), 'doc').title, 'New dal')
  assertEquals(c.trouble, [])
  c.wire.close()
})

test('a connection that held is reopened at once, one that did not backs off', async () => {
  let srv = server()
  let c = client(srv)
  let reopened = async (ms: number) => {
    let before = srv.sockets.length
    c.pass(ms)
    await c.idle()
    return srv.sockets.length > before
  }
  c.wire.open()
  await c.idle()
  c.pass(1000)
  srv.sockets[0].close() // its server hands over to a replacement
  assert(await reopened(0))
  srv.sockets[1].close() // hung up as soon as it answered
  assert(!await reopened(249))
  assert(await reopened(1))
  c.wire.close()
})

// A handover whose replacement socket opens and then carries nothing, as one
// does when the laptop under it loses its network, is given up once it has
// said nothing `quiet` after being asked the time; the next socket answers
// every query again, and the page stays live.
test('a reopened socket that never answers is replaced, and every query is answered again', async () => {
  let srv = server()
  srv.graph.apply([dal('r1'), { ...dal('r2'), recipe: { serves: 2 } }])
  let silent = false
  let c = client({
    ...srv,
    offer: (half) => {
      if (!silent) srv.offer(half)
    },
    handler: (request) => {
      if (!silent || new URL(request.url).pathname != '/ws') {
        return srv.handler(request)
      }
      silent = false
      return new Response(null, { status: 101 })
    },
  })
  let asks = [
    '.recipe',
    '.recipe.serves>=3',
    '.doc.title=Dal',
    '.recipe&.count',
  ]
  let ids = asks.map((q) => c.wire.subscribe(q))
  await c.idle()
  c.pass(1000)
  let ready = () => ids.map((id) => c.wire.ready(id))
  assertEquals(ready(), ids.map(() => true))
  silent = true
  srv.sockets[0].close(1001) // its server hands over to a replacement
  await c.idle()
  assertEquals(ready(), ids.map(() => false))
  c.pass(10_000)
  await c.idle()
  assertEquals(srv.sockets.length, 2)
  assertEquals(ready(), ids.map(() => true))
  let cook = client(srv)
  cook.graph.apply([{ ...dal('r3'), recipe: { serves: 6 } }])
  await cook.idle()
  await c.idle()
  assertEquals(comp(at(c.graph, 'r3'), 'recipe').serves, 6)
  c.pass(60_000)
  assertEquals(c.trouble, [])
  c.wire.close()
  cook.wire.close()
})

// A handshake the network holds unanswered, which a browser may wait minutes
// on, is given up `quiet` after it was made, and the next one is made.
test('a socket still connecting after quiet is given up, and another is opened', () => {
  let made: ReturnType<typeof pair>['client'][] = []
  let now = 0
  let due: { at: number; fn: () => void }[] = []
  let link = wire({
    url: 'http://box.test',
    connect: () => {
      let { client } = pair()
      made.push(client)
      return client
    },
    timer: (fn, ms) => void due.push({ at: now + ms, fn }),
    time: () => now,
    land: () => {},
    report: () => {},
  })
  let pass = (ms: number) => {
    let until = now + ms
    while (due.some((d) => d.at <= until)) {
      due.sort((a, b) => a.at - b.at)
      let next = due.shift()!
      now = next.at
      next.fn()
    }
    now = until
  }
  link.subscribe('.recipe')
  pass(9_999)
  assertEquals(made.length, 1)
  pass(1 + 250)
  assertEquals([made.length, made[0].readyState], [2, 3])
  link.close()
})

test('a write answered as moved opens a new socket at once', async () => {
  let srv = server()
  let sent = srv.handler
  let moving = client({
    ...srv,
    handler: async (request) => {
      let res = await sent(request)
      if (new URL(request.url).pathname != '/apply') return res
      res = new Response(res.body, res)
      res.headers.set(MOVED, '1')
      return res
    },
  })
  moving.wire.subscribe(true, 'all')
  await moving.idle()
  let before = srv.sockets.length
  moving.graph.apply([dal()])
  await moving.idle()
  assertEquals(srv.sockets.length, before + 1)
  assert(moving.wire.connected())
  moving.wire.close()
})

test('what came from the server is never sent back to it', async () => {
  let srv = server()
  let c = client(srv)
  c.wire.subscribe(true, 'all')
  await c.idle()
  let posts = 0
  let sent = srv.handler
  let counted = client({
    ...srv,
    handler: (request) => {
      if (new URL(request.url).pathname == '/apply') posts++
      return sent(request)
    },
  })
  counted.graph.apply([dal()])
  await counted.idle()
  await c.idle()
  // The write went out once; neither client posted the echo it heard back.
  assertEquals(posts, 1)
  assertEquals(comp(at(c.graph, 'r1'), 'doc').title, 'Dal')
  c.wire.close()
  counted.wire.close()
})

test('a subscription refused by the server is reported, not applied', async () => {
  let srv = server()
  let c = client(srv)
  c.wire.subscribe('.nonsense=1', 'bad')
  await c.idle()
  assertEquals(c.trouble.length, 1)
  assert(c.trouble[0].refused)
  c.wire.close()
})

// A refusal crossing an unsubscribe on the wire, as each line a page closed
// meets on a socket refused for running older code, answers nobody.
test('a refusal for a subscription already closed is let go; one naming none is reported', () => {
  let p = pair()
  let said: unknown[] = []
  let w = wire({
    url: 'http://late.test',
    connect: () => p.client,
    fetch: () => Promise.resolve(new Response()),
    timer: () => {},
    land: () => {},
    report: (e) => said.push(e),
  })
  w.subscribe('.recipe', 'q')
  p.server.emit('open')
  p.client.emit('open')
  w.unsubscribe('q')
  let refuse = (id: string) =>
    p.server.send(
      JSON.stringify({ id, refused: { error: 'Outdated', message: 'old' } }),
    )
  refuse('q')
  assertEquals(said, [])
  refuse('')
  assertEquals(said.map((e) => (e as Error).name), ['Outdated'])
  w.close()
})

// A wire over sockets driven by hand, so its server can stay away, or take a
// connection and never answer its query, and its machine can lose its
// network, or keep one that reaches nothing (`cut`). Its server tells the
// time, as a live one does, and answers a GET. It holds one query,
// answered and held a second before each script begins. Its reconnect
// attempts are named a1, a2, ….
let drops = (attempt?: (address: string) => void) => {
  let now = 0
  let attempts = 0
  let due: { at: number; fn: () => void }[] = []
  let sockets: ReturnType<typeof pair>[] = []
  let away = false
  let online = true
  let cut = false
  let backs = new Set<() => void>()
  let said: unknown[] = []
  wire({
    url: 'http://drop.test',
    identify: () => `a${++attempts}`,
    connect: (address) => {
      attempt?.(address)
      let p = pair()
      sockets.push(p)
      p.server.addEventListener('message', (e) => {
        let { clock } = JSON.parse(String(e.data))
        if (clock !== undefined) {
          p.server.send(JSON.stringify({ clock, received: now, sent: now }))
        }
      })
      return p.client
    },
    fetch: (request) => {
      assert(Reflect.get(request, REACHABILITY_PROBE))
      return cut
        ? Promise.reject(new TypeError('Failed to fetch'))
        : new Response()
    },
    time: () => now,
    timer: (fn, ms) => {
      due.push({ at: now + ms, fn })
      due.sort((a, b) => a.at - b.at)
    },
    network: {
      online: () => online,
      back: (fn) => (backs.add(fn), () => backs.delete(fn)),
    },
    land: () => {},
    report: (e) => said.push(e),
    held: 1_000,
    spread: 0,
    random: () => 1,
  }).subscribe('.recipe', 'q')
  let last = () => sockets[sockets.length - 1]
  let tell = (frame: object) =>
    last().server.send(JSON.stringify({ id: 'q', ...frame }))
  // A connection made while the server is away fails at once.
  let fail = () => {
    if (away && last().client.readyState == 0) last().client.close(1006)
  }
  // What a timer set going (the server asked over HTTP) settles before the
  // next one fires.
  let settle = async () => {
    for (let i = 0; i < 8; i++) await null
  }
  let fire = async () => {
    let next = due.shift()!
    now = Math.max(now, next.at)
    next.fn()
    fail()
    await settle()
  }
  let pass = async (ms: number) => {
    let until = now + ms
    while (due.length && due[0].at <= until) await fire()
    now = until
  }
  let steps: Record<string, (n: number) => void | Promise<void>> = {
    drop: (code) => last().server.close(code),
    unreadable: () => last().client.emit('message', '{"id":"q'),
    away: async (ms) => {
      away = true
      fail()
      await pass(ms)
      away = false
    },
    // A network that reaches nothing: handshakes hang, and HTTP gets nothing.
    cut: async (ms) => {
      cut = true
      await pass(ms)
      cut = false
    },
    // The server is not running: sockets and HTTP are both refused.
    down: async (ms) => {
      away = cut = true
      fail()
      await pass(ms)
      away = cut = false
    },
    back: async () => {
      while (last().client.readyState != 0) await fire()
      last().server.emit('open')
      last().client.emit('open')
    },
    // No network: every attempt fails, as the server being away does.
    offline: () => {
      online = false
      away = true
      fail()
    },
    online: () => {
      online = true
      away = false
      for (let fn of backs) fn()
    },
    // This thread runs nothing for a while, then its timers due run first.
    stall: (ms) => {
      now += ms
      return pass(0)
    },
    answer: () => tell({ bundles: [] }),
    refuse: () => tell({ refused: { error: 'Refused', message: 'no word' } }),
    pass,
  }
  let run = async (script: string) => {
    for (let step of script.split(' ')) {
      let [verb, n] = step.split(':')
      await steps[verb](Number(n))
    }
    return said
  }
  let ready = run('back answer pass:1000')
  return async (script: string) => (await ready, run(script))
}

// A drop is said only when the wire has not resumed from it `most` (30 s)
// after it began: open again, with every query answered again. A refusal is
// an answer, said on its own path. Each outage is said once, while it lasts,
// and none while the machine has no network: when it comes back the wire
// reopens at once, and only what follows is timed.
for (
  let [script, times] of [
    ['drop:1001 back answer', 0], // a restart
    ['drop:1006 back answer', 0], // a proxy, a laptop waking
    ['drop:1001 back refuse', 0], // a page that outlived a deploy
    ['drop:1006 away:10000 back answer', 0],
    ['drop:1006 away:120000', 1],
    ['drop:1001 back', 1],
    ['drop:1006 away:120000 back answer drop:1006 away:120000', 2],
    ['drop:1006 offline', 0], // a laptop with no network
    ['drop:1006 offline pass:60000 online back answer', 0],
    ['drop:1006 offline pass:60000 online', 1], // back, and the server is not
    // This thread stalls past `most`: what it was waiting on lands after.
    ['drop:1001 back stall:40000 answer', 0],
    ['drop:1001 stall:600000 back answer', 0],
    ['drop:1001 back stall:40000 pass:30000 answer', 1],
    ['drop:1006 stall:40000 away:120000', 1],
    // Online, but reaching nothing: the machine's, timed afresh once it
    // reaches the server again.
    ['drop:1006 cut:120000 back answer', 0],
    ['drop:1006 cut:120000 pass:20000 back answer', 0],
    ['drop:1006 cut:120000', 1], // it reaches the server, the socket does not
    // The network comes back late in the outage, its hung handshake lost:
    // a fresh attempt opens before the outage is said.
    ['drop:1006 cut:28000 pass:3000 back answer', 0],
    // The server starts after an attempt it refused, with the next one a long
    // backoff away: a fresh attempt opens before the outage is said.
    ['drop:1006 down:50000 pass:10500 back answer', 0],
    ['drop:1006 down:50000 away:120000', 1], // it answers HTTP, never a socket
    // A socket that reopens just before `most` has `quiet` to be answered.
    ['drop:1006 back pass:29500 drop:1006 back pass:1000 answer', 0],
    ['drop:1006 back pass:29500 drop:1006 back', 1],
  ] as const
) {
  test(`a wire that does "${script}" is said dropped ${times} times`, async () => {
    let said = await drops()(`${script} pass:120000`)
    assertEquals(said.map((e) => e instanceof Dropped), Array(times).fill(true))
  })
}

test('a socket that cannot recover reports the unreadable packet with its outage', async () => {
  let said = await drops()('unreadable back unreadable away:120000')
  assertEquals(said.length, 1)
  assert(said[0] instanceof Dropped)
  assert(
    String(said[0].cause).startsWith(
      'received an unreadable WebSocket message',
    ),
  )
})

// A Dropped's cause says what the wire was waiting on.
for (
  let [script, cause] of [
    [
      'drop:1006 away:120000',
      'it has not reopened: 13 attempts; HTTP probe returned 200; ' +
      'a10 at 31.8 s: handshake, closed (1006); a11 at 32.8 s: handshake, closed (1006); ' +
      'a12 at 34.8 s: handshake, closed (1006); a13 at 38.8 s: handshake, closed (1006)',
    ],
    [
      'drop:1006 offline pass:60000 online',
      'it has not reopened: 4 attempts; HTTP probe returned 200; ' +
      'a9 at 0.0 s: handshake, handshake timed out; a10 at 10.3 s: handshake, handshake timed out; ' +
      'a11 at 20.8 s: handshake, given up for a fresh attempt; a12 at 30.0 s: handshake, handshake timed out',
    ],
    [
      'drop:1001 back',
      'it reopened after 0.0 s, and 1 of 1 queries are not answered again: .recipe; the server last spoke 23.0 s ago; ' +
      'a1 at 0.0 s: open after 0.0 s, waiting',
    ],
  ] as const
) {
  test(`a wire that does "${script}" says "${cause}"`, async () => {
    let [said] = await drops()(`${script} pass:120000`)
    assertEquals((said as Error).cause, cause)
  })
}

test('a reconnect attempt is named on its address and in its outage', async () => {
  let ids = new Set<string>()
  let [error] = await drops((address) => {
    let id = new URL(address).searchParams.get('yak_socket')
    if (id) ids.add(id)
  })('drop:1006 away:41000')
  assert(error instanceof Dropped)
  let cause = String(error.cause)
  assert(cause.includes([...ids].at(-1)!))
  assert(cause.includes('handshake, closed (1006)'))
})

test('an oversized subscribe refuses once, never reopens, and does not erase painted rows', async () => {
  let srv = server()
  srv.graph.apply([{ entity: { eid: 'r1' }, recipe: { serves: 2 } }])
  let c = client(srv)
  try {
    c.wire.subscribe('.recipe', 'good')
    await c.idle()
    assert((await c.graph.get(['r1'])).length)
    c.wire.subscribe('.doc.title=' + 'x'.repeat(65536), 'large')
    await c.idle()
    c.pass(8000)
    await c.idle()
    assertEquals(srv.sockets.length, 1)
    assertEquals(c.socket()?.readyState, 1)
    assertEquals(c.trouble.length, 1)
    assertEquals(c.wire.refusal('large')?.error, 'Refused')
    assert((await c.graph.get(['r1'])).length)

    // A genuine later loss reopens healthy asks, at once since it held, not
    // the terminal refusal.
    srv.sockets[0].close()
    await c.idle()
    assertEquals(srv.sockets.length, 2)
    assertEquals(c.trouble.length, 1) // recovered: nothing more to say
    assertEquals(
      c.socket()?.sent.filter((m) => (m as { id?: string }).id == 'large'),
      [],
    )

    // Explicitly correcting the request is allowed on the same id.
    c.wire.subscribe('.recipe', 'large')
    await c.idle()
    assertEquals(c.wire.refusal('large'), undefined)
    assert(c.wire.ready('large'))
  } finally {
    c.wire.close()
  }
})

test("a page's tab is said now and on each new connection, and refused by no server", async () => {
  let srv = server()
  let c = client(srv)
  let tabs = () => c.socket()!.sent.filter((m) => 'tab' in (m as object))
  try {
    c.wire.tab({ visible: true, focused: false }) // no socket yet: none opened
    assertEquals(srv.sockets.length, 0)
    c.wire.subscribe('.recipe', 'r')
    await c.idle()
    assertEquals(tabs(), [{ tab: { visible: true, focused: false } }])
    c.wire.tab({ visible: true, focused: true })
    assertEquals(tabs().length, 2)
    c.socket()!.close()
    c.fire()
    await c.idle()
    assertEquals(tabs(), [{ tab: { visible: true, focused: true } }])
    assertEquals(c.trouble, [])
  } finally {
    c.wire.close()
  }
})

test('a malformed uncorrelated socket request is reported without reconnecting', async () => {
  let srv = server()
  let c = client(srv)
  try {
    c.wire.subscribe('.recipe', 'good')
    await c.idle()
    srv.sockets[0].emit('message', '{')
    await c.idle()
    assertEquals(c.trouble.length, 1)
    assertEquals((c.trouble[0].error as Error).name, 'SyntaxError')
    c.pass(8000)
    assertEquals(srv.sockets.length, 1)
    assertEquals(c.socket()?.readyState, 1)
  } finally {
    c.wire.close()
  }
})

test('an unreachable server reverts nothing: the batch may have landed', async () => {
  let srv = server()
  let c = client(srv)
  let g = c.graph
  // A door that never answers is not a door that said no.
  let broken = client({
    ...srv,
    handler: () => Promise.reject(new Error('offline')),
  })
  broken.graph.apply([dal()])
  await broken.idle()
  assertEquals(comp(at(broken.graph, 'r1'), 'recipe').serves, 4)
  assertEquals(broken.trouble[0].reverted, false)
  assert(broken.trouble[0].error)
  assertEquals(comp(at(g, 'r1'), 'recipe'), {})
  c.wire.close()
  broken.wire.close()
})

// Two cooks watching dinners, the recipe already there, and `a` about to
// point at it.
let pointing = async () => {
  let srv = server()
  let a = client(srv)
  let b = client(srv)
  a.wire.subscribe('.recipe.course=dinner', 'dinners')
  b.wire.subscribe('.recipe.course=dinner', 'dinners')
  a.graph.apply([dal()])
  await a.idle()
  await b.idle()
  let finger = () => comp(at(b.graph, 'r1'), 'pointing')
  let point = async (xy: Record<string, number>) => {
    a.graph.apply([{ entity: { eid: 'r1' }, pointing: xy }])
    await a.idle()
  }
  return { srv, a, b, finger, point }
}

test("a peer's value reaches the others, and is stored nowhere", async () => {
  let { srv, a, b, finger, point } = await pointing()
  await point({ x: 3, y: 9 })
  assertEquals(finger(), { x: 3, y: 9 })
  await point({ y: 1 })
  assertEquals(finger(), { x: 3, y: 1 })
  assertEquals(comp(at(srv.graph, 'r1'), 'pointing'), {})
  // A stored write to the same entity leaves the finger where it was.
  a.graph.apply([{ entity: { eid: 'r1' }, recipe: { serves: 6 } }])
  await a.idle()
  assertEquals(comp(at(b.graph, 'r1'), 'recipe').serves, 6)
  assertEquals(finger(), { x: 3, y: 1 })
  a.wire.close()
  b.wire.close()
})

// A server that refuses every relayed `pointing` with the error it is given,
// and a client that points once.
let unheard = async (no: Error) => {
  let srv = server()
  srv.graph.use({
    name: 'the door',
    hooks: {
      precondition: (bundles) => {
        if (bundles.some((b) => b.pointing)) throw no
        return bundles
      },
    },
  })
  let c = client(srv)
  c.wire.subscribe('.recipe.course=dinner', 'dinners')
  c.graph.apply([dal()])
  await c.idle()
  c.graph.apply([{ entity: { eid: 'r1' }, pointing: { x: 3 } }])
  await c.idle()
  c.wire.close()
  return c
}
let denied = await unheard(
  Object.assign(new Error('sign in to point'), {
    name: 'Denied',
    need: 'editor',
  }),
)
let unfit = await unheard(new Refused('no such finger'))

test('a relayed value the writer may not say is a refusal, and stays here', () => {
  assertEquals(denied.trouble, [{
    sent: [],
    refused: { error: 'Denied', message: 'sign in to point', need: 'editor' },
    reverted: false,
  }])
  assertEquals(comp(at(denied.graph, 'r1'), 'pointing'), { x: 3 })
})

test('a relayed value refused for what it says is an error', () => {
  assertEquals(unfit.trouble.map((t) => (t.error as Error)?.name), ['Refused'])
  assertEquals(unfit.trouble[0].refused, undefined)
})

test("a peer's value goes with its connection", async () => {
  let { a, b, finger, point } = await pointing()
  await point({ x: 3, y: 9 })
  a.socket()!.close()
  await b.idle()
  assertEquals(finger(), {})
  a.wire.close()
  b.wire.close()
})

test('a late subscriber hears what is already being said', async () => {
  let { srv, a, b, point } = await pointing()
  await point({ x: 3, y: 9 })
  let c = client(srv)
  c.wire.subscribe('.recipe.course=dinner', 'dinners')
  await c.idle()
  assertEquals(comp(at(c.graph, 'r1'), 'pointing'), { x: 3, y: 9 })
  for (let x of [a, b, c]) x.wire.close()
})

test('a reconnect clears a value that stopped while it was away', async () => {
  let { a, b, finger, point } = await pointing()
  await point({ x: 3, y: 9 })
  b.socket()!.close() // deaf: the clearing below never reaches it
  a.socket()!.close()
  assertEquals(finger(), { x: 3, y: 9 })
  b.fire()
  await b.idle()
  assertEquals(finger(), {})
  a.wire.close()
  b.wire.close()
})

test('a reconnect keeps what this page is saying, and the others hear it again', async () => {
  let { a, b, finger, point } = await pointing()
  await point({ x: 3, y: 9 })
  a.socket()!.close()
  a.fire()
  await a.idle()
  await b.idle()
  assertEquals(comp(at(a.graph, 'r1'), 'pointing'), { x: 3, y: 9 })
  assertEquals(finger(), { x: 3, y: 9 })
  a.wire.close()
  b.wire.close()
})

// `a` scrolling through the recipe `b` is watching: `reading` is paced at
// 100ms. `said()` counts the relay messages `a` has sent, and `heard()` is
// where `b` last heard `a` was.
let reading = async () => {
  let { a, b } = await pointing()
  let read = (n: number | null) =>
    a.graph.apply([{
      entity: { eid: 'r1' },
      reading: n == null ? null : { line: n },
    }])
  let said = () =>
    a.socket()!.sent.filter((m) => (m as { relay?: unknown }).relay).length
  let heard = async () => {
    await a.idle()
    await b.idle()
    return comp(at(b.graph, 'r1'), 'reading')
  }
  let done = () => [a, b].forEach((x) => x.wire.close())
  return { a, read, said, heard, done }
}

test('a paced value is sent about once a pace, and the last always arrives', async () => {
  let { a, read, said, heard, done } = await reading()
  for (let n = 0; n < 60; n++) {
    read(n)
    assertEquals(comp(at(a.graph, 'r1'), 'reading'), { line: n }) // here, at once
    a.pass(1000 / 60)
  }
  a.pass(100)
  assert(said() >= 10 && said() <= 11, `${said()} sent in a second at 100ms`)
  assertEquals(await heard(), { line: 59 }) // stopped, and heard there
  done()
})

test('a clear is sent at once, and what it cleared never follows', async () => {
  let { a, read, said, heard, done } = await reading()
  read(1)
  read(2) // inside the pace: waiting
  assertEquals(await heard(), { line: 1 })
  read(null)
  assertEquals(await heard(), {})
  let sent = said()
  a.pass(1000)
  assertEquals([said(), await heard()], [sent, {}])
  done()
})

// Explicit submission of an already selected answer is also a public write seam.
let submitted = client(server())
let submittedAnswer = await submitted.wire.submit([dal()])
test('submit returns the authoritative selected bundles', () => {
  assertEquals(submittedAnswer[0].entity.eid, 'r1')
  assertEquals(comp(submittedAnswer[0], 'recipe').serves, 4)
  submitted.wire.close()
})

for (let status of [500, 403]) {
  test(`same-key resubmission after HTTP ${status}`, async () => {
    let keys: (string | null)[] = []
    let wire = sync(boxGraph(true), {
      url: 'http://box.test',
      fetch: async (request) => {
        keys.push(request.headers.get('idempotency-key'))
        if (keys.length > 1) return Response.json(await request.json())
        return Response.json({
          error: status == 500 ? 'Error' : 'Denied',
          message: status == 500 ? 'disk I/O error' : 'not a writer',
        }, { status })
      },
      report: () => {},
    })
    let key = 'outbox:mark', write = [dal()]
    let submit = () => wire.submit(write, key)
    try {
      await assertRejects(submit, WriteRefused)
      assertEquals(keys, [key])
      if (status == 500) {
        assertEquals(await submit(), write)
        assertEquals(keys, [key, key])
      } else {
        await assertRejects(submit, Error, 'not a writer')
        assertEquals(keys, [key])
      }
    } finally {
      wire.close()
    }
  })
}
