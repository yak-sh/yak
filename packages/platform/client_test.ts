import { stub } from '@std/testing/mock'
import { clockReply, type Frame, receive, subscriptions } from '@yaks/api'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { editPlanner } from '@yaks/client/edit-query'
import { parseHTML } from 'linkedom'
import { morph, store } from './client.js'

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
    history.subscribe('.doc', () => {})
    archive.subscribe('.doc', () => {})
    equal(seen, [
      ['/history/~token/api/vocab.json', '2'],
      ['/archive/~token/api/vocab.json', null],
      ['/history/~token/api/ws', '2'],
      ['/history/~token/api/query', '2'],
      ['/archive/~token/api/ws', null],
      ['/archive/~token/api/query', null],
    ])
  } finally {
    history.close()
    archive.close()
    if (prior) Object.defineProperty(globalThis, 'document', prior)
    else Reflect.deleteProperty(globalThis, 'document')
  }
})

test('public apply retains and retries a preview edit when IndexedDB is denied', async () => {
  let time = clock()
  let bundle = { entity: { eid: '$note' }, doc: { body: 'Draft edit' } }
  let receipt = { ok: true, aliases: { $note: 'note' }, bundles: [] }
  let sends: { key: string | null; body: unknown }[] = []
  using _fetch = stub(globalThis, 'fetch', (url, init) => {
    if (String(url).endsWith('/vocab.json')) {
      return Promise.resolve(Response.json([]))
    }
    if (String(url).endsWith('/who')) {
      return Promise.resolve(Response.json({ person: 'jo', writes: true }))
    }
    equal(String(url), 'https://preview.test/draft/_preview/ticket/api/apply')
    sends.push({
      key: new Headers(init?.headers).get('idempotency-key'),
      body: JSON.parse(String(init?.body)),
    })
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
    await throws(() => page.apply(bundle), 'Offline')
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
    equal(await page.apply(bundle), receipt)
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
    equal(opened, ['https://photo.test/holiday/api/_uploads.js'])
    equal(requests.length, 1)
    equal(requests[0].url, 'https://photo.test/holiday/api/blob')
    equal(requests[0].headers.get('x-yak-upload-owner'), 'photographer')
  } finally {
    app.close()
  }
})

test('the watched row paints while its optional query planner loads', async () => {
  let module = Promise.withResolvers<{ editPlanner: typeof editPlanner }>()
  let wire = Promise.withResolvers<Response>()
  let asked = Promise.withResolvers<void>()
  let time = clock()
  let loads: string[] = []
  let calls: string[] = []
  let before = { entity: { eid: 'note' }, doc: { title: 'Before' } }
  let after = { ...before, doc: { title: 'After' } }
  let page = store(new URL('https://edits.test/notes/api/'), {
    clock: time,
    events: new EventTarget(),
    connect: () =>
      Object.assign(new EventTarget(), {
        close() {},
        readyState: 0,
      }) as WebSocket,
    loadEdits: (url) => {
      loads.push(url.pathname)
      return module.promise
    },
    fetch: (url, init) => {
      let door = url.pathname.split('/').at(-1)!
      calls.push(door)
      if (door == 'who') {
        return Promise.resolve(Response.json({
          person: 'writer',
          writeOwner: true,
        }))
      }
      if (door == 'query') return Promise.resolve(Response.json([before]))
      if (door == 'vocab.json') return Promise.resolve(Response.json([]))
      equal([door, url.searchParams.get('owned')], ['apply', '1'])
      equal(new Headers(init?.headers).get('x-yak-write-owner'), 'writer')
      asked.resolve()
      return wire.promise
    },
  })
  try {
    let values: unknown
    let watching = page.subscribe('.doc', (rows) => values = rows)
    await page.outbox.ready
    await watching.ready
    equal(loads, [])
    let edit = page.edit(after)
    equal(values, [after])
    equal(loads, ['/notes/api/_edit-query.js'])
    await asked.promise
    equal(calls.filter((door) => door == 'who'), ['who'])
    module.resolve({ editPlanner })
    await page.prepareEdits()
    wire.resolve(Response.json({ ok: true, aliases: {}, bundles: [after] }))
    await edit.confirmed
    equal(values, [after])
  } finally {
    page.close()
  }
})
