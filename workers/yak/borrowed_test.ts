// A store whose app borrows a word from another app's store answers it
// itself, across both (graph.ts `#across`, @yaks/store/homes): a read naming it, a
// write carrying it, the words its pages load, and a page's watch of it
// (`#lending`), which the home tells of each commit (`#herald`, `/heard`),
// so neither store holds a socket to the other and both can sleep.
import { equal, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Frame } from '@yaks/api'
import type { VocabDoc } from '@yaks/vocab'
import { store } from '@yaks/store/client'
import { installPair, made } from '../../packages/workerd/testing.ts'
import { call, type Ctx } from './tools.ts'
import {
  heard as told,
  operators,
} from '../../packages/operator/testing-kernel.ts'
import { platform } from './testing.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { appStore, storeName } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { ACROSS, HEED_OPERATOR } from '@yaks/store/door'
import { KERNEL } from '@yaks/store/meta'
import { sampleAt } from '@yaks/visits/visits'
import { homesOf } from './reach.ts'
import { fetch as serve } from './apps.ts'
import { fetch as preview } from './preview.ts'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/release/app-worker-grant'

let runtime = platform(SECRET, { BUILDER: operators })
let { env } = runtime
let { dir, space } = await seeded(env)
let ctx: Ctx = { env, dir, person: ADA }
let deployed = async (slug: string, defs: Record<string, unknown>) => {
  await call(ctx, 'app_new', { space: 'ada', slug, title: slug })
  await call(ctx, 'app_files', {
    space: 'ada',
    app: slug,
    files: [
      { path: 'index.html', content: `<h1>${slug}</h1>` },
      { path: 'vocab.json', content: JSON.stringify({ $defs: defs }) },
    ],
  })
  await call(ctx, 'app_deploy', {
    space: 'ada',
    app: slug,
    message: 'Release the vocabulary example.',
  })
  return (await dir.app(space, slug))!
}
let text = { type: 'string' }
let book = { component: true, properties: { title: text } }
let shelf = await deployed('shelf', {
  book: { ...book, properties: { ...book.properties, author: text } },
})
let loans = await deployed('loans', {
  book,
  loan: { component: true, properties: { to: text } },
})
let reservations = await deployed('reservations', {
  book,
  book_reservation: { component: true, properties: { guest: text } },
})

// Ada at one app's store, as its pages' door asks it (`ACROSS`) or as a
// member of a reach is asked, alone.
let ask = (app: App, path: string, init: RequestInit = {}, across = true) =>
  appStore(env.STORE, space, app, env).consume(
    path,
    (r) => r.json(),
    init,
    { ...ADA_OWNS, ...across ? { [ACROSS]: '1' } : {} },
  )
let titles = (rows: Bundle[]) =>
  rows.map((b) => (b.book as { title: string }).title).sort()
let shelved = (title: string) =>
  ask(shelf, '/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: crypto.randomUUID() },
      book: { title },
    }]),
  })

await shelved('Dune')

test('a read naming a borrowed word is answered from its home', async () => {
  equal(titles(await ask(loans, '/query?q=.book&listing=1')), ['Dune'])
  // Alone, as a member of a reach is asked, the store knows no such word.
  equal(
    (await ask(loans, '/query?q=.book&listing=1', {}, false)).error,
    'Unknown',
  )
})

test('a page joins local and borrowed alternatives when a local property has the borrowed name', async () => {
  let roster = await deployed('roster', {
    book,
    absence: { component: true, properties: { book: text } },
  })
  await ask(roster, '/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: '$out' },
      absence: { book: 'Dune' },
    }]),
  })
  let res = await serve(
    visit('/roster/api/query?(.absence%7C.book)&.limit=200', {
      headers: { cookie: await as(ADA) },
    }),
    env,
  )
  let answer = await res.json()
  equal([res.status, res.ok ? null : answer], [200, null])
  equal(answer.length, 2)
  equal(answer.find((b: Bundle) => b.absence)?.absence, { book: 'Dune' })
  equal(answer.find((b: Bundle) => b.book)?.book, { title: 'Dune' })
})

test('a write carrying a borrowed word lands at its home', async () => {
  let applied = await ask(loans, '/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: '$kim' }, book: { title: 'Kim' }, loan: { to: 'Bo' } },
    ]),
  }) as Bundle[]
  let kim = applied.find((b) => b.$alias == '$kim')!.entity.eid
  let at = async (app: App) =>
    (await ask(app, `/query?q=.entity.eid=${kim}`, {}, false) as Bundle[])
      .flatMap((b) =>
        Object.keys(b).filter((k) => ['book', 'loan'].includes(k))
      )
  equal([await at(shelf), await at(loans)], [['book'], ['loan']])
})

test("a page's words are its store's and the ones it borrows", async () => {
  let docs = await ask(loans, '/vocab.json') as VocabDoc[]
  equal(Object.keys(docs.find((d) => d.title == 'shelf')?.$defs ?? {}), [
    'book',
  ])
  let { docs: same, keywords } = await ask(loans, '/api/vocab')
  equal([same, Array.isArray(keywords)], [docs, true])
})

test('a stylesheet-only draft loads its borrowed vocabulary and rows from their home', async () => {
  await call(ctx, 'app_files', {
    space: 'ada',
    app: reservations.slug,
    path: 'style.css',
    content: 'body { color: teal }',
  })
  let { value } = await call(ctx, 'app_preview', {
    space: 'ada',
    app: reservations.slug,
    screenshot: false,
  })
  let link = String(value!.url)
  let owner = await as(ADA)
  equal(
    await (await preview(new Request(new URL('style.css', link)), env)).text(),
    'body { color: teal }',
  )
  for (
    let [url, fetch] of [
      [visit(`/${reservations.slug}/`).url, (req: Request) => serve(req, env)],
      [link, (req: Request) => preview(req, env)],
    ] as const
  ) {
    let page = store(new URL('api/', url), {
      fetch: (input, init) => {
        let request = new Request(input, init)
        request.headers.set('cookie', owner)
        return fetch(request)
      },
    })
    try {
      await page.prepareEdits()
      let words = await page.words()
      equal(words.book.properties.author.type, 'string')
      equal(words.book_reservation.properties.guest.type, 'string')
      equal(titles(await page.query('.book.title=Dune')), ['Dune'])
    } finally {
      page.close()
    }
  }
})

// A page of `app` watching the books it borrows, as the door that let its
// socket in vouched `who`, with the app as the directory has it now: the
// next `n` answers it is sent.
let watching = async (app: App, who: Record<string, string>) => {
  let undo = installPair()
  let opened = await appStore(env.STORE, space, app, env)(
    '/ws',
    { headers: { upgrade: 'websocket' } },
    who,
  )
  await opened.body?.cancel()
  let ws = made.at(-1)![1]
  undo()
  await runtime.object(storeName(space, app)).webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.book', id: 'books' }),
  )
  let heard = async (n = 1) => {
    let said: unknown[] = []
    await until(() => {
      said.push(
        ...(ws.taken() as Frame[]).filter((f) => f.id == 'books')
          .map((f) => f.refused ? f.refused.message : titles(f.bundles ?? [])),
      )
      return said.length >= n
    })
    return said
  }
  return { ws, heard }
}

// Ada's loans page watches the books its app borrows from the shelf.
let name = storeName(space, loans)
let { ws, heard } = await watching((await dir.app(space, 'loans'))!, ADA_OWNS)

// It was answered before Kim was written, and again once she was.
test('a watch of a borrowed word is answered from its home', async () =>
  equal(await heard(2), [['Dune'], ['Dune', 'Kim']]))

test('a commit at the home reaches the page watching its word', async () => {
  await shelved('Emma')
  equal(await heard(), [['Dune', 'Emma', 'Kim']])
})

test('a home stops telling a store nobody there watches', async () => {
  await runtime.object(name).webSocketClose(ws)
  let told = await appStore(env.STORE, space, loans, env)(
    '/heard',
    { method: 'POST' },
    KERNEL,
  )
  equal(told.status, 410)
})

test('a store-scoped app keeps the homes of the words it uses out of its reach', async () => {
  let scoped = { ...loans, scope: 'store' } as App
  let found = await homesOf(
    env,
    {
      appAt: () => Promise.resolve({ space, app: scoped }),
      page: () =>
        Promise.reject(new Error('store-scoped app asked for a home')),
    },
    scoped.eid,
    { book: 'shelf' },
    ADA,
  )
  equal(found?.homes, [])
})

let UNLENT =
  ".book is borrowed from shelf, which is private, so it can't be read here now"
let access = (app: string, access: string) =>
  call(ctx, 'app_set', { space: 'ada', app, access })

let page = (headers: Record<string, string>) => ({
  read: async () =>
    (await serve(visit('/loans/api/query?q=.book', { headers }), env)).json(),
  check: async (word: Omit<Bundle, 'entity'>) => {
    let res = await serve(
      visit('/loans/api/apply?check=1', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify([{ entity: { eid: '$new' }, ...word }]),
      }),
      env,
    )
    await res.body?.cancel()
    return res.ok
  },
})

test('a grantee reads and rehearses writes with their standing at the home', async () => {
  await access('loans', 'private')
  await access('shelf', 'private')
  let person = crypto.randomUUID(), grant = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: crypto.randomUUID() },
        grant: { app: loans.eid, person, access: 'editor' },
      },
    ],
  }, KERNEL)
  let { read, check } = page({ cookie: await as(person) })
  let work = { book: { title: 'Kindred' } }
  equal((await read()).error?.message, UNLENT)
  let mixed = await serve(
    visit('/loans/api/query?(.loan%7C.book)&.limit=200', {
      headers: { cookie: await as(person) },
    }),
    env,
  )
  equal([mixed.status, (await mixed.json()).error?.message], [403, UNLENT])
  equal(await check(work), false)
  equal(await check({ loan: { to: 'Bo' } }), true)

  let grantAtHome = (access: string) =>
    dir.apply({
      entities: [{
        entity: { eid: grant },
        grant: { app: shelf.eid, person, access },
      }],
    }, KERNEL)
  await grantAtHome('viewer')
  equal(titles(await read()), ['Dune', 'Emma', 'Kim'])
  equal(await check(work), false)
  await grantAtHome('editor')
  equal(await check(work), true)
})

test('a borrowed reference walk still needs access to its home, including in an alternative', async () => {
  await dir.apply({
    entities: [{ entity: { eid: space.eid }, plan: { tier: 'plus' } }],
  }, KERNEL)
  let link = {
    component: true,
    properties: { next: { type: 'string', ref: 'chain', death: 'detach' } },
  }
  let home = await deployed('chain-home', { chain: link })
  let app = await deployed('chain-reader', {
    chain: link,
    waypoint: { component: true, properties: { label: text } },
  })
  let target = crypto.randomUUID(), source = crypto.randomUUID()
  let local = crypto.randomUUID()
  await ask(home, '/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: target }, chain: {} },
      { entity: { eid: source }, chain: { next: target } },
    ]),
  })
  await ask(app, '/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: local },
      waypoint: { label: 'Rest' },
    }]),
  })
  await access(home.slug, 'private')
  await access(app.slug, 'private')
  let person = crypto.randomUUID()
  let grant = (where: App) => ({
    entity: { eid: crypto.randomUUID() },
    grant: { app: where.eid, person, access: 'viewer' },
  })
  await dir.apply({
    entities: [{ entity: { eid: person }, person: {} }, grant(app)],
  }, KERNEL)
  let headers = { cookie: await as(person) }
  let read = async (q: string) => {
    let response = await serve(
      visit(`/chain-reader/api/query?q=${encodeURIComponent(q)}`, { headers }),
      env,
    )
    return [response.status, await response.json()] as const
  }
  let walk = `.chain.next[<=1]->${target}`
  let mixed = `(.waypoint|${walk})&.limit=200`
  for (let q of [walk, mixed]) {
    let [status, answer] = await read(q)
    equal([status, answer.error?.message], [
      403,
      ".chain is borrowed from chain-home, which is private, so it can't be read here now",
    ])
  }
  await dir.apply({ entities: [grant(home)] }, KERNEL)
  for (let [q, eids] of [[walk, [source]], [mixed, [local, source]]] as const) {
    let [status, answer] = await read(q)
    equal([
      status,
      status == 200 ? answer.map((b: Bundle) => b.entity.eid).sort() : answer,
    ], [200, [...eids].sort()])
  }
})

test("the app's worker can rehearse its own writes and has no standing at a private home", async () => {
  let app = (await dir.app(space, 'loans'))!
  let { read, check } = page({ [GRANT]: await owning(SECRET, name, app) })
  equal((await read()).error?.message, UNLENT)
  equal(await check({ loan: { to: 'Bo' } }), true)
  equal(await check({ book: { title: 'Kindred' } }), false)
})

test('a sample visitor watching a word from a private home is refused', async () => {
  // Keep the sample independent of the live Store, as in a publication.
  // Give this sample a borrowed declaration to check the visitor's standing
  // at its home, even though a newly published sample brings its own schema.
  let sample = sampleAt(name, crypto.randomUUID())
  let offered = {
    entity: { eid: loans.eid },
    published: { name: 'loans', version: 1 },
    demo: { store: sample },
  }
  await dir.apply({ entities: [offered] }, KERNEL)
  let app = { ...(await dir.app(space, 'loans'))!, store: sample }
  await appStore(env.STORE, space, app, env).consume(
    '/uses',
    async (r) => equal((await r.json()).uses, ['book']),
    { method: 'POST', body: JSON.stringify({ book: 'shelf' }) },
    KERNEL,
  )
  let viewer = {
    'x-yak-via': crypto.randomUUID(),
    'x-yak-role': 'viewer',
    'x-yak-visit': '1',
  }
  equal(await (await watching(app, viewer)).heard(), [UNLENT])
  await dir.apply({
    entities: [{ entity: { eid: loans.eid }, published: null, demo: null }],
  }, KERNEL)
})

test('a home made private leaves the next answer of a watch it fed', async () => {
  await access('loans', 'public')
  await access('shelf', 'public')
  let guest = await watching((await dir.app(space, 'loans'))!, {})
  equal(await guest.heard(), [['Dune', 'Emma', 'Kim']])
  await access('shelf', 'private')
  await shelved('Ulysses')
  // Refused as the page's read of it is.
  equal(await guest.heard(), [UNLENT])
})

test("a read of a word borrowed from a home made private says it can't be read now", async () => {
  let read = async () =>
    appStore(env.STORE, space, (await dir.app(space, 'loans'))!, env).consume(
      '/query?q=.book&listing=1',
      (r) => r.json(),
      {},
      { [ACROSS]: '1' },
    )
  await access('shelf', 'public')
  equal(titles(await read()), ['Dune', 'Emma', 'Kim', 'Ulysses'])
  await access('shelf', 'private')
  let { error, message } = await read()
  equal([error, message], ['Denied', UNLENT])
})

test('an app tells the Operator whose subscription read it of each commit, until it watches no more', async () => {
  await appStore(env.STORE, space, shelf, env).consume(
    '/query?q=.book',
    (r) => r.json(),
    {},
    { ...ADA_OWNS, [HEED_OPERATOR]: space.eid },
  )
  await shelved('Middlemarch')
  await until(() => told.spaces.length == 1)
  told.status = 410
  await shelved('Ivanhoe')
  let shelfState = runtime.states.get(storeName(space, shelf))!
  await shelfState.settled()
  equal(told.spaces, [space.eid, space.eid])
  await shelved('Rebecca')
  await shelfState.settled()
  equal(told.spaces, [space.eid, space.eid])
})

// Last, since its wide books would join every listing of `.book` after it.
test('a listing of a borrowed word wider than the read budget pages across its homes', async () => {
  let title = 'w'.repeat(100_000)
  let rows = Array.from({ length: 40 }, () => ({
    entity: { eid: crypto.randomUUID() },
    book: { title, author: 'Wide' },
  }))
  await ask(shelf, '/apply', { method: 'POST', body: JSON.stringify(rows) })
  let line = `/query?q=${
    encodeURIComponent('.book.author=Wide&?doc&.limit=30')
  }&listing=1`
  let ids = (out: Bundle[]) => out.map((b) => b.entity.eid)
  let home = await ask(shelf, line, {}, false)
  equal(home.length, 30)
  equal(ids(await ask(loans, line)), ids(home))
})
