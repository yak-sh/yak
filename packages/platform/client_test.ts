import { stub } from '@std/testing/mock'
import { IDBFactory } from 'fake-indexeddb'
import {
  api,
  attach,
  clockReply,
  type Frame,
  receive,
  subscriptions,
} from '@yaks/api'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, lend, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { parseHTML } from 'linkedom'
import { pair } from '../sync/testing.ts'
import * as engine from '@yaks/platform/_client-replica'
import { appClient } from '@yaks/platform/app-client'
import { appOutbox } from '@yaks/platform/app-outbox'
import { wordsOf } from '@yaks/platform/client-words'
import { modelFamilies, morph, store } from '@yaks/platform/client'

test('a sandboxed page can recover its outbox without asking who is signed in', async () => {
  let globals = { origin: 'null', indexedDB: {} }
  let saved = Object.keys(globals).map((key) =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
  )
  try {
    for (let [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value })
    }
    let outbox = appOutbox(
      'https://preview.test/draft/api/',
      () => Promise.reject(new Error('Opaque pages have no saved writes')),
    )
    equal(await outbox.load(), [])
  } finally {
    for (let [key, previous] of saved) {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('a queued write survives a reload, and an empty store asks nobody who', async () => {
  let before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  let disk = new IDBFactory()
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: disk,
  })
  let asked = 0
  let who = () => {
    asked++
    return Promise.resolve('person')
  }
  let url = 'https://app.test/notes/api/'
  try {
    let empty = appOutbox(url, who)
    equal(await empty.load(), [])
    equal(asked, 0)
    equal(await indexedDB.databases(), [])
    let entity = { entity: { eid: mint() } }
    await empty.put({ key: 'one', sent: [entity], state: 'pending', at: 1 })
    empty.close?.()

    let next = appOutbox(url, who)
    equal((await next.load()).map((row) => row.sent), [[entity]])
    next.close?.()

    // A browser that lists databases but opens none still takes the write.
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        databases: () => Promise.resolve([]),
        open: () => {
          throw new DOMException('denied', 'SecurityError')
        },
      },
    })
    let shut = appOutbox(url, who)
    equal(await shut.load(), [])
    await shut.put({ key: 'two', sent: [entity], state: 'pending', at: 2 })
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: disk,
    })

    // Another app's writes are not this one's to ask about.
    asked = 0
    let other = appOutbox('https://app.test/tasks/api/', who)
    equal(await other.load(), [])
    equal(asked, 0)
    other.close?.()
  } finally {
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})

test('a page subscription uses the Store window and its cursor despite other cached rows', async () => {
  let vocab = loadVocab({
    $defs: {
      kinship: { component: true, properties: { rank: { type: 'number' } } },
    },
  })
  let g = graph({ vocab, storage: ram(vocab) })
  let input = Array.from({ length: 130 }, (_, rank) => ({
    entity: { eid: mint() },
    kinship: { rank },
  }))
  await g.apply(input)
  let time = clock()
  let live = subscriptions(g)
  let door = api({ graph: g, subs: live })
  let read = async (q: string): Promise<Bundle[]> =>
    await (await door(
      new Request(`https://archive.test/query?q=${encodeURIComponent(q)}`),
    )).json()
  let { client, server } = pair()
  server.emit('open')
  client.emit('open')
  attach(live, server, (fn, ms) => time.after(ms, fn), time.now)
  let page = appClient({
    url: 'https://archive.test/api/',
    clock: time,
    connect: () => client,
    fetch: () => Promise.reject(new Error('Unexpected request')),
    read,
    line: (q) => q,
    vocabulary: () => Promise.resolve(wordsOf(vocab.docs)),
    identity: () => Promise.resolve(null),
    send: () => Promise.reject(new Error('Unexpected write')),
    recover: false,
    engine: () => Promise.resolve(engine),
  })
  let ids = (rows: Bundle[]) => rows.map((row) => row.entity.eid)
  let watched = async (
    q: string,
    n: number,
    draw = (_rows: Bundle[]) => {},
  ) => {
    let off = page.subscribe(q, (rows) => draw(rows as Bundle[]))
    let result = ids(await off.ready as Bundle[])
    equal(result.length, n)
    equal(result, ids(await read(q)))
    return result
  }
  try {
    await page.prepareEdits()
    let q = '.kinship&.limit=128'
    // Another subscription can load an old row after most of the window.
    await watched('.kinship.rank>2', 127)
    await watched(`.entity.eid=${input[0].entity.eid}&.kinship`, 1)
    let latest: Bundle[] = []
    let initial = await watched(q, 128, (rows) => latest = rows)
    let rest = await watched(`${q}&.after=${initial.at(-1)}`, 2)
    equal(new Set([...initial, ...rest]).size, input.length)
    await watched(`${q}&.after=${rest.at(-1)}`, 0)

    let newer = { entity: { eid: mint() }, kinship: { rank: 130 } }
    await g.apply([newer])
    equal(ids(latest), ids(await read(q)))
    await g.apply([{ entity: newer.entity, $delete: true }])
    equal(ids(latest), initial)
  } finally {
    page.close()
    live.stop()
  }
})

test('a page projection carries what its paths reach, cut to what it names', async () => {
  let text = { type: 'string' } as const
  let vocab = loadVocab({
    $defs: {
      land: { component: true, properties: { name: text, mood: text } },
      song: {
        component: true,
        properties: { theme: text, land: { type: 'string', ref: 'entity' } },
      },
      take: {
        component: true,
        properties: { of: { type: 'string', ref: 'entity' }, note: text },
      },
    },
  })
  let g = graph({ vocab, storage: ram(vocab) })
  let land = { eid: mint() }, song = { eid: mint() }, take = { eid: mint() }
  await g.apply([
    { entity: land, land: { name: 'mossvale', mood: 'warm' } },
    { entity: song, song: { theme: 'welcome', land: land.eid } },
    { entity: take, take: { of: song.eid, note: 'first' } },
  ])
  let time = clock()
  let live = subscriptions(g)
  let door = api({ graph: g, subs: live })
  let { client, server } = pair()
  server.emit('open')
  client.emit('open')
  attach(live, server, (fn, ms) => time.after(ms, fn), time.now)
  let page = appClient({
    url: 'https://archive.test/api/',
    clock: time,
    connect: () => client,
    fetch: () => Promise.reject(new Error('Unexpected request')),
    read: async (q) =>
      await (await door(
        new Request(`https://archive.test/query?q=${encodeURIComponent(q)}`),
      )).json(),
    line: (q) => q,
    vocabulary: () => Promise.resolve(wordsOf(vocab.docs)),
    identity: () => Promise.resolve(null),
    send: () => Promise.reject(new Error('Unexpected write')),
    recover: false,
    engine: () => Promise.resolve(engine),
  })
  let bare = (rows: Bundle[]) => rows.map(({ kind: _, $was: _was, ...b }) => b)
  try {
    await page.prepareEdits()
    // Another watch holds the reached land whole.
    await page.subscribe('.land', () => {}).ready
    let latest: Bundle[] = []
    await page.subscribe(
      '.take&.fields=take.of,take.of.song.theme,take.of.song.land.land.name',
      (rows) => latest = rows as Bundle[],
    ).ready
    let shown = (theme: string) => [
      { entity: take, take: { of: song.eid } },
      // The reference a path crosses rides along, so the rows can be joined.
      { entity: song, song: { theme, land: land.eid } },
      { entity: land, land: { name: 'mossvale' } },
    ]
    let sorted = (rows: Bundle[]) =>
      rows.toSorted((a, b) => a.entity.eid < b.entity.eid ? -1 : 1)
    equal(sorted(bare(latest)), sorted(shown('welcome')))
    await g.apply([{ entity: song, song: { theme: 'return' } }])
    equal(sorted(bare(latest)), sorted(shown('return')))
  } finally {
    page.close()
    live.stop()
  }
})

test('a page paces Store reads and still shares identical queries', async () => {
  let requested: string[] = []
  let responses = new Map<string, PromiseWithResolvers<Response>>()
  let fifth = Promise.withResolvers<void>()
  let page = store(new URL('https://archive.test/api/'), {
    clock: clock(),
    events: new EventTarget(),
    fetch: (url: URL) => {
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(Response.json({ person: 'reader' }))
      }
      let query = url.search.slice(1)
      requested.push(query)
      let answer = Promise.withResolvers<Response>()
      responses.set(query, answer)
      if (query === '.fifth') fifth.resolve()
      return answer.promise
    },
  })
  let first = page.query('.first')
  let second = page.query('.second')
  let third = page.query('.third')
  let fourth = page.query('.fourth')
  let sameFourth = page.query('.fourth')
  let last = page.query('.fifth')
  let reads = Promise.allSettled([
    first,
    second,
    third,
    fourth,
    sameFourth,
    last,
  ])
  try {
    equal(requested, ['.first', '.second', '.third'])
    equal((await page.me()).person, 'reader')
    responses.get('.second')!.resolve(Response.json({ message: 'bad query' }, {
      status: 400,
    }))
    await throws(() => second, 'bad query')
    equal(requested, ['.first', '.second', '.third', '.fourth'])
    responses.get('.fourth')!.resolve(Response.json([4]))
    await fifth.promise
    equal(await Promise.all([fourth, sameFourth]), [[4], [4]])
    for (let query of ['.first', '.third', '.fifth']) {
      responses.get(query)!.resolve(Response.json([]))
    }
    equal((await reads).map((result) => result.status), [
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ])
  } finally {
    page.close()
  }
})

test('a read the door timed out is asked again while the store starts, and thrown as filed once its time runs out', async () => {
  let time = clock()
  let late = () =>
    Response.json({
      error: {
        code: 'refused',
        message: 'The Store is taking longer than usual. Try again shortly.',
        name: 'StoreTimeout',
      },
    }, { status: 504, headers: { 'x-yak-filed': '1' } })
  let replies = new Map([['.starting', [late, late]], ['.stuck', []]])
  let asked: string[] = []
  let page = store(new URL('https://late.test/api/'), {
    clock: time,
    events: new EventTarget(),
    fetch: (url: URL) => {
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(Response.json({ person: 'reader' }))
      }
      let query = url.search.slice(1)
      asked.push(query)
      let next = replies.get(query)!.shift()
      return Promise.resolve(
        next?.() ?? (query == '.starting' ? Response.json([1]) : late()),
      )
    },
  })
  try {
    let starting = page.query('.starting')
    let said: unknown
    let stuck = page.query('.stuck').then(
      () => said = 'answered',
      (e) => said = [e.message, e.filed],
    )
    for (let s = 0; said == null && s < 300; s++) await time.advance(1000)
    equal(await starting, [1])
    equal(await stuck, [
      'The Store is taking longer than usual. Try again shortly.',
      true,
    ])
    equal(asked.filter((q) => q == '.starting').length, 3)
    equal(asked.filter((q) => q == '.stuck').length, 8)
  } finally {
    page.close()
  }
})

test('a closed store stops the reads it was asking again, and leaves no wait set', async () => {
  let time = clock()
  let asked = 0
  let page = store(new URL('https://closing.test/api/'), {
    clock: time,
    events: new EventTarget(),
    fetch: (url: URL) => {
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(Response.json({ person: 'reader' }))
      }
      asked++
      return Promise.reject(new TypeError('Failed to fetch'))
    },
  })
  let read = page.query('.down').catch((e) => e.message)
  await time.advance(1000)
  let before = asked
  page.close()
  equal(await read, 'client is closed')
  await time.advance(60_000)
  equal([asked, time.pending()], [before, 0])
})

test('a cold watch paints its fill before the replica and hands off without a redraw', async () => {
  let rows = [{ entity: { eid: mint() }, recipe: { title: 'Dal' } }]
  let clockAt = clock()
  let painted = Promise.withResolvers<void>()
  let frame = Promise.withResolvers<void>()
  let reads = 0, loads = 0
  let page = appClient({
    url: 'https://cold.test/recipes/api/',
    clock: clockAt,
    connect: () =>
      Object.assign(new EventTarget(), {
        readyState: 0,
        close() {},
      }) as unknown as WebSocket,
    fetch: () => Promise.reject(new Error('Unexpected request')),
    read: () => {
      reads++
      return Promise.resolve(rows)
    },
    line: (query) => query,
    vocabulary: () =>
      Promise.resolve(wordsOf([{
        $defs: {
          recipe: {
            component: true,
            properties: { title: { type: 'string' } },
          },
          note: {
            component: true,
            sync: 'none',
            properties: { body: { type: 'string' } },
          },
          cursor: {
            component: true,
            sync: 'peers',
            durable: 'connection',
            properties: { x: { type: 'number' } },
          },
        },
      }])),
    identity: () => Promise.resolve(null),
    send: () => Promise.reject(new Error('Unexpected write')),
    recover: false,
    engine: () => {
      loads++
      return Promise.resolve(engine)
    },
    firstFrame: () => frame.promise,
  })
  let seen: unknown[] = []
  let off = page.subscribe('.recipe', (snapshot) => {
    seen.push(snapshot)
    painted.resolve()
  })
  let other = page.subscribe('.recipe', () => {})
  try {
    await painted.promise
    equal(seen, [rows])
    equal([reads, loads], [1, 0])
    frame.resolve()
    equal(await off.ready, rows)
    equal(await other.ready, rows)
    equal(seen, [rows])
    equal([reads, loads], [1, 1])
  } finally {
    page.close()
  }
})

test('a page uses its kept vocabulary only at its own store', async () => {
  let { document } = parseHTML(
    '<html><head><base href="https://history.test/history/~token/">' +
      '<script data-yak-at="/history/~token/" data-yak-version="2"></script>' +
      '</head><body></body></html>',
  )
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: document,
  })
  let seen: [string, string | null][] = []
  let options = {
    events: new EventTarget(),
    fetch: (url: URL, init?: RequestInit) => {
      seen.push([url.pathname, new Headers(init?.headers).get('x-yak-version')])
      return Promise.resolve(Response.json([]))
    },
    connect: (url: URL) => {
      seen.push([url.pathname, url.searchParams.get('version')])
      return Object.assign(new EventTarget(), {
        readyState: 0,
        close() {},
      }) as unknown as WebSocket
    },
  }
  let history = store(new URL('api/', document.baseURI), options)
  let archive = store(
    new URL('/archive/~token/api/', document.baseURI),
    options,
  )
  try {
    await history.words()
    await archive.words()
    await history.subscribe('.doc', () => {}).ready
    await archive.subscribe('.doc', () => {}).ready
    equal(
      seen.filter(([path]) => !path.endsWith('/who')).sort(),
      [
        ['/history/~token/api/vocab.json', '2'],
        ['/archive/~token/api/vocab.json', null],
        ['/history/~token/api/ws', '2'],
        ['/history/~token/api/query', '2'],
        ['/archive/~token/api/ws', null],
        ['/archive/~token/api/query', null],
      ].sort(),
    )
  } finally {
    history.close()
    archive.close()
    if (prior) Object.defineProperty(globalThis, 'document', prior)
    else Reflect.deleteProperty(globalThis, 'document')
  }
})

test('a store handed its own fetch reaches its store through that alone', async () => {
  let sockets: string[] = [], asked: string[] = []
  let back = lend('WebSocket', (url: URL) => sockets.push(url.href))
  let page = store('https://alone.test/api/', {
    events: new EventTarget(),
    fetch: (url) => {
      asked.push(url.pathname)
      return Promise.resolve(Response.json([]))
    },
  })
  try {
    equal(await page.subscribe('.doc', () => {}).ready, [])
    equal(
      [sockets, asked.filter((path) => !path.endsWith('/who')).sort()],
      [[], ['/api/query', '/api/vocab.json']],
    )
  } finally {
    page.close()
    back()
  }
})

test('public apply retains and retries a preview edit when IndexedDB is denied', async () => {
  let time = clock()
  let bundle = { entity: { eid: '$note' }, doc: { body: 'Draft edit' } }
  let receipt = {
    ok: true,
    aliases: { $note: 'note' },
    bundles: [{ entity: { eid: 'note' }, $alias: '$note' }],
  }
  let onAttempt = () => {}
  let sends: { key: string | null; body: unknown }[] = []
  using _fetch = stub(globalThis, 'fetch', (url, init) => {
    if (String(url).endsWith('/vocab.json')) {
      return Promise.resolve(Response.json([{
        $defs: {
          doc: { component: true, properties: { body: { type: 'string' } } },
        },
      }]))
    }
    if (String(url).endsWith('/who')) {
      return Promise.resolve(Response.json({ person: 'jo', writes: true }))
    }
    equal(String(url), 'https://preview.test/draft/_preview/ticket/api/apply')
    sends.push({
      key: new Headers(init?.headers).get('idempotency-key'),
      body: JSON.parse(String(init?.body)),
    })
    onAttempt()
    return sends.length === 1
      ? Promise.reject(new TypeError('Offline'))
      : Promise.resolve(Response.json(receipt))
  })
  let before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        throw new DOMException('IndexedDB access is denied', 'SecurityError')
      },
    },
  })
  let page = store('https://preview.test/draft/_preview/ticket/api/', {
    clock: time,
  })
  try {
    equal((await page.me()).writes, true)
    let writing = page.apply(bundle)
    let attempted = Promise.withResolvers<void>()
    onAttempt = attempted.resolve
    await attempted.promise
    let [pending] = page.outbox.pending()
    equal(pending.state, 'pending')
    equal(pending.sent, { entities: [bundle] })
    equal(sends, [{ key: pending.key, body: pending.sent }])

    let accepted = Promise.withResolvers<void>()
    let off = page.outbox.onPending(() => {
      if (page.outbox.pending().length === 0) accepted.resolve()
    })
    await time.advance(1000)
    await accepted.promise
    off()
    equal(sends, [sends[0], sends[0]])
    equal((await writing).aliases, receipt.aliases)
  } finally {
    page.outbox.close()
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})

test('pages relay live rows alongside stored writes, and forget them on disconnect', async () => {
  let vocab = loadVocab({
    $defs: {
      desk: {
        component: true,
        sync: 'peers',
        durable: 'connection',
        properties: { scene: { type: 'string' }, other: { type: 'string' } },
      },
      shot: { component: true, properties: { name: { type: 'string' } } },
    },
  })
  let g = graph({ vocab, storage: ram(vocab) })
  let live = subscriptions(g, {
    timer: (fn) => {
      let due = true
      queueMicrotask(() => due && fn())
      return () => void (due = false)
    },
  })
  let time = clock()
  let http: Bundle[][] = []
  using _fetch = stub(globalThis, 'fetch', async (url, init) => {
    let path = new URL(String(url)).pathname
    if (path.endsWith('/vocab.json')) return Response.json(vocab.docs)
    if (path.endsWith('/who')) return Response.json({ person: 'writer' })
    if (path.endsWith('/query')) return Response.json([])
    equal(path, '/api/apply')
    let { entities } = JSON.parse(String(init?.body))
    http.push(entities)
    let bundles = await g.apply(entities)
    let aliases = Object.fromEntries(
      bundles.flatMap((b) => b.$alias ? [[b.$alias, b.entity.eid]] : []),
    )
    return Response.json({ ok: true, aliases, bundles })
  })
  let page = () => {
    let pending = Promise.resolve()
    let opening = () => {
      let events = new EventTarget()
      let frame = (f: Frame) =>
        events.dispatchEvent(
          new MessageEvent('message', { data: JSON.stringify(f) }),
        )
      let socket = {
        readyState: 0,
        addEventListener: events.addEventListener.bind(events),
        open: () => events.dispatchEvent(new Event('open')),
        send: (wire: string) => {
          pending = pending.then(async () => {
            let send = (data: string) =>
              events.dispatchEvent(new MessageEvent('message', { data }))
            if (!clockReply({ send }, JSON.parse(wire), time.now(), time.now)) {
              await receive(live, frame, wire)
            }
          })
        },
        close: () => {
          socket.readyState = 3
          pending = pending.then(async () => await live.drop(frame))
          events.dispatchEvent(new Event('close'))
        },
      }
      return socket
    }
    let latest: ReturnType<typeof opening>
    let app = store('https://desk.test/api/', {
      clock: time,
      connect: () => (latest = opening()) as unknown as WebSocket,
    })
    let socket = () => latest
    let open = async () => {
      await app.prepareEdits()
      let s = socket()
      s.readyState = 1
      s.open()
      await pending
    }
    return { app, drained: () => pending, open, socket }
  }
  let writer = page(), reader = page(), late = page()
  let showing = (app: typeof writer.app, filter: string) => {
    let view: Bundle[] = []
    let stop = app.subscribe(filter, (rows: Bundle[]) => view = rows)
    return { read: () => view.map((b) => b.desk), stop }
  }
  let own = showing(writer.app, '.desk')
  let remote = showing(reader.app, '.desk')
  let projected = showing(reader.app, '.shot&.fields=desk.scene')
  await reader.open()
  try {
    let mixed = await writer.app.apply({
      entity: { eid: '$desk' },
      desk: { scene: 'Opening', other: 'unchanged' },
      shot: { name: 'Camera' },
    })
    let eid = mixed.aliases.$desk
    equal(http, [[{ entity: { eid: '$desk' }, shot: { name: 'Camera' } }]])
    equal(mixed.bundles[0].desk, { scene: 'Opening', other: 'unchanged' })
    await writer.open()
    equal(own.read(), [{ scene: 'Opening', other: 'unchanged' }])
    equal(remote.read(), own.read())
    equal(projected.read(), [{ scene: 'Opening' }])

    await writer.app.apply({ entity: { eid }, desk: { scene: 'Wide' } })
    await writer.drained()
    equal(own.read(), [{ scene: 'Wide', other: 'unchanged' }])
    equal(remote.read(), own.read())
    equal(projected.read(), [{ scene: 'Wide' }])

    let joined = showing(late.app, '.desk')
    await late.open()
    equal(joined.read(), own.read())
    equal(await g.read('.desk'), [])
    equal(http.length, 1)

    writer.socket().close()
    await writer.drained()
    equal(remote.read(), [])
    equal(joined.read(), [])
    equal((await g.read('.shot'))[0].shot, { name: 'Camera' })

    await time.advance(1000)
    await writer.open()
    equal(remote.read(), [{ scene: 'Wide', other: 'unchanged' }])
    await writer.app.apply({ entity: { eid }, desk: null })
    await writer.drained()
    equal(remote.read(), [])
    equal(own.read(), [])
    joined.stop()
  } finally {
    for (let peer of [writer, reader, late]) {
      peer.app.close()
    }
    own.stop()
    remote.stop()
    projected.stop()
  }
})

test('a store says its words merged by component, asked once', async () => {
  let asked = 0
  using _fetch = stub(globalThis, 'fetch', (url) => {
    equal(String(url), 'https://shop.test/shop/api/vocab.json')
    asked++
    return Promise.resolve(Response.json([
      { $defs: { order: { properties: { email: { type: 'string' } } } } },
      { $defs: { order: { properties: { status: { type: 'string' } } } } },
    ]))
  })
  let shop = store('https://shop.test/shop/api/')
  equal(Object.keys((await shop.words()).order.properties), ['email', 'status'])
  await shop.words()
  equal(asked, 1)
})

test('a store posts to its payment doors as JSON and throws a refusal', async () => {
  let sent: [string, string | undefined, unknown][] = []
  using _fetch = stub(globalThis, 'fetch', (url, init) => {
    sent.push([
      String(url),
      init?.method,
      init?.body && JSON.parse(String(init.body)),
    ])
    return Promise.resolve(
      String(url).endsWith('/refunds')
        ? Response.json({ refund: 'r1', status: 'requested' }, { status: 202 })
        : Response.json(
          { error: { code: 'not_an_editor', message: 'Editors only' } },
          { status: 403 },
        ),
    )
  })
  let shop = store('https://shop.test/shop/api/')
  equal(await shop.pay('refunds', { request: 'r1', order: 'o1' }), {
    refund: 'r1',
    status: 'requested',
  })
  await throws(() => shop.pay('/refunds/r1'), 'Editors only')
  equal(sent, [
    ['https://shop.test/shop/api/pay/refunds', 'POST', {
      request: 'r1',
      order: 'o1',
    }],
    ['https://shop.test/shop/api/pay/refunds/r1', undefined, undefined],
  ])
})

test("a store's friends are read and invited through its own doors", async () => {
  let posted: unknown[] = []
  using _fetch = stub(globalThis, 'fetch', (url, init) => {
    let { pathname, search } = new URL(String(url))
    if (pathname.endsWith('/vocab.json')) {
      return Promise.resolve(Response.json([]))
    }
    if (pathname.endsWith('/who')) {
      return Promise.resolve(Response.json({ person: 'jo' }))
    }
    if (pathname.endsWith('/apply')) {
      posted.push(JSON.parse(String(init?.body)).entities)
      return Promise.resolve(
        Response.json({ ok: true, aliases: {}, bundles: [] }),
      )
    }
    return Promise.resolve(Response.json(
      search == '?.app_friends'
        ? [{
          entity: { eid: 'jo' },
          app_friends: { signed_in: true, allowed: true },
        }]
        : [
          {
            entity: { eid: 'p1' },
            app_friend: { name: 'Wren', presence: 'away' },
          },
          {
            entity: { eid: 'p2' },
            app_friend: { name: 'Tam', presence: 'online' },
          },
        ],
    ))
  })
  let game = store('https://game.test/play/api/')
  try {
    let shown = await game.friends.list()
    equal(shown.kind == 'friends' && shown.friends.map((f) => f.person), [
      'p2',
      'p1',
    ])
    await game.friends.invite('p2', '?room=r1', 'e1')
    equal(posted, [[{
      entity: { eid: 'e1' },
      friend_invite: { to: 'p2', path: '?room=r1' },
    }]])
  } finally {
    game.outbox.close()
  }
})

test('morph draws rows in place: a playing video and an opened fold stay', () => {
  let { document } = parseHTML('<main></main>')
  let main = document.querySelector('main')!
  let page = (stage: string) =>
    `<p>${stage}</p><video src="film.mp4"></video><details><summary>Steps</summary></details>`
  morph(main, page('Filming'))
  let video = main.querySelector('video')
  main.querySelector('details')!.setAttribute('open', '')
  morph(main, page('Finished'))
  equal(
    [
      main.querySelector('p')?.textContent,
      main.querySelector('video') == video,
      main.querySelector('details')?.hasAttribute('open'),
    ],
    ['Finished', true, true],
  )
})

test('the store loads its uploads on demand and binds them to the app and owner', async () => {
  let opened: string[] = []
  let requests: Request[] = []
  let calls = Promise.withResolvers<void>()
  let app = store('https://photo.test/holiday/api/', {
    fetch: (url, init) => {
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(Response.json({ person: 'photographer' }))
      }
      requests.push(new Request(url, init))
      return Promise.resolve(Response.json({}))
    },
    loadUploads: (url) => {
      opened.push(url.href)
      return Promise.resolve({
        unsent: () => Promise.resolve([]),
        uploads: (options) => {
          void (async () => {
            let scope = typeof options.scope == 'function'
              ? await options.scope(new AbortController().signal)
              : options.scope
            equal(JSON.parse(scope), [
              'https://photo.test/holiday/api/',
              'photographer',
            ])
            await options.ask('blob', {
              method: 'POST',
              body: new Blob(['photo']),
            })
          })().then(calls.resolve, calls.reject)
          return {
            close: () => {},
          } as import('@yaks/client/uploads').UploadQueue
        },
      })
    },
  })
  try {
    equal(opened, [])
    let [first, second] = await Promise.all([app.uploads(), app.uploads()])
    equal(first === second, true)
    await calls.promise
    equal(opened, ['https://photo.test/holiday/api/_client-blobs.js'])
    equal(requests.length, 1)
    equal(requests[0].url, 'https://photo.test/holiday/api/blob')
    equal(requests[0].headers.get('x-yak-upload-owner'), 'photographer')
  } finally {
    app.close()
  }
})

test('the app client sends a selected model family or a pinned version to the store', async () => {
  let requested: string[] = []
  let page = store(new URL('https://writing.test/journal/api/'), {
    clock: clock(),
    events: new EventTarget(),
    fetch: async (url, init) => {
      if (url.pathname.endsWith('/who')) {
        return Response.json({ person: 'writer', writeOwner: true })
      }
      if (url.pathname.endsWith('/vocab.json')) {
        return Response.json([{
          $defs: {
            model: { component: true, properties: {} },
            using: {
              component: true,
              properties: { model: { type: 'string', ref: 'model' } },
            },
          },
        }])
      }
      equal(url.pathname, '/journal/api/apply')
      let { entities } = await new Request(url, init).json() as {
        entities: { using: { model: string } }[]
      }
      requested.push(...entities.map(({ using }) => using.model))
      return Response.json({ ok: true, aliases: {}, bundles: entities })
    },
  })
  try {
    let family = modelFamilies.find((name) => name == 'astra')
    for (let model of [family, 'gpt-6.3-astra']) {
      await page.apply({ entity: { eid: mint() }, using: { model } })
    }
    equal(requested, ['astra', 'gpt-6.3-astra'])
  } finally {
    page.close()
  }
})

test('apply paints a local write before the receipt and preserves a refusal', async () => {
  let wire = Promise.withResolvers<Response>()
  let asked = Promise.withResolvers<void>()
  let before = { entity: { eid: 'note' }, doc: { title: 'Before' } }
  let after = { ...before, doc: { title: 'After' } }
  let page = store(new URL('https://edits.test/notes/api/'), {
    clock: clock(),
    events: new EventTarget(),
    connect: () =>
      Object.assign(new EventTarget(), {
        close() {},
        readyState: 0,
      }) as WebSocket,
    fetch: (url, init) => {
      let door = url.pathname.split('/').at(-1)!
      if (door === 'who') {
        return Promise.resolve(
          Response.json({ person: 'writer', writeOwner: true }),
        )
      }
      if (door === 'query') return Promise.resolve(Response.json([before]))
      if (door === 'vocab.json') {
        return Promise.resolve(Response.json([{
          $defs: {
            doc: {
              component: true,
              required: ['title'],
              properties: { title: { type: 'string' } },
            },
          },
        }]))
      }
      equal([door, url.searchParams.get('owned')], ['apply', '1'])
      equal(new Headers(init?.headers).get('x-yak-write-owner'), 'writer')
      asked.resolve()
      return wire.promise
    },
  })
  try {
    let watching = page.watch('.doc')
    await watching.first
    let editing = page.apply(after)
    equal(watching.value[0].doc, after.doc)
    equal((await page.query('.doc'))[0].doc, after.doc)
    await asked.promise
    wire.resolve(
      Response.json({ error: 'Refused', message: 'Duplicate title' }, {
        status: 400,
      }),
    )
    await throws(() => editing, 'Duplicate title')
    equal(watching.value[0].doc, before.doc)
    equal(page.issue('note'), 'Duplicate title')
    equal(page.outbox.pending()[0].sent.entities, [after])
  } finally {
    page.close()
  }
})

test('refusing two queued writes to one field keeps the newer value until its own refusal', async () => {
  let answers = [
    Promise.withResolvers<Response>(),
    Promise.withResolvers<Response>(),
  ]
  let first = Promise.withResolvers<void>()
  let second = Promise.withResolvers<void>()
  let original = { entity: { eid: 'record' }, doc: { title: 'Original' } }
  let page = store('https://ordered.test/api/', {
    events: new EventTarget(),
    connect: () =>
      Object.assign(new EventTarget(), {
        close() {},
        readyState: 0,
      }) as WebSocket,
    fetch: (url) => {
      if (url.pathname.endsWith('/vocab.json')) {
        return Promise.resolve(Response.json([{
          $defs: {
            doc: { component: true, properties: { title: { type: 'string' } } },
          },
        }]))
      }
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(
          Response.json({ person: 'writer', writeOwner: true }),
        )
      }
      if (url.pathname.endsWith('/query')) {
        return Promise.resolve(Response.json([original]))
      }
      ;(answers.length === 2 ? first : second).resolve()
      return answers.shift()!.promise
    },
  })
  try {
    let [one, two] = answers
    let watch = page.watch('.doc')
    await watch.first
    let turn = (title: string) => page.apply({ ...original, doc: { title } })
    let older = turn('Earlier')
    let newer = turn('Later')
    let no = (message: string) =>
      Response.json({ error: 'Refused', message }, { status: 400 })
    await first.promise
    one.resolve(no('Earlier refused'))
    await throws(() => older, 'Earlier refused')
    equal(watch.value[0].doc, { title: 'Later' })
    await second.promise
    two.resolve(no('Later refused'))
    await throws(() => newer, 'Later refused')
    equal(watch.value[0].doc, original.doc)
  } finally {
    page.close()
  }
})

test('transient answers stay pending with one key until acceptance', async () => {
  let time = clock()
  let replies: (() => Response | Promise<Response>)[] = [
    () => Promise.reject(new TypeError('Offline')),
    () => Response.json({}, { status: 202 }),
    () =>
      Response.json({ error: 'Busy', message: 'Restarting' }, { status: 503 }),
    () =>
      Response.json({ error: 'Paced', message: 'Overloaded' }, { status: 429 }),
    () => new Response('Bad gateway', { status: 502 }),
    () => Response.json({ error: 'Timeout' }, { status: 408 }),
    () => new Response('{', { status: 200 }),
  ]
  let change = { entity: { eid: 'note' }, doc: { title: 'Saved' } }
  let attempts: (string | null)[] = []
  let armed = Promise.withResolvers<number>()
  let page = store('https://retries.test/api/', {
    clock: {
      ...time,
      after: (ms, fn) => {
        armed.resolve(ms)
        return time.after(ms, fn)
      },
    },
    events: new EventTarget(),
    fetch: (url, init) => {
      if (url.pathname.endsWith('/vocab.json')) {
        return Promise.resolve(Response.json([{
          $defs: {
            doc: { component: true, properties: { title: { type: 'string' } } },
          },
        }]))
      }
      if (url.pathname.endsWith('/who')) {
        return Promise.resolve(
          Response.json({ person: 'writer', writeOwner: true }),
        )
      }
      let key = new Headers(init?.headers).get('idempotency-key')
      attempts.push(key)
      return Promise.resolve(
        replies.shift()?.() ?? Response.json({
          ok: true,
          aliases: {},
          bundles: [change],
        }),
      )
    },
  })
  try {
    await page.outbox.ready
    await throws(
      () => page.apply({ ...change, doc: { missing: 42 } }),
      'missing',
    )
    equal(attempts, [])
    equal(page.outbox.pending()[0].sent.entities[0].doc, { missing: 42 })
    await page.outbox.forget(page.outbox.pending()[0].key)
    let writing = page.apply(change)
    for (let delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      equal(await armed.promise, delay)
      armed = Promise.withResolvers<number>()
      equal(page.outbox.pending()[0].state, 'pending')
      equal(page.issue('note'), undefined)
      await time.advance(delay)
    }
    equal((await writing).bundles, [change])
    equal(attempts.length, 8)
    equal(new Set(attempts).size, 1)
    equal(page.outbox.pending(), [])
  } finally {
    page.close()
  }
})

test('the hosted client admits opted-in schemas before changing rows or sending', async () => {
  let note = { entity: { eid: 'note' }, doc: { title: 'Soup' } }
  let page = store('https://salad.test/api/', {
    events: new EventTarget(),
    connect: () =>
      Object.assign(new EventTarget(), {
        close() {},
        readyState: 0,
      }) as WebSocket,
    fetch: (url) => {
      let path = url.pathname.split('/').at(-1)
      if (path == 'vocab.json') {
        return Promise.resolve(Response.json([{
          $defs: {
            doc: {
              component: true,
              properties: {
                title: { type: 'string', minLength: 3, validate: true },
              },
            },
          },
        }]))
      }
      if (path == 'query') return Promise.resolve(Response.json([note]))
      equal(path, 'who')
      return Promise.resolve(Response.json({ person: 'writer' }))
    },
  })
  try {
    let watching = page.watch('.doc')
    await watching.first
    await throws(
      () => page.apply({ ...note, doc: { title: 'X' } }),
      'doc.title:',
    )
    equal(watching.value[0].doc, note.doc)
  } finally {
    page.close()
  }
})
