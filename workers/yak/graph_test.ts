/// <reference lib="deno.ns" />
// The Store on the packages, end to end (T-33810): a Durable Object over the
// workerd stand-in @yaks/durable-object ships, driven through its own doors.
// Nothing is stubbed between the request and the rows — the vocabulary is
// loaded, the tables are planted, the batch goes through @yaks/graph's apply(),
// and the answer comes back out of @yaks/sql's compiled read.
//
// The stand-in is what makes this fast rather than a workerd boot: it imitates
// the runtime exactly where the runtime is strict (narrow bindings, transaction
// SQL refused, blobs as ArrayBuffers), so a bug it cannot see is one the
// runtime would not have shown either. The one thing it cannot do is the 101
// upgrade — `WebSocketPair` and a 101 `Response` are the runtime's, not the
// web's — so a socket is driven the way the runtime drives a hibernated one,
// through `webSocketMessage`.
import { KIND } from '@yaks/durable-object/kind'
import { asked as ran } from '../../packages/durable-object/testing.ts'
import { whole } from '@yaks/query'
import { clock, equal, ok, test, until } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { stub } from '@std/testing/mock'
import { faults, type Frame } from '@yaks/api'
import { type Bundle, type Comp, type Rule, sha256 } from '@yaks/graph'
import { draftEid } from '@yaks/draft'
import type { Wire } from '@yaks/durable-object'
import type { Checkpoint } from '../../packages/durable-object/testing.ts'
import { durable } from './testing.ts'
import { within } from '@yaks/workerd/defects'
import { doorOf, SENT } from '@yaks/store/door'
import { READS } from '@yaks/directory/directory-copy'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Time } from '@yaks/durable-object/object-state'
import { Store } from './graph.ts'
import { grantEid } from '@yaks/member/app-authority'
import { visitEdge } from '@yaks/visits/visits'
import { platformVocab, storeWords } from './vocab.ts'
import { tablesOf } from '@yaks/archetype/sets'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { metaOf } from '@yaks/store/meta'
import type { Load } from '@yaks/host'
import { socketDirectory } from '../../packages/directory/testing.ts'
import { appFor } from '@yaks/platform/config'
import { bells } from './config.ts'
import { load } from './load.ts'
import { named as spoken, type Names } from '@yaks/platform/listing'
import { as, col, fn, isNull, lit, select, table, tally } from '@yaks/sql'
import { ddl as journalDdl } from '@yaks/journal'
import {
  db,
  keep,
  named,
  seededState,
  slot,
  state as probeState,
  unclassified,
} from './testing.ts'

// A hibernatable socket, faked: what it was sent, and the attachment that is
// its only memory across an eviction.
let wire = () => {
  let sent: Frame[] = []
  let held: unknown = null
  let state = 1
  return {
    sent,
    get readyState() {
      return state
    },
    send: (data: string) => {
      if (state != 1) {
        throw new TypeError("Can't call WebSocket send() after close().")
      }
      sent.push(JSON.parse(data))
    },
    close: () => state = 2,
    serializeAttachment: (v: unknown) => {
      held = JSON.parse(JSON.stringify(v))
    },
    deserializeAttachment: () => held,
  }
}

// One object's whole state: storage that outlives an incarnation, and the
// socket list the runtime holds for it.
let withSockets = (
  { storage, waitUntil, beat }: ReturnType<typeof probeState>,
  retain = false,
) => {
  let live: Wire[] = []
  return {
    storage,
    beat,
    ...(retain ? { waitUntil } : {}),
    live,
    acceptWebSocket: (ws: Wire) => void live.push(ws),
    getWebSockets: () => live,
  }
}
let state = (name = '', open?: Checkpoint) =>
  withSockets(probeState(name, open ?? true))

// The headers the kernel puts on a request to a store. A client never sends
// one: every request to an object is built from scratch by the Worker.
type Vouch = {
  policy?: number
  app?: string
  access?: string
  person?: string
  via?: string
  role?: string
  title?: string
  kernel?: boolean
  release?: string
  base?: string
}

let headers = (v: Vouch = {}): Record<string, string> => ({
  'x-store': 'ada/cookbook',
  ...(v.policy == null ? {} : { 'x-yak-policy': String(v.policy) }),
  ...(v.app ? { 'x-yak-app': v.app } : {}),
  ...(v.access ? { 'x-yak-access': v.access } : {}),
  ...(v.person ? { 'x-yak-person': v.person } : {}),
  ...(v.via ? { 'x-yak-via': v.via } : {}),
  ...(v.role ? { 'x-yak-role': v.role } : {}),
  ...(v.title ? { 'x-yak-title': v.title } : {}),
  ...(v.kernel ? { 'x-yak-kernel': '1' } : {}),
  ...(v.release ? { 'x-yak-release': v.release } : {}),
  ...(v.base ? { 'x-yak-base-release': v.base } : {}),
})

let get = (store: Store, path: string, v?: Vouch) =>
  store.fetch(new Request(`http://store${path}`, { headers: headers(v) }))

let post = (store: Store, path: string, body: string | unknown[], v?: Vouch) =>
  store.fetch(
    new Request(`http://store${path}`, {
      method: 'POST',
      headers: headers(v),
      body: typeof body == 'string' ? body : JSON.stringify(body),
    }),
  )

test('each store response reports the SQL it ran for that fetch', async () => {
  let ctx = state()
  using _db = ctx.storage
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  let calls = 0
  ctx.storage.sql.exec = (query, ...bindings) => {
    calls++
    return exec(query, ...bindings)
  }
  let store = new Store(ctx)
  let first = await get(store, '/vocab')
  let measured = Number(first.headers.get('x-yak-stmts'))
  assert(measured > 0 && measured <= calls)
  let before = calls
  let second = await get(store, '/query?q=.doc%26.count', owner)
  measured = Number(second.headers.get('x-yak-stmts'))
  assert(measured > 0 && measured <= calls - before)
})

test('the directory says its rows by route and statement', async () => {
  let ctx = state(PLATFORM_STORE)
  using _db = ctx.storage
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  ctx.storage.sql.exec = (query, ...bindings) => {
    let cursor = exec(query, ...bindings)
    let drained = false
    return {
      toArray: () => {
        let rows = cursor.toArray()
        drained = true
        return rows
      },
      *[Symbol.iterator]() {
        try {
          yield* cursor
        } finally {
          drained = true
        }
      },
      get rowsRead() {
        return drained ? 1 : 0
      },
      get rowsWritten() {
        return 0
      },
    }
  }
  // The profile's minute is the Store's clock, which only this case moves.
  let time = clock(Date.now())
  using logged = stub(console, 'log')
  let store = new Store(ctx, {}, undefined, { now: time.now })
  let vouch = {
    ...headers(owner),
    'x-store': PLATFORM_STORE,
    [KIND]: 'directory',
    'x-yak-kernel': '1',
  }
  let request = (path: string, method = 'GET', body?: string) =>
    new Request(`http://store${path}`, { method, headers: vouch, body })

  // A component nothing has written has no table, and a read of it runs no SQL.
  let row = JSON.stringify([{ entity: { eid: CAKE }, doc: { title: 'Cake' } }])
  let wrote = await store.fetch(request('/apply', 'POST', row))
  assertEquals(wrote.status, 200, await wrote.text())
  assertEquals((await store.fetch(request('/query?q=.doc'))).status, 200)
  let read = JSON.stringify({ q: '.doc' })
  let answered = await store.fetch(request('/effects/read', 'POST', read))
  assertEquals(answered.status, 200, await answered.text())
  await time.advance(60_000)
  assertEquals((await store.fetch(request('/query?q=.doc'))).status, 200)

  let reports = logged.calls
    .filter((call) => call.args[0] == 'yak store rows')
    .map((call) => JSON.parse(String(call.args[1])))
  assert(
    reports.flatMap((report) => report.operations)
      .some((operation) => operation.kind == 'POST /effects/read'),
  )
  let query = reports.flatMap((report) => report.operations)
    .find((operation) => operation.kind == 'GET /query')
  assert(query)
  assert(query.total.calls > 0)
  assert(query.total.rowsRead > 0)
  assertEquals(
    query.statements.every((entry: { shape: string }) =>
      !entry.shape.includes(PLATFORM_STORE)
    ),
    true,
  )
})

let APP = 'a0000000-0000-4000-8000-000000000001'
let ADA = 'b0000000-0000-4000-8000-000000000002'
let CAKE = 'c0000000-0000-4000-8000-000000000003'

// The app every test here deploys: one component, one property, in the one
// format a vocab.json is written in.
let SCHEMA = JSON.stringify({
  $defs: {
    recipe: {
      component: true,
      properties: { serves: { type: 'number' } },
    },
  },
})

let KIM = 'b0000000-0000-4000-8000-00000000000b'
let SPACE = 'e0000000-0000-4000-8000-000000000005'

let owner: Vouch = { app: APP, person: ADA, role: 'owner', title: 'Ada' }
// A socket's standing is reread from the directory at revision 1
// (`directory`), and the store refuses any later word older than that, so a
// test with a socket speaks as the kernel does: at the revision it read.
let seated: Vouch = { ...owner, policy: 1 }
let viewer: Vouch = { app: APP, person: KIM, role: 'viewer', policy: 1 }

// The directory a Store rereads a socket's standing from on every frame: the
// app is private, in a space Ada owns and Kim views.
let env = { STORE: socketDirectory(APP, { [ADA]: 'owner', [KIM]: 'viewer' }) }

// A socket as its handshake left it: the identity the kernel vouched for.
let watcher = async (store: Store, v = seated) => {
  let ws = wire()
  let actor = await (await store.door).authenticate(
    new Request('http://store/ws', { headers: headers(v) }),
  )
  ws.serializeAttachment({ writer: { actor } })
  return ws
}

// A frame reaches a socket once the directory has said its standing, after
// the message or commit that made it has returned: wait for the nth.
let heard = (ws: { sent: Frame[] }, n = 1) =>
  until(() => ws.sent.length >= n, { label: `frame ${n}` })

// The byline off a returned bundle. `Bundle` carries any component, so a test
// reading one names the shape it expects.
let by = (b: Bundle) => (b.created as { by?: string } | undefined)?.by ?? null

// A store with the app deployed into it, which is where every test starts.
let fixtureLoad: Load | undefined
let cookbook = async (
  ctx = state(),
  manifest = SCHEMA,
  v = owner,
  time?: Time,
  bindings = {},
) => {
  let store = new Store(ctx, bindings, undefined, time, fixtureLoad)
  assertEquals((await post(store, '/vocab', manifest, v)).status, 200)
  return store
}

let recipeState = seededState((ctx) => cookbook(withSockets(ctx, true)))
// The cookbook's state, a copy of one deploy's, before a Store wakes on it.
let cooked = async () => withSockets(await recipeState(), true)
let recipe = async (bindings = {}) => {
  let ctx = await cooked()
  let store = new Store(ctx, bindings)
  await store.door
  return { ctx, store }
}

// A cookbook whose sockets stand by what the directory says of them.
let watched = (ctx = state(), manifest = SCHEMA, v = owner, time?: Time) =>
  cookbook(ctx, manifest, v, time, env)

let appOwned = await (async () => {
  let ctx = state()
  using _db = ctx.storage
  let manifest = JSON.stringify({
    $defs: {
      board: { component: true, properties: { query: { type: 'string' } } },
    },
  })
  let store = await cookbook(ctx, manifest)
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    task: {},
    decision: { question: 'Dinner?' },
    decided: { choice: 'Cake' },
    board: { query: '.unfamiliar.word' },
  }], owner)
  let rows = await (await get(store, '/query?q=.decision%26*', owner)).json()
  return { status: wrote.status, rows }
})()
// An app's store speaks @yaks/task's words without its rules: an answered
// decision is written as it was, and no rule completes it.
test('a decision and an app-owned board word keep their own write behavior', () => {
  assertEquals(appOwned.status, 200)
  assertEquals(appOwned.rows[0].decision, { question: 'Dinner?' })
  assertEquals(appOwned.rows[0].decided.choice, 'Cake')
  assertEquals(appOwned.rows[0].completed, undefined)
  assertEquals(appOwned.rows[0].board, { query: '.unfamiliar.word' })
})

let completion = await (async () => {
  let { store } = await recipe()
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 2 },
    completed: {},
  }], owner)
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    completed: { by: APP },
  }], { ...owner, kernel: true })
  let rows = await (await get(store, '/query?q=.recipe%26*', owner)).json()
  return { status: wrote.status, by: rows[0]?.completed?.by }
})()
test('a kernel completion patch keeps the writer the Store was given', () => {
  assertEquals(completion.status, 200)
  assertEquals(completion.by, APP)
})

let draftWrites = await (async () => {
  let { store } = await recipe()
  let eid = draftEid(ADA, 'command')
  let write = (text: string, over: string, also: Bundle[] = []) =>
    post(store, '/apply', [{
      entity: { eid },
      draft: { by: ADA, place: 'command', text },
      typed: { over },
    }, ...also], owner)
  let read = async () =>
    (await (await get(store, '/query?q=.draft%26*', owner)).json())[0]
  let accepted = []
  for (
    let [text, over] of [
      ['ship it', ''],
      ['ship it now', 'ship it'],
      ['Ship it', 'ship it'],
    ]
  ) accepted.push((await write(text, over)).status)
  let merged = await read()
  let refused = await write('', 'Ship it now', [{
    entity: { eid: CAKE },
    recipe: { serves: 'invalid' },
  }])
  let retained = await read()
  await write('Ship it now please', 'Ship it now')
  let sent = await write('', 'Ship it now', [{
    entity: { eid: CAKE },
    recipe: { serves: 2 },
  }])
  let concurrent = await read()
  let spent = await write('', ' please', [{
    entity: { eid: CAKE },
    recipe: { serves: 3 },
  }])
  let ended = await read()
  let action =
    (await (await get(store, '/query?q=.recipe%26*', owner)).json())[0]
  return {
    accepted,
    merged,
    refused: refused.status,
    retained,
    sent: sent.status,
    concurrent,
    spent: spent.status,
    ended,
    action,
  }
})()
test('an app store merges two draft writers over a shared base and stamps revisions', () => {
  assertEquals(draftWrites.accepted, [200, 200, 200])
  assertEquals(draftWrites.merged.draft, {
    by: { eid: ADA, name: 'Ada' },
    place: 'command',
    text: 'Ship it now',
    rev: 3,
  })
  assertEquals(draftWrites.merged.typed, undefined)
})
test('a refused action preserves the draft and its revision', () => {
  assertEquals(draftWrites.refused, 400)
  assertEquals(draftWrites.retained.draft, draftWrites.merged.draft)
})
// A write names the wait for the draft it takes (graph.ts `#enter`): a
// header-carrying write holds the draft exclusively, so a slow turn says
// whether that visit is what it stood on.
test('a write names the draft it waited for in its answer', async () => {
  let { store } = await recipe()
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 5 },
  }], owner)
  equal(wrote.status, 200)
  let waits = wrote.headers.get('x-yak-waits') ?? ''
  ok(/(^|,)draft_wait=\d+/.test(waits), waits)
})
test('an atomic draft spend keeps concurrent input beside the action', () => {
  assertEquals([draftWrites.sent, draftWrites.spent], [200, 200])
  assertEquals(draftWrites.concurrent.draft.text, ' please')
  assertEquals(draftWrites.concurrent.draft.rev, 5)
  assertEquals(draftWrites.ended.draft.text, '')
  assertEquals(draftWrites.ended.draft.rev, 6)
  assertEquals(draftWrites.action.recipe, { serves: 3 })
})

for (let name of ['draft', 'typed']) {
  let ownedDraft = await (async () => {
    let declaration = JSON.stringify({
      $defs: {
        [name]: {
          component: true,
          properties: {
            text: { type: 'string' },
            over: { type: 'string' },
          },
        },
      },
    })
    let ctx = state('', () => durable('ada/cookbook', declaration))
    using _db = ctx.storage
    let store = await cookbook(ctx, declaration)
    let write = (text: string) =>
      post(store, '/apply', [{
        entity: { eid: CAKE },
        [name]: { text, over: 'base' },
        ...(name == 'typed'
          ? { draft: { text } }
          : { typed: { over: 'base' } }),
      }], owner)
    let first = (await write('base')).status
    let initial =
      (await (await get(store, '/query?q=.draft%26*', owner)).json())[0]
        ?.draft.text
    let statuses = [first, (await write('changed')).status]
    let rows = await (await get(store, `/query?q=.${name}%26*`, owner)).json()
    return { statuses, word: rows[0]?.[name], initial }
  })()
  test(`a retained app-owned ${name} keeps its declared shape and writes`, () => {
    assertEquals(ownedDraft.statuses, [200, 200])
    assertEquals(ownedDraft.word, { text: 'changed', over: 'base' })
    assertEquals(ownedDraft.initial, 'base')
  })
}

let coldDirectory = await (async () => {
  let ctx = state()
  using _db = ctx.storage
  let directoryLoad: Load = async (plugin, facet) => {
    if (plugin == '@yaks/session' && facet != 'vocab') {
      throw new Error('a directory cannot import session runtime facets')
    }
    return await load(plugin, facet)
  }
  let store = new Store(ctx, {}, undefined, undefined, directoryLoad)
  return await store.fetch(
    new Request('http://store/query?q=.entity', {
      headers: {
        'x-store': PLATFORM_STORE,
        [KIND]: 'directory',
        'x-yak-kernel': '1',
      },
    }),
  )
})()
test('a newborn directory reads without importing an app’s runtime facets', () => {
  assertEquals(coldDirectory.status, 200)
})

test('erasing a Store closes its subscribers and serves the empty Store', async () => {
  let { ctx, store } = await recipe(env)
  let ws = await watcher(store)
  ctx.live.push(ws)
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.recipe', id: 'r' }),
  )
  await heard(ws)
  assertEquals(ws.sent.length, 1)

  let erased = await store.fetch(
    new Request('http://store/', {
      method: 'DELETE',
      headers: headers({ ...seated, kernel: true }),
    }),
  )
  assertEquals(erased.status, 200, await erased.text())
  assertEquals(ws.readyState, 2)
  assertEquals(ws.sent.length, 1)
  assertEquals((await get(store, '/vocab', seated)).status, 200)
})

test('a kernel apply dry run returns the patch without keeping it', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let kernel = { kernel: true }
  let eid = crypto.randomUUID()
  let patch = [{ entity: { eid }, doc: { title: 'Draft' } }]
  let q = `/query?q=${encodeURIComponent(`.entity.eid=${eid}&.doc`)}`
  let checked = await post(store, '/apply?check=1', patch, kernel)
  assertEquals(checked.status, 200, await checked.clone().text())
  let applied = await checked.json()
  assertEquals(applied[0].doc.title, 'Draft')
  assertEquals(await (await get(store, q, kernel)).json(), [])
  let committed = await post(store, '/apply', patch, kernel)
  assertEquals(committed.status, 200, await committed.text())
  let [row] = await (await get(store, q, kernel)).json()
  assertEquals(row.doc.title, 'Draft')
})

test('a Store checks a large delete as one batch', async () => {
  let ctx = await cooked()
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  ctx.storage.sql.exec = (sql, ...params) => {
    if (params.length > 100) throw new Error('too many SQL variables')
    return exec(sql, ...params)
  }
  let store = new Store(ctx)
  let ids = Array.from({ length: 230 }, (_, i) => `recipe-${i}`)
  let seed = await post(
    store,
    '/apply',
    ids.map((eid, i) => ({
      entity: { eid },
      recipe: { serves: i },
    })),
    owner,
  )
  assertEquals(seed.status, 200, await seed.text())

  let checked = await post(
    store,
    '/apply?check=1',
    ids.map((eid) => ({
      entity: { eid },
      $delete: true,
    })),
    owner,
  )
  assertEquals(checked.status, 200, await checked.text())
  let still = await get(store, '/query?q=.recipe%26.count', owner)
  assertEquals(await still.json(), { count: ids.length })
})

let wide = await (async () => {
  let ctx = state()
  let store = await watched(
    ctx,
    JSON.stringify({
      $defs: {
        recipe: {
          component: true,
          properties: { serves: { type: 'number' }, notes: { type: 'string' } },
        },
        meal: { component: true, properties: {} },
      },
    }),
  )
  let notes = 'recipe notes '.repeat(90_000)
  let ids = Array.from({ length: 9 }, () => crypto.randomUUID())
  for (let [serves, eid] of ids.entries()) {
    let answer = await post(store, '/apply', [{
      entity: { eid },
      recipe: { serves, notes },
      ...serves % 2 ? { meal: {} } : {},
    }], owner)
    assertEquals(answer.status, 200, (await answer.text()).slice(0, 160))
  }
  let read = (line: string, listing = true, live = false) =>
    get(
      store,
      `/query?q=${encodeURIComponent(line)}&listing=${+listing}&live=${+live}`,
      owner,
    )
  return { ctx, store, read, ids, notes }
})()

test('wide app listings keep the requested limit, order, cursor and fields', async () => {
  let line =
    `(.recipe|.meal)&.fields=recipe.notes,recipe.serves&.order=recipe.serves&.after=${
      wide.ids[0]
    }&.limit=7`
  let refused = await wide.read(line, false)
  assertEquals(refused.status, 400)
  let budget = await refused.json()
  assertEquals(budget.budgetBytes, 12 * 1024 * 1024)
  assert(budget.attemptedBytes > budget.budgetBytes)
  assertStringIncludes(budget.message, '12 MiB')
  assertStringIncludes(
    budget.message,
    budget.attemptedBytes.toLocaleString('en-US'),
  )
  assertStringIncludes(budget.message, '.after=<last entity.eid>')
  assertStringIncludes(budget.message, '.fields=component.property')
  let smaller = line.replace('.limit=7', `.limit=${budget.limit}`)
  assertEquals(
    (await (await wide.read(smaller, false)).json()).length,
    budget.limit,
  )

  let answer = await wide.read(line)
  assertEquals(answer.status, 200)
  let rows = await answer.json() as {
    entity: { eid: string }
    recipe: { notes: string }
  }[]
  assertEquals(rows.map((row) => row.entity.eid), wide.ids.slice(1, 8))
  assert(rows.every((row) => row.recipe.notes === wide.notes))
})

test('wide app listings stop at the last match in default order', async () => {
  let compact = await wide.read('.recipe&.fields=entity&.limit=5000', false)
  assertEquals(compact.status, 200)
  assertEquals((await compact.json()).length, wide.ids.length)
  for (let line of ['.recipe&.fields=recipe.notes&.limit=5000', '.recipe']) {
    let answer = await wide.read(line)
    assertEquals(answer.status, 200)
    let rows = await answer.json()
    assertEquals(
      rows.map((row: Bundle) => row.entity.eid),
      wide.ids.toReversed(),
    )
  }
})

test('wide stored live queries recover pages in query order', async () => {
  let answer = await wide.read(
    '.recipe&.fields=recipe.notes&.limit=5000',
    true,
    true,
  )
  assertEquals(answer.status, 200)
  let rows = await answer.json() as Bundle[]
  assertEquals(rows.map((row) => row.entity.eid), wide.ids.toReversed())
  assert(rows.every((row) => (row.recipe as Comp).notes === wide.notes))
})

test('a wide subscription opens and refreshes in its original order and window', async () => {
  let { store, ctx, ids, notes } = wide
  let ws = await watcher(store)
  ctx.live.push(ws)
  try {
    let subscribe = `.recipe&.fields=recipe&.order=recipe.serves&.after=${
      ids[0]
    }&.limit=7`
    await store.webSocketMessage(ws, JSON.stringify({ subscribe, id: 'wide' }))
    await heard(ws)
    let rows = (frame: Frame) => {
      assertEquals(frame.refused, undefined)
      assertEquals(frame.bundles?.map((row) => row.entity.eid), ids.slice(1, 8))
      let bundles = frame.bundles as (Bundle & {
        recipe: { notes: string; serves: number }
      })[]
      assert(bundles.every((row) => row.recipe.notes === notes))
      return bundles
    }
    rows(ws.sent[0])
    let changed = await post(store, '/apply', [{
      entity: { eid: ids[2] },
      recipe: { serves: 2.5 },
    }], seated)
    assertEquals(changed.status, 200)
    await heard(ws, 2)
    assertEquals(rows(ws.sent[1])[1].recipe.serves, 2.5)
  } finally {
    await store.webSocketClose(ws)
    ctx.live.splice(ctx.live.indexOf(ws), 1)
  }
})

test('a listing names a person by title whatever their doc weighs', async () => {
  let store = await cookbook(
    state(),
    JSON.stringify({ $defs: { meal: { component: true, properties: {} } } }),
  )
  await post(store, '/apply', [{ entity: { eid: CAKE }, meal: {} }], owner)
  let body = 'x'.repeat(2_200_000)
  let doc = { title: 'Ada', body }
  await post(store, '/apply', [{ entity: { eid: ADA }, doc }], owner)
  let answer = await get(
    store,
    `/query?q=${encodeURIComponent('.meal&?created&.limit=5')}&listing=1`,
    owner,
  )
  assertEquals(answer.status, 200)
  let [row] = await answer.json()
  assertEquals(row.created.by, { eid: ADA, name: 'Ada' })
})

test('a Store commits a large delete within its operation budget', async () => {
  let ctx = state()
  using _db = ctx.storage
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  let budget = false
  let calls = 0
  ctx.storage.sql.exec = (sql, ...params) => {
    if (budget && ++calls > 1500) {
      throw new Error('storage operation exceeded timeout')
    }
    return exec(sql, ...params)
  }
  let store = await cookbook(
    ctx,
    JSON.stringify({
      $defs: {
        recipe: {
          component: true,
          properties: { serves: { type: 'number' } },
        },
        move: {
          component: true,
          properties: {
            reach: { type: 'number', minimum: 0, validate: true },
          },
        },
      },
    }),
  )
  let ids = Array.from({ length: 307 }, () => crypto.randomUUID())
  let seed = await post(
    store,
    '/apply',
    ids.map((eid, i) => ({
      entity: { eid },
      recipe: { serves: i },
    })),
    owner,
  )
  assertEquals(seed.status, 200, await seed.text())

  budget = true
  let deleted = await post(
    store,
    '/apply',
    ids.map((eid) => ({
      entity: { eid },
      $delete: true,
    })),
    owner,
  )
  budget = false
  assertEquals(deleted.status, 200, await deleted.text())
  let remaining = await get(store, '/query?q=.recipe%26.count', owner)
  assertEquals(await remaining.json(), { count: 0 })
})

test('an app store admits only values matching opted-in nested schemas', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = await cookbook(
    ctx,
    JSON.stringify({
      $defs: {
        move: {
          component: true,
          properties: {
            reach: { type: 'number', minimum: 0, maximum: 3, validate: true },
            effects: {
              type: 'array',
              validate: true,
              minItems: 1,
              allOf: [{
                contains: {
                  type: 'object',
                  properties: { kind: { const: 'damage' } },
                  required: ['kind'],
                },
                minContains: 0,
                maxContains: 1,
              }],
              items: {
                oneOf: [
                  {
                    type: 'object',
                    required: ['kind', 'scale'],
                    additionalProperties: false,
                    properties: {
                      kind: { const: 'damage' },
                      scale: { type: 'number', exclusiveMinimum: 0 },
                    },
                  },
                  {
                    type: 'object',
                    required: ['kind', 'ms'],
                    additionalProperties: false,
                    properties: {
                      kind: { const: 'stun' },
                      ms: { type: 'number', minimum: 0 },
                    },
                  },
                ],
              },
            },
          },
          required: ['effects'],
        },
      },
    }),
  )
  let row = (effects: unknown) => [{
    entity: { eid: CAKE },
    move: { effects, reach: 2 },
  }]
  assertEquals(
    (await post(store, '/apply', row([{ kind: 'damage', scale: 2 }]), owner))
      .status,
    200,
  )
  for (
    let invalid of [
      [],
      [{ kind: 'damage', scale: -1 }],
      [{ kind: 'damage', scale: 2, ms: 50 }],
      [{ kind: 'damage', scale: 2 }, { kind: 'damage', scale: 1 }],
      [{ kind: 'other', scale: 2 }],
    ]
  ) {
    let refused = await post(store, '/apply', row(invalid), owner)
    assertEquals(refused.status, 400, await refused.text())
  }
  let missing = await post(store, '/apply', [{
    entity: { eid: APP },
    move: {},
  }], owner)
  let said = await missing.json()
  assertEquals(missing.status, 400, JSON.stringify(said))
  assertStringIncludes(said.message, 'move.effects is required')
  let far = await post(store, '/apply', [{
    entity: { eid: CAKE },
    move: { reach: 4 },
  }], owner)
  assertEquals(far.status, 400, await far.text())
  let saved = await get(store, '/query?q=.move', owner)
  assertEquals((await saved.json())[0].move.effects, [{
    kind: 'damage',
    scale: 2,
  }])
})

test('an app store bounds a derived value over the final patched row', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = await cookbook(
    ctx,
    JSON.stringify({
      $defs: {
        move: {
          component: true,
          properties: {
            effects: {
              type: 'array',
              validate: true,
              minItems: 1,
              items: {
                type: 'object',
                required: ['scale'],
                properties: { scale: { type: 'number', minimum: 0 } },
              },
            },
          },
          constraints: [{
            name: 'cost',
            value: {
              sum: [{
                each: 'effects',
                product: [{ field: 'scale' }],
              }],
            },
            maximum: 3,
            message: 'move exceeds its budget',
          }],
        },
      },
    }),
  )
  let row = (eid: string, scale: number) => ({
    entity: { eid },
    move: { effects: [{ scale }] },
  })
  assertEquals(
    (await post(store, '/apply', [row(CAKE, 2)], owner)).status,
    200,
  )
  let denied = await post(store, '/apply', [row('too-strong', 4)], owner)
  assertEquals(denied.status, 400, await denied.text())
  denied = await post(store, '/apply', [row(CAKE, 4)], owner)
  assertEquals(denied.status, 400, await denied.text())
  // The invalid intermediate write cannot be hidden by a later patch.
  denied = await post(store, '/apply', [row(CAKE, 4), row(CAKE, 1)], owner)
  assertEquals(denied.status, 400, await denied.text())
  assertEquals(
    (await post(store, '/apply', [row(CAKE, 1), row(CAKE, 2)], owner))
      .status,
    200,
  )
  let saved = await get(store, '/query?q=.move', owner)
  assertEquals((await saved.json())[0].move.effects, [{ scale: 2 }])
})

test('a declared rule cannot write a value outside an app constraint', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = await cookbook(
    ctx,
    JSON.stringify({
      $defs: {
        move: {
          component: true,
          properties: { cost: { type: 'number' } },
          constraints: [{
            name: 'cost',
            value: { sum: [{ product: [{ field: 'cost' }] }] },
            maximum: 3,
            message: 'move exceeds its budget',
          }],
        },
        trigger: { component: true, properties: {} },
        inflate: { rule: true, match: '.trigger, +!move, +move.cost=4' },
      },
    }),
  )
  let denied = await post(store, '/apply', [{
    entity: { eid: CAKE },
    trigger: {},
  }], owner)
  assertEquals(denied.status, 400, await denied.text())
  let saved = await get(store, '/query?q=.trigger', owner)
  assertEquals(await saved.json(), [])
})

// A store whose graph fails `method`, sent `send`, and what the newest
// reporter installed heard: it is the one told, whatever else this runtime
// loaded before (defects-runtime.ts installs the Worker's).
let failed = async (
  method: 'rows' | 'read' | 'apply',
  send: (s: Store) => Promise<Response>,
) => {
  let { store } = await recipe()
  let error = new Error('storage failed')
  using _broken = stub((await store.door).graph, method, () => {
    throw error
  })
  let told: unknown[] = []
  let unfault = faults((e, where, tags) => told.push([e, where, tags]))
  try {
    return { error, told, response: await send(store) }
  } finally {
    unfault()
  }
}
let STORE = { store: 'ada/cookbook' }

for (let aggregate of [false, true]) {
  test(`store ${aggregate ? 'aggregate' : 'listing'} query failures log the door, the request id and the store`, async () => {
    let { error, told, response } = await failed(
      aggregate ? 'rows' : 'read',
      (s) => get(s, `/query?q=${aggregate ? '.count' : '.recipe'}`, owner),
    )
    assertEquals(response.status, 500)
    assertEquals(await response.json(), {
      error: 'Error',
      message: error.message,
    })
    let id = response.headers.get('x-request-id')
    assertEquals(told, [[error, `GET /query (request ${id})`, STORE]])
  })
}

test('a write the graph fails is kept, and its failure logs the door and the store', async () => {
  let { error, told, response } = await failed(
    'apply',
    (s) =>
      post(s, '/apply', [{
        entity: { eid: CAKE },
        recipe: { serves: 3 },
      }], owner),
  )
  assertEquals(response.status, 202)
  assertEquals(told, [[error, 'POST /apply', STORE]])
})

// A line that does not parse, or names a property its component does not
// declare, is the caller's mistake: a 400 in the store's own words, and
// nothing logged as the store's failure.
test('a malformed query is a 400 to the caller, not a failure', async () => {
  let { store } = await recipe()
  using logged = stub(console, 'error')
  for (
    let [q, error, said] of [
      ['.recipe!!', 'SyntaxError', 'Expected an operator after .recipe.'],
      ['.recipe&?.doc&.count', 'SyntaxError', '?.doc is written ?doc'],
      [
        '.recipe.nope=1',
        'Unknown',
        'unknown property: recipe.nope (closest declared:',
      ],
    ]
  ) {
    let response = await get(store, `/query?q=${encodeURIComponent(q)}`, owner)
    assertEquals(response.status, 400, q)
    let body = await response.json()
    assertEquals(body.error, error)
    assertStringIncludes(body.message, said)
    // A property its component lacks is answered with that component's shape,
    // never with where an app declares a component.
    assertEquals(body.message.includes('vocab.json'), false, q)
    // And a door reading the store (apps.ts `/api/query`) hands the caller
    // that sentence as it came, not the envelope it travelled in.
    let e = await assertRejects(
      () =>
        metaOf(
          doorOf((req) =>
            get(
              store,
              new URL(req.url).pathname + new URL(req.url).search,
              owner,
            ), 'test'),
        ).query(whole(q)),
      Error,
    )
    assertEquals(
      [e.message, e.name, Reflect.get(e, 'status')],
      [body.message, error, 400],
    )
  }
  assertEquals(logged.calls.length, 0)
})

// The words a store declares, as it answers them.
let words = async (store: Store, v?: Vouch) =>
  (await (await get(store, '/vocab', v)).json()).$defs

// What a store keeps is the document, so a keyword a property declares is still
// on it when the kernel reads the manifest back (T-37546).
test("an app's vocab.json is read back as the document it means", async () => {
  assertEquals(
    (await words((await recipe()).store)).recipe.properties,
    { serves: { type: 'number' } },
  )
  let searched = await cookbook(
    state(),
    JSON.stringify({
      $defs: {
        recipe: {
          component: true,
          type: 'object',
          properties: { method: { type: 'string', search: true } },
        },
      },
    }),
  )
  assertEquals((await words(searched)).recipe.properties, {
    method: { type: 'string', search: true },
  })
})

test('stores holding different words each wake speaking their own', async () => {
  let kitchen = state(), yard = state()
  await cookbook(kitchen)
  await cookbook(
    yard,
    JSON.stringify({
      $defs: {
        plant: {
          component: true,
          properties: { height: { type: 'number' } },
        },
      },
    }),
  )
  // A freshly woken object, written one component.
  let wrote = async (ctx: ReturnType<typeof state>, words: object) =>
    (await post(
      new Store(ctx),
      '/apply',
      [{ ...words, entity: { eid: CAKE } }],
      owner,
    ))
      .status
  let recipe = { recipe: { serves: 2 } }
  let plant = { plant: { height: 3 } }
  for (let _ of [1, 2]) {
    assertEquals([await wrote(kitchen, recipe), await wrote(kitchen, plant)], [
      200,
      400,
    ])
    assertEquals([await wrote(yard, plant), await wrote(yard, recipe)], [
      200,
      400,
    ])
  }
})

test('a manifest the vocabulary refuses leaves the store as it was', async () => {
  let { store } = await recipe()
  let was = await words(store)
  let no = await post(
    store,
    '/vocab',
    '{"$defs": {"doc": {"properties": {"headline": {"type": "string"}}}}}',
    owner,
  )
  assertEquals(no.status, 400)
  assert((await no.json()).message.includes('doc'))
  assertEquals(await words(store), was)

  // One it refuses only as the store builds the release is the tracker's:
  // the release before serves, and the next release stages over it.
  let reported: Bundle[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => Promise.resolve(void reported.push(...rows)),
    },
  }
  let at = (release: string, base?: string) => ({ ...owner, release, base })
  let ping = JSON.stringify({
    $defs: { ...JSON.parse(SCHEMA).$defs, ping: { effect: true } },
  })
  await get(store, '/vocab', at('1'))
  await within(env, {}, async () => {
    let staged = [await post(store, '/vocab', ping, at('2', '1'))]
    assertEquals(await words(store, at('2')), was)
    staged.push(await post(store, '/vocab', SCHEMA, at('3', '2')))
    equal(staged.map((r) => r.status), [200, 200])
  }, clock())
  equal(
    reported.map((row) => (row.exception as { value: string }).value),
    ["effect 'ping' is owed by nothing"],
  )
})

test('an app store refuses a malformed score declaration', async () => {
  let store = new Store(state())
  let manifest = JSON.stringify({
    $defs: {
      move: {
        component: true,
        properties: { cost: { type: 'number' } },
        constraints: [{
          name: 'cost',
          value: { sum: [{ product: [{ unknown: 'cost' }] }] },
          maximum: 3,
          message: 'move exceeds its budget',
        }],
      },
    },
  })
  let refused = await post(store, '/vocab', manifest, owner)
  assertEquals(refused.status, 400)
  assertStringIncludes((await refused.json()).message, 'move.constraints')
})

test('a property says its type', async () => {
  let { store } = await recipe()
  let was = await words(store)
  let no = await post(
    store,
    '/vocab',
    '{"$defs": {"dish": {"properties": {"c": {"enum": ["a"]}}}}}',
    owner,
  )
  assertEquals(no.status, 400)
  assertStringIncludes((await no.json()).message, 'dish.c declares no type')
  assertEquals(await words(store), was)
})

// A query's answer from a store, whatever its status.
let asked = async (store: Store, q: string) => {
  let r = await get(store, `/query?q=${encodeURIComponent(q)}`, owner)
  return { status: r.status, body: await r.json() }
}

let textRanking = await (async () => {
  let ctx = state()
  using _db = ctx.storage
  let mine = { ...owner, access: 'public' }
  let guest = { app: APP, access: 'public' }
  let store = await cookbook(ctx, SCHEMA, mine)
  let draft = draftEid(ADA, 'search-proof')
  let wrote = await post(store, '/apply', [
    {
      entity: { eid: 'far' },
      recipe: { serves: 2 },
      doc: { title: 'a dragon among many other things kept here' },
    },
    {
      entity: { eid: 'near' },
      recipe: { serves: 2 },
      doc: { title: 'dragon dragon dragon' },
    },
    {
      entity: { eid: 'outside' },
      recipe: { serves: 8 },
      doc: { title: 'dragon' },
    },
    {
      entity: { eid: draft },
      recipe: { serves: 2 },
      doc: { title: 'dragon' },
      draft: { by: ADA, place: 'search-proof', text: 'unsent' },
    },
  ], mine)
  let read = async (line: string, v: Vouch = guest) => {
    let res = await get(store, `/query?q=${encodeURIComponent(line)}`, v)
    let body = await res.json()
    return {
      status: res.status,
      eids: Array.isArray(body) ? body.map((b: Bundle) => b.entity.eid) : body,
    }
  }
  let line = 'dragon .recipe.serves=2 .order=search *'
  let ranked = await read(line)
  let limited = await read(line + ' .limit=1')
  let screened = await read('dragon .recipe.serves=8 .order=search .limit=1 *')
  let privateOwner = await read('dragon .draft .order=search *', mine)
  let privateGuest = await read('dragon .draft .order=search *')
  let rehearsal = await post(store, '/apply?check=1', [{
    entity: { eid: 'near' },
    doc: { title: 'plate' },
  }], mine)
  let retained = await read(line)
  return {
    wrote: wrote.status,
    ranked,
    limited,
    screened,
    privateOwner,
    privateGuest,
    rehearsal: rehearsal.status,
    retained,
    draft,
  }
})()
test('a Store ranks text within the query screen and caller visibility', () => {
  assertEquals(textRanking.wrote, 200)
  assertEquals(textRanking.ranked, { status: 200, eids: ['near', 'far'] })
  assertEquals(textRanking.limited, { status: 200, eids: ['near'] })
  assertEquals(textRanking.screened, { status: 200, eids: ['outside'] })
  assertEquals(textRanking.privateOwner, {
    status: 200,
    eids: [textRanking.draft],
  })
  assertEquals(textRanking.privateGuest, { status: 200, eids: [] })
})
test('a rehearsed Store write preserves ranked text', () => {
  assertEquals(textRanking.rehearsal, 200)
  assertEquals(textRanking.retained, { status: 200, eids: ['near', 'far'] })
})

// An object, a list and a union are written and read back as themselves, and a
// filter asks only whether one is there (docs/components.md).
test('an app keeps objects and arrays, and asks only whether one is there', async () => {
  let store = await cookbook(
    state(),
    JSON.stringify({
      $defs: {
        dish: {
          properties: {
            tags: { type: 'array', items: { type: 'string' } },
            makes: { type: 'object' },
            size: { type: ['string', 'number'] },
          },
        },
      },
    }),
  )
  let dish = {
    tags: ['bread', 'vegan'],
    makes: { amount: 1, unit: 'tray' },
    size: 'large',
  }
  let wrote = await post(store, '/apply', [
    { entity: { eid: CAKE }, dish },
    { entity: { eid: APP }, dish: { size: 4 } },
  ], owner)
  assertEquals(wrote.status, 200)
  let tagged = await asked(store, '.dish.tags')
  assertEquals(tagged.body.map((r: Bundle) => r.dish), [dish])
  assertEquals((await asked(store, '.dish.size')).body.length, 2)
  for (let q of ['.dish.tags=vegan', '.dish.makes~=tray', 'order=dish.tags']) {
    let no = await asked(store, q)
    assertEquals(no.status, 400, q)
    assertStringIncludes(no.body.message, 'holds a JSON value', q)
  }
  // The value is held to its type, and a list is not an object.
  let wrong = await post(store, '/apply', [
    { entity: { eid: CAKE }, dish: { makes: ['tray'] } },
  ], owner)
  assertEquals(wrong.status, 400)
  assertStringIncludes((await wrong.json()).message, 'dish.makes is an object')
})

// A property's type is kept by the values written under it: one that holds
// nothing takes a new type, and one that holds values keeps its own.
test('a property that holds nothing may change its type', async () => {
  let dish = (tags: object) =>
    JSON.stringify({
      $defs: { dish: { properties: { tags, n: { type: 'number' } } } },
    })
  let store = await cookbook(state(), dish({ type: 'string', format: 'json' }))
  let redeploy = await post(store, '/vocab', dish({ type: 'array' }), owner)
  assertEquals(redeploy.status, 200)
  assertEquals((await redeploy.json()).added, ['dish.tags'])
  let wrote = await post(store, '/apply', [
    { entity: { eid: CAKE }, dish: { tags: ['a'], n: 1 } },
  ], owner)
  assertEquals(wrote.status, 200)
  assertEquals((await asked(store, '.dish')).body[0].dish, {
    tags: ['a'],
    n: 1,
  })
  let no = await post(store, '/vocab', dish({ type: 'object' }), owner)
  assertEquals(no.status, 400)
  assertStringIncludes((await no.json()).message, 'dish.tags is already array')
})

{
  test('a bundle applies and queries back', async () => {
    let { store } = await recipe()

    let wrote = await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'Lemon drizzle', body: 'three lemons' },
      recipe: { serves: 8 },
    }], owner)
    assertEquals(wrote.status, 200)
    // The batch as applied, plus everything the graph synthesized: the byline
    // the stamp phase wrote, riding a bundle of its own. No number rides with
    // it — an app's store does not load @yaks/id, so the eid its client minted
    // is the whole of what an entity here is called (T-37831).
    let applied = await wrote.json() as Bundle[]
    assertEquals(applied[0].entity.eid, CAKE)
    assert(applied.every((b) => b.entity.num == null))
    assert(applied.some((b) => by(b) == ADA))

    // A caller cannot turn off provenance with the trusted bookkeeping option.
    let changed = await post(store, '/apply?stamp=0', [{
      entity: { eid: CAKE },
      recipe: { serves: 10 },
    }], owner)
    assertEquals(changed.status, 200)
    let edited = await changed.json() as Bundle[]
    assert(
      edited.map((b) => b.updated as Comp | undefined)
        .some((stamp) => stamp?.by == ADA && stamp?.at),
    )

    // An answer carries the components the line names and no more, so the doc
    // is asked for beside the recipe (@yaks/graph `wanted`).
    let read = await (await get(
      store,
      `/query?q=${encodeURIComponent('.recipe&?doc')}`,
      owner,
    )).json()
    assertEquals(read.length, 1)
    assertEquals(read[0].recipe.serves, 10)
    assertEquals(read[0].doc.title, 'Lemon drizzle')
    // @yaks/blob swapped the body for its address on the way in and back on
    // the way out; neither `doc` nor the app was told.
    assertEquals(read[0].doc.body, 'three lemons')
  })
}

test('the writer the kernel vouched for is a person here, by name', async () => {
  let { store } = await recipe()
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 8 },
  }], owner)
  let [ada] = await (await get(
    store,
    `/query?q=${encodeURIComponent('.person&?doc')}`,
    owner,
  )).json()
  assertEquals(ada.entity.eid, ADA)
  assertEquals(ada.doc.title, 'Ada')
})

test('an edge is a sentence, and the relation is a word the store knows', async () => {
  let { store } = await recipe()
  let wrote = await post(store, '/apply', [
    { entity: { eid: CAKE }, doc: { title: 'Lemon drizzle' } },
    { entity: { eid: APP }, doc: { title: 'Cookbook' } },
    { entity: { eid: '$link' }, edge: { from: APP, to: CAKE }, contains: {} },
  ], owner)
  assertEquals(wrote.status, 200)
  let links = await (await get(
    store,
    `/query?q=${encodeURIComponent('.contains&?edge')}`,
    owner,
  ))
    .json()
  assertEquals(links.length, 1)
  assertEquals(links[0].edge.from, APP)
  assertEquals(links[0].edge.to, CAKE)
})

test('/ws without an upgrade is not a door', async () => {
  let { store } = await recipe()
  assertEquals((await get(store, '/ws', owner)).status, 405)
})

test('a Store live query sees only connected peer positions', async () => {
  let ctx = state()
  let manifest = JSON.stringify({
    $defs: {
      recipe: { component: true, properties: { serves: { type: 'number' } } },
      position: {
        component: true,
        sync: 'peers',
        durable: 'connection',
        properties: { x: { type: 'number' }, z: { type: 'number' } },
      },
    },
  })
  let store = await watched(ctx, manifest)
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 8 },
  }], seated)
  let ws = await watcher(store)
  ctx.live.push(ws)
  let path = `/query?live=1&q=${
    encodeURIComponent(`.entity.eid=${CAKE}&.position`)
  }`
  let positions = async () =>
    await (await get(store, path, seated)).json() as Bundle[]
  assertEquals(await positions(), [])
  await store.webSocketMessage(
    ws,
    JSON.stringify({
      relay: [{ entity: { eid: CAKE }, position: { x: 4, z: 7 } }],
    }),
  )
  assertEquals((await positions())[0].position, { x: 4, z: 7 })
  let count = await get(
    store,
    `/query?live=1&q=${encodeURIComponent('.position&.count')}`,
    seated,
  )
  assertEquals(await count.json(), { count: 1 })
  await store.webSocketClose(ws)
  assertEquals(await positions(), [])
})

test('a subscription is answered, and a commit reaches the socket', async () => {
  let { ctx, store } = await recipe(env)
  let ws = await watcher(store)
  ctx.live.push(ws)

  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.recipe', id: 'r' }),
  )
  await heard(ws)
  assertEquals(ws.sent.map(({ revision: _, ...f }) => f), [
    { id: 'r', bundles: [], coverage: {}, transientReset: [] },
  ])

  await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
    recipe: { serves: 8 },
  }], seated)
  await heard(ws, 2)
  assertEquals(ws.sent.length, 2)
  let pushed = ws.sent[1] as {
    id: string
    bundles: { entity: { eid: string } }[]
  }
  assertEquals(pushed.id, 'r')
  assertEquals(pushed.bundles[0].entity.eid, CAKE)
})

test('limited Store subscriptions page in HTTP query order', async () => {
  let { ctx, store } = await recipe(env)
  let input = Array.from({ length: 130 }, (_, serves) => ({
    entity: { eid: crypto.randomUUID() },
    recipe: { serves },
    doc: { title: serves % 2 ? 'Kinship relationships ' + serves : 'Kinship' },
  }))
  assertEquals((await post(store, '/apply', input, seated)).status, 200)
  let ws = await watcher(store)
  ctx.live.push(ws)
  let ids = (bundles: Bundle[]) => bundles.map((b) => b.entity.eid)
  try {
    for (let filter of ['.recipe', 'kinship']) {
      let line = `${filter}&.limit=128`
      let page = async (q: string, count: number) => {
        let answer = await get(
          store,
          `/query?listing=1&q=${encodeURIComponent(q)}`,
          seated,
        )
        let rows = ids(await answer.json())
        assertEquals(rows.length, count, q)
        let n = ws.sent.length
        await store.webSocketMessage(
          ws,
          JSON.stringify({ subscribe: q, id: 'page' }),
        )
        await heard(ws, n + 1)
        let frame = ws.sent[n]
        assertEquals(frame.refused, undefined, q)
        assertEquals(ids(frame.bundles!), rows, q)
        return rows
      }
      let first = await page(line, 128)
      let rest = await page(`${line}&.after=${first.at(-1)}`, 2)
      assertEquals(new Set([...first, ...rest]).size, input.length, filter)
      await page(`${line}&.after=${rest.at(-1)}`, 0)
    }
  } finally {
    await store.webSocketClose(ws)
  }
})

test('a viewer subscribed to rows kept by conditions is sent the others, and no patch of a kept one', async () => {
  let ctx = state()
  let store = await watched(
    ctx,
    JSON.stringify({
      $defs: {
        individual: {
          readers: { editor: '.individual.status=former' },
          properties: { status: { type: 'string' } },
        },
      },
    }),
  )
  let [ruth, noah] = [crypto.randomUUID(), crypto.randomUUID()]
  let people = (status: string) =>
    [ruth, noah].map((eid) => ({ entity: { eid }, individual: { status } }))
  await post(store, '/apply', people('member'), seated)
  let ws = await watcher(store, viewer)
  ctx.live.push(ws)
  let eids = () =>
    ws.sent.flatMap((f) => (f as { bundles?: Bundle[] }).bundles ?? [])
      .map((b) => b.entity.eid)
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.individual', id: 'all' }),
  )
  await heard(ws)
  assertEquals(eids().sort(), [noah, ruth].sort())
  ws.sent.length = 0
  await post(
    store,
    '/apply',
    [ruth, noah].map((eid) => ({
      entity: { eid },
      individual: { status: eid == ruth ? 'former' : 'attender' },
    })),
    seated,
  )
  await heard(ws)
  assertEquals(eids(), [noah])
})

test("a page's subscription leaves out the platform's rows unless it names one", async () => {
  let { ctx, store } = await recipe(env)
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
  }], seated)
  let ws = await watcher(store)
  ctx.live.push(ws)
  let eids = async (line: string) => {
    ws.sent.length = 0
    await store.webSocketMessage(
      ws,
      JSON.stringify({ subscribe: line, id: line }),
    )
    await heard(ws)
    return (ws.sent[0] as { bundles: Bundle[] }).bundles.map((b) =>
      b.entity.eid
    )
  }
  // The store minted Ada a person row wearing her name as a `doc` title.
  assertEquals(await eids('.doc'), [CAKE])
  assertEquals(await eids('.person&?doc'), [ADA])
})

// `*` is the grammar's widest projection, so one reading of the line serves
// both doors: it used to be cut out of `/query`'s line by hand and handed to
// `subs.open` whole, where it reached @yaks/match as a full-text term nothing
// matches — the subscription answered empty and stayed silent forever (T-34070).
test('a subscription asking `*` answers what /query answers', async () => {
  let { ctx, store } = await recipe(env)
  let ws = await watcher(store)
  ctx.live.push(ws)
  let line = '.recipe&*'

  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: line, id: 'r' }),
  )
  await heard(ws)
  assertEquals(ws.sent.map(({ revision: _, ...f }) => f), [
    { id: 'r', bundles: [], transientReset: [] },
  ])

  await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
    recipe: { serves: 8 },
  }], seated)
  await heard(ws, 2)
  assertEquals(ws.sent.length, 2)
  let pushed = ws.sent[1] as Frame & Names & { bundles: Bundle[] }
  assertEquals(pushed.id, 'r')
  // The row in the store's own words, so a page's @yaks/client lands it as it
  // is, and who that is said beside it.
  assertEquals(by(pushed.bundles[0]), ADA)
  assertEquals(pushed.names, { [ADA]: 'Ada' })
  // Every component of the row, not just the one the filter named.
  assertEquals(pushed.bundles.length, 1)
  assertEquals(pushed.bundles[0].entity.eid, CAKE)
  assertEquals((pushed.bundles[0].recipe as { serves: number }).serves, 8)
  assertEquals(
    (pushed.bundles[0].doc as { title: string }).title,
    'Lemon drizzle',
  )

  // The same line over the other door answers the same rows, named.
  let read = await (await get(
    store,
    `/query?q=${encodeURIComponent(line)}`,
    seated,
  )).json() as Bundle[]
  assertEquals(read, spoken(pushed.bundles, pushed))

  // A later byline keeps the person's current name after an earlier frame
  // has already asked for it.
  let renamed = await post(store, '/apply', [{
    entity: { eid: ADA },
    doc: { title: 'Adele' },
  }], seated)
  assertEquals(renamed.status, 200)
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 12 },
  }], seated)
  let changed = await until(
    () =>
      ws.sent.find((f) =>
        (f as { bundles?: Bundle[] }).bundles?.some((b) =>
          (b.recipe as { serves?: number } | undefined)?.serves == 12
        )
      ) as Frame & Names | undefined,
    { label: 'the frame serving 12' },
  )
  assertEquals(changed.names, { [ADA]: 'Adele' })
  let queried = await (await get(
    store,
    `/query?q=${encodeURIComponent(line)}`,
    seated,
  )).json() as Bundle[]
  assertEquals(
    (queried[0].created as { by: { name: string } }).by.name,
    'Adele',
  )
})

test('a woken object serves the same app, and the same sockets', async () => {
  let { ctx, store } = await recipe(env)
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 8 },
  }], seated)
  let ws = await watcher(store)
  ctx.live.push(ws)
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.recipe', id: 'r' }),
  )

  // The object is evicted; its storage and its sockets are not.
  let woken = new Store(ctx, env)
  let read = await (await get(woken, '/query?q=.recipe', seated)).json()
  assertEquals(read.length, 1)
  assertEquals(read[0].recipe.serves, 8)
  // The wake re-opened what the socket held, and answered it with the set.
  await heard(ws, 2)
  assertEquals(ws.sent.length, 2)
  assertEquals((ws.sent[1] as { id: string }).id, 'r')
})

test('a woken app checks inherited readers together and keeps their standing separate', async () => {
  let reads: string[][] = []
  let members: Record<string, 'owner' | 'viewer'> = {
    [ADA]: 'owner',
    [KIM]: 'viewer',
  }
  let directory = socketDirectory(APP, members)
  let bindings = {
    STORE: {
      ...directory,
      get: (id: Parameters<typeof directory.get>[0]) => {
        let stub = directory.get(id)
        return {
          fetch: (request: Request) => {
            let url = new URL(request.url)
            if (url.pathname == READS) reads.push(url.searchParams.getAll('q'))
            return stub.fetch(request)
          },
        }
      },
    },
  }
  let { ctx, store } = await recipe(bindings)
  let sockets = await Promise.all([watcher(store), watcher(store, viewer)])
  for (let [i, ws] of sockets.entries()) {
    ctx.live.push(ws)
    await store.webSocketMessage(
      ws,
      JSON.stringify({ subscribe: '.recipe', id: String(i) }),
    )
    await heard(ws)
  }

  delete members[KIM]
  let woken = new Store(ctx, bindings)
  let response = await within(
    {},
    {},
    () => get(woken, '/query?q=.recipe', seated),
  )
  assertEquals(response.status, 200)
  await response.body?.cancel()
  await heard(sockets[0], 2)
  assert(
    reads.some((lines) =>
      lines.some((q) => q.includes(`.member.person=${ADA}`)) &&
      lines.some((q) => q.includes(`.member.person=${KIM}`))
    ),
  )
  assertEquals(sockets[0].sent.at(-1)?.id, '0')
  assertEquals(sockets[1].readyState, 2)
  assertEquals(sockets[1].sent.length, 1)
})

// A wake plants what the platform ships before any door answers (`#sow`), so a
// row it rewrites for nothing makes every read wait on a durable write.
test('a woken object rewrites nothing it already holds', async () => {
  let { ctx, store } = await recipe()
  await get(store, '/query?q=.model', owner)
  let changes = () =>
    ran(ctx.storage, select({ cols: [as(fn('total_changes'), 'n')] }))[0].n
  let before = changes()
  let woken = new Store(ctx)
  await get(woken, '/query?q=.model', owner)
  assertEquals(changes(), before)
})

// A wake whose planting throws (`#sow`), here the runtime's alarm failing,
// still serves, and plants again once its backoff has passed: each try that
test('cold reads neither plant nor retry deployment work', async () => {
  let { ctx, store } = await recipe()
  ctx.storage.getAlarm = () =>
    Promise.reject(new Error('reads must not inspect the alarm'))
  for (let incarnation of [store, new Store(ctx)]) {
    let res = await get(incarnation, '/vocab', owner)
    assertEquals(res.status, 200)
    let notes = await get(incarnation, '/query?q=.exception', owner)
    assertEquals(await notes.json(), [])
  }
})

test('a stranger is refused on a private app', async () => {
  let mine: Vouch = { ...owner, access: 'private' }
  let store = await cookbook(state(), SCHEMA, mine)
  // The owner writes: the kernel vouched for the level, and the store wrote
  // that down as a grant of its own.
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: CAKE },
      recipe: { serves: 8 },
    }], mine)).status,
    200,
  )

  // A stranger with the link — nobody at all — is refused at the door: a
  // private app is not readable by nobody, and the way in is to sign in.
  let no = await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 1 },
  }], { app: APP })
  assertEquals(no.status, 401)
  assertEquals((await no.json()).error, 'Unauthorized')
  // And nothing landed.
  let [cake] = await (await get(store, '/query?q=.recipe', mine)).json()
  assertEquals(cake.recipe.serves, 8)
})

test('a stranger is refused on an app made private after it was written', async () => {
  // Public at first: the owner's write names the app, so its own entity is
  // born and classified before the directory says a mode (T-59268).
  let store = await cookbook(state(), SCHEMA, owner)
  let write = (v: Vouch, serves: number) =>
    post(store, '/apply', [{ entity: { eid: CAKE }, recipe: { serves } }], v)
  assertEquals((await write(owner, 8)).status, 200)
  let mine: Vouch = { ...owner, access: 'private' }
  assertEquals((await get(store, '/query?q=.recipe', mine)).status, 200)
  // The mode reaches this store's own rows, so nobody is refused by the store
  // itself, as well as by the kernel in front of it.
  assertEquals(
    (await get(store, '/query?q=.recipe', { app: APP })).status,
    401,
  )
  assertEquals((await write({ app: APP }, 1)).status, 401)
})

test('a store vouched for a new app with the same mode serves it in that mode', async () => {
  // An erased app's store, recovered under a new app row: the directory now
  // says the store serves NEXT, public as before (c0bb0b35).
  let NEXT = 'a0000000-0000-4000-8000-000000000009'
  let read = (s: Store, app: string) =>
    get(s, '/query?q=.recipe', { app, access: 'public' })
  let served = async () => {
    let ctx = state()
    let store = await cookbook(ctx, SCHEMA, { ...owner, access: 'public' })
    assertEquals((await read(store, APP)).status, 200)
    return { ctx, store }
  }
  // Told by a request to the live object, or by the one that wakes it.
  let live = await served()
  using _live = live.ctx.storage
  assertEquals((await read(live.store, NEXT)).status, 200)
  let cold = await served()
  using _cold = cold.ctx.storage
  assertEquals((await read(new Store(cold.ctx), NEXT)).status, 200)
})

test('an open app is written by nobody', async () => {
  let open: Vouch = { app: APP, access: 'open' }
  let store = await cookbook(state(), SCHEMA, open)
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 8 },
  }], open)
  assertEquals(wrote.status, 200)
  // Unattributed: nobody signed it, so nothing claims they did.
  let applied = await wrote.json() as Bundle[]
  assert(applied.every((b) => by(b) == null))
})

// An open app takes a visitor's rows and keeps everybody else's (T-37881,
// T-37896): the shop's prices are its editors', what was sold is the
// platform's, and a row the owner wrote is the owner's.
test('a visitor to an open app adds, and touches no price, order or row of the owner’s', async () => {
  let own: Vouch = { ...owner, access: 'open' }
  let open: Vouch = { app: APP, access: 'open' }
  let store = await cookbook(state(), SCHEMA, own)
  let P = 'd0000000-0000-4000-8000-000000000004'
  let O = 'e0000000-0000-4000-8000-000000000005'
  let status = async (v: Vouch, b: unknown) =>
    (await post(store, '/apply', [b], v)).status
  assertEquals(
    await status(own, { entity: { eid: CAKE }, recipe: { serves: 8 } }),
    200,
  )
  assertEquals(
    await status(own, { entity: { eid: P }, product: { price_cents: 2800 } }),
    200,
  )
  for (
    let b of [
      { entity: { eid: P }, product: { price_cents: 1 } },
      { entity: { eid: crypto.randomUUID() }, product: { price_cents: 1 } },
      { entity: { eid: O }, order: {} },
      { entity: { eid: CAKE }, recipe: { serves: 1 } },
      { entity: { eid: CAKE }, $delete: true },
    ]
  ) assertEquals(await status(open, b), 403, JSON.stringify(b))
  assertEquals(
    await status(open, {
      entity: { eid: crypto.randomUUID() },
      recipe: { serves: 2 },
    }),
    200,
  )
  // What was sold is written by the platform: a page naming an order's
  // server-owned properties is refused, with nothing written.
  let refused = await post(store, '/apply', [{
    entity: { eid: O },
    order: { status: 'paid', total_cents: 1 },
  }], open)
  assertEquals(refused.status, 400)
  assertStringIncludes(
    (await refused.json()).message,
    'order.status is server-owned',
  )
  assertEquals(
    await (await get(store, `/query?q=.entity.eid=${O}`, own)).json(),
    [],
  )
  let platform: Vouch = { app: APP, person: APP, role: 'editor', kernel: true }
  assertEquals(
    await status(platform, { entity: { eid: O }, order: { status: 'paid' } }),
    200,
  )
  assertEquals(
    await status(own, { entity: { eid: O }, order: { status: 'refunded' } }),
    400,
  )
  let rows = await (await get(store, `/query?q=.entity.eid=${P},${O}`, own))
    .json()
  let of = (eid: string) => rows.find((r: Bundle) => r.entity.eid == eid)
  assertEquals(of(P).product.price_cents, 2800)
  assertEquals(of(O).order.status, 'paid')
  let [cake] = await (await get(store, `/query?q=.entity.eid=${CAKE}`, own))
    .json()
  assertEquals(cake.recipe.serves, 8)
})

// A component of the app's own may say who writes it and how often (T-40650):
// a chat line only someone signed in says, each of them once a pace. The store
// holds it at its own door, so every door in front of it does too.
test('a stored component holds its floor and a pace per entity and vouched instrument', async () => {
  let own: Vouch = { ...owner, access: 'open', via: crypto.randomUUID() }
  let open: Vouch = { app: APP, access: 'open', via: crypto.randomUUID() }
  let kim: Vouch = { ...open, person: 'f0000000-0000-4000-8000-000000000006' }
  let chat = (floor: string) =>
    JSON.stringify({
      $defs: {
        line: {
          floor,
          pace: '1h',
          properties: { text: { type: 'string' } },
        },
      },
    })
  let store = await cookbook(state(), chat('person'), own)
  let said = async (v: Vouch, eid: string, text: string) => {
    let r = await post(
      store,
      '/apply',
      [{ entity: { eid }, line: { text } }],
      v,
    )
    return [r.status, r.ok ? 'ok' : (await r.json()).error]
  }
  let first = crypto.randomUUID(), second = crypto.randomUUID()
  assertEquals(await said(open, first, 'Guest'), [403, 'Denied'])
  assertEquals(await said(kim, first, 'First'), [200, 'ok'])
  assertEquals(await said(kim, second, 'Second'), [200, 'ok'])
  assertEquals(await said(kim, first, 'Too soon'), [429, 'Paced'])
  assertEquals(await said(own, first, 'Owner edit'), [200, 'ok'])
  assertEquals(await said(own, first, 'Owner again'), [429, 'Paced'])
  let r = await post(store, '/vocab', chat('admin'), own)
  assertStringIncludes((await r.json()).message, 'line is floored "admin"')
})

test('a readers condition that names no floor, parses no query or names no property is refused with its component', async () => {
  let { store } = await recipe()
  let refused = async (readers: unknown) =>
    (await (await post(
      store,
      '/vocab',
      JSON.stringify({
        $defs: {
          individual: { readers, properties: { status: { type: 'string' } } },
        },
      }),
      owner,
    )).json()).message as string
  assertStringIncludes(
    await refused({ admin: '.individual.status=x' }),
    'individual is read by "admin"',
  )
  assertStringIncludes(
    await refused({ editor: '.individual.status=x|' }),
    'individual is read by editors where',
  )
  assertStringIncludes(
    await refused({ editor: '.individual.nope=x' }),
    'individual is read by conditions that do not apply',
  )
})

// A name outlives the batch (T-34390): @yaks/key carries it, @yaks/alias
// resolves it, and both are composed into every store — so the same seed
// written twice is one entity, and the name stands where an eid does.
test('a named row written twice is one entity, and answers to its name', async () => {
  let { store } = await recipe()
  let seed = async (title: string) => {
    let out = await post(store, '/apply', [{
      entity: { eid: '$r' },
      alias: { name: 'recipe:lemon-cakes' },
      doc: { title },
      recipe: { serves: 8 },
    }], owner)
    assertEquals(out.status, 200)
    return (await out.json() as Bundle[])
      .find((b) => b.$alias == '$r')!.entity.eid
  }
  let once = await seed('Lemon cakes')
  assertEquals(await seed('Lemon cakes, better'), once)
  let all = await (await get(store, '/query?q=.recipe', owner))
    .json() as Bundle[]
  assertEquals(all.map((b) => b.entity.eid), [once])
  // the name stays on the entity, and a query by it finds the entity
  let byName = await (await get(
    store,
    '/query?q=' + encodeURIComponent('.alias.name=recipe:lemon-cakes'),
    owner,
  )).json() as Bundle[]
  assertEquals(byName.map((b) => b.entity.eid), [once])
  assertEquals(byName[0].alias, { name: 'recipe:lemon-cakes' })
  // and a reference written by name lands on that entity
  let said = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { body: 'too sweet' },
    comment: { target: 'recipe:lemon-cakes' },
  }], owner)
  assertEquals(said.status, 200)
  assertEquals(
    ((await said.json() as Bundle[])
      .find((b) => b.entity.eid == CAKE)!.comment as { target: string }).target,
    once,
  )
})

// An app's store answers its own vocabulary and refuses a directory-only
// component without disturbing an accepted row.
test("an app's store keeps its words apart from the directory's", async () => {
  let { store } = await recipe()
  let wrote = await post(store, '/apply', [
    { entity: { eid: CAKE }, recipe: { serves: 8 } },
  ], owner)
  assertEquals(wrote.status, 200)
  let refused = await post(store, '/apply', [
    { entity: { eid: CAKE }, space: { slug: 'ada', store: 'ada' } },
  ], owner)
  assertEquals(refused.status, 400)
  assertEquals(
    (await asked(store, '.recipe')).body.map((b: Bundle) => b.entity.eid),
    [CAKE],
  )
})

// The separator inside a grant id is a NUL byte, and it is load-bearing: it is
// what keeps grantEid of ('a\x00b', 'c') from colliding with ('a', 'b\x00c').
// It was once written as a raw 0x00 in the source, which made git call the
// file binary and refuse to merge it (T-33946); the escape spells the same
// byte. This pins the id both ways — against the bytes, built here without the
// escape, and against a frozen hex — so the separator cannot quietly become a
// space and silently move every grant.
test('a grant id is the sha of app and person joined by a NUL', () => {
  let nul = String.fromCharCode(0)
  assertEquals(
    grantEid('cookbook', 'P-1'),
    sha256(`grant${nul}cookbook${nul}P-1`),
  )
  assertEquals(
    grantEid('cookbook', 'P-1'),
    '297f143239d7da3decf8ba2f25bb142403be985fb12d029d4e9f172127061df8',
  )
})

// A graph facet’s rules reach the Store through its configured loader.
let ruling = async (rules: Rule[], body: () => Promise<void>) => {
  let configured = { use: 'fixture', words: [] }
  appFor(Object.keys(bells)).plugins!.push(configured)
  fixtureLoad = (async (plugin, facet) => {
    if (plugin == 'fixture') {
      return facet == 'graph'
        ? { plugins: () => [{ name: 'fixture', rules }] }
        : null
    }
    return await load(plugin, facet)
  }) as Load
  try {
    await body()
  } finally {
    appFor(Object.keys(bells)).plugins!.splice(
      appFor(Object.keys(bells)).plugins!.indexOf(configured),
      1,
    )
    fixtureLoad = undefined
  }
}

test("a plugin's rule reaches the store the host built", async () => {
  await ruling([{
    name: 'fixture/titled',
    phase: 'stamp',
    match: '.recipe, +!doc, *doc',
    produce: { doc: { title: 'named by a rule' } },
  }], async () => {
    let store = await cookbook()
    let wrote = await post(store, '/apply', [{
      entity: { eid: CAKE },
      recipe: { serves: 8 },
    }], owner)
    assertEquals(wrote.status, 200)
    let read = await (await get(
      store,
      `/query?q=${encodeURIComponent('.recipe&?doc')}`,
      owner,
    )).json()
    assertEquals(read[0].doc.title, 'named by a rule')
  })
})

test('a rule writing outside its *write set takes the batch with it', async () => {
  await ruling([{
    name: 'fixture/stray',
    phase: 'stamp',
    match: '*recipe',
    run: () => ({ doc: { title: 'stray' } }),
  }], async () => {
    let store = await cookbook()
    let no = await post(store, '/apply', [{
      entity: { eid: CAKE },
      recipe: { serves: 8 },
    }], owner)
    // A rule that breaks is the platform's fault, not the caller's: the write
    // is kept for code that works (@yaks/api/log), and none of it lands now.
    assertEquals(no.status, 202)
    assertStringIncludes((await no.json()).message, 'write set')
    // The refusal is a rollback: the batch it fired on is not in the store.
    let read = await (await get(store, '/query?q=.recipe', owner)).json()
    assertEquals(read.length, 0)
  })
})

// The one rule this Worker ships (trash.ts): the caller asks for the trash and
// the store dates it and signs it, the way it dates a birth.
test('the store dates the trash mark, and signs it', async () => {
  let store = new Store(state(PLATFORM_STORE))
  let at = (body: unknown[]) =>
    store.fetch(
      new Request('http://store/apply', {
        method: 'POST',
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          'x-yak-person': ADA,
        },
        body: JSON.stringify(body),
      }),
    )
  let wrote = await at([{ entity: { eid: APP }, trashed: {} }])
  assertEquals(wrote.status, 200)
  let mark = (await wrote.json() as Bundle[])
    .map((b) => b.trashed as { at?: string; by?: string } | undefined)
    .find((t) => t?.at)
  assert(mark, 'the store wrote no date')
  assert(Date.now() - Date.parse(mark.at!) < 60_000)
  assertEquals(mark.by, ADA)

  // Asking again leaves the first date where it is: the days a row has left
  // are counted off it, and a second delete must not hand back thirty more.
  let again = await at([{ entity: { eid: APP }, trashed: {} }])
  assertEquals(again.status, 200)
  let [row] = await (await store.fetch(
    new Request(
      `http://store/query?q=${encodeURIComponent('.trashed')}`,
      {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          'x-yak-person': ADA,
        },
      },
    ),
  )).json()
  assertEquals(row.trashed.at, mark.at)
})

// The components a descriptor says its set holds, as an app store names them:
// a descriptor keeps each by its identity (@yaks/archetype).
let held = (b: Bundle) =>
  tablesOf((b.archetype as { tables: string }).tables, storeWords('app').vocab)

test('app archetypes classify writes and migrate old rows only on schema changes', async () => {
  let { ctx, store } = await recipe()
  let added = await post(store, '/apply', [
    { entity: { eid: CAKE }, recipe: { serves: 4 }, doc: { title: 'Cake' } },
  ], owner)
  assertEquals(added.status, 200)
  let read = async (s: Store) =>
    await (await get(s, '/query?q=.recipe%26%3Fdoc', owner)).json() as Bundle[]
  let rows = await read(store)
  let original = rows[0].entity.archetype
  assert(typeof original == 'string')
  let descriptors = await (await get(store, '/query?q=.archetype', owner))
    .json() as Bundle[]
  assert(descriptors.some((b) => b.entity.eid == original))
  // Read identities roundtrip, but even a forged pointer cannot classify a row.
  let wrote = await post(store, '/apply', [{
    entity: { ...rows[0].entity, archetype: 'forged' },
    recipe: { serves: 5 },
  }], owner)
  assertEquals(wrote.status, 200)
  rows = await read(store)
  assertEquals((rows[0].recipe as { serves: number }).serves, 5)
  let updated = rows[0].entity.archetype
  assert(updated != 'forged')
  // Updating also adds the store's modification stamp, hence a new shape.
  let shapes = await (await get(store, '/query?q=.archetype', owner))
    .json() as Bundle[]
  let shape = shapes.find((b) => b.entity.eid == updated)
  assert(shape)
  let tables = held(shape)
  assert(tables.includes('recipe'))
  assert(tables.includes('doc'))
  original = updated
  // Simulate a pre-feature store whose data and blob values already exist.
  unclassified(ctx, 'previous-schema')
  store = new Store(ctx)
  rows = await read(store)
  assertEquals(rows[0].entity.archetype, original)
  assertEquals((rows[0].doc as { title: string }).title, 'Cake')
  assertEquals((rows[0].recipe as { serves: number }).serves, 5)
  assertEquals(tally(db(ctx), 'entity', isNull(col('archetype'))), 0)
  // Schema stamp prevents the next wake from rescanning/backfilling rows.
  let stamp = slot(ctx, 'schema')
  store = new Store(ctx)
  assertEquals((await read(store))[0].entity.archetype, original)
  assertEquals(slot(ctx, 'schema'), stamp)
  await post(store, '/apply', [{ entity: { eid: CAKE }, recipe: null }], owner)
  assertEquals((await read(store)).length, 0)
  let without = await (await get(store, '/query?q=.doc', owner))
    .json() as Bundle[]
  assert(
    without.find((b) => b.entity.eid == CAKE)?.entity.archetype != original,
  )
})

test('app archetype descriptors are read-only and vocabulary extension tracks new shapes', async () => {
  let { ctx, store } = await recipe()
  let vocab = await post(
    store,
    '/vocab',
    '{"archetype":{"tables":"text"}}',
    owner,
  )
  assertEquals(vocab.status, 400)
  await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 2 },
  }], owner)
  let descriptors = await (await get(store, '/query?q=.archetype', owner))
    .json() as Bundle[]
  let before = JSON.stringify(descriptors)
  let [row] = await (await get(store, '/query?q=.recipe', owner))
    .json() as Bundle[]
  let descriptor = descriptors.find((b) => b.entity.eid == row.entity.archetype)
  assert(descriptor)
  let tables = held(descriptor)
  assert(tables.includes('recipe'))
  assert(!tables.includes('doc'))
  // Descriptor facets are non-wire: both echoes and edits are ignored.
  let echoed = await post(store, '/apply', [{
    entity: descriptor.entity,
    archetype: descriptor.archetype,
  }], owner)
  assertEquals(echoed.status, 200)
  let ignored = await post(store, '/apply', [{
    entity: descriptor.entity,
    archetype: { tables: JSON.stringify([...tables, 'doc'].sort()) },
  }], owner)
  assertEquals(ignored.status, 200)
  assertEquals(
    JSON.stringify(
      await (await get(store, '/query?q=.archetype', owner)).json(),
    ),
    before,
  )
  let extended = await post(
    store,
    '/vocab',
    '{"$defs": {"recipe": {"properties": {"serves": {"type": "number"}}}, ' +
      '"specialty": {}}}',
    owner,
  )
  assertEquals(extended.status, 200)
  await post(
    store,
    '/apply',
    [{ entity: { eid: CAKE }, specialty: {} }],
    owner,
  )
  let got = await (await get(store, '/query?q=.recipe%26.specialty', owner))
    .json() as Bundle[]
  assertEquals(got.length, 1)
  assert(got[0].entity.archetype)
  store = new Store(ctx)
  assertEquals(
    (await (await get(store, '/query?q=.recipe%26.specialty', owner)).json())
      .length,
    1,
  )
})
// Append to graph_test.ts after the Worker supplier lands. These stores use
// the existing Durable Object stand-in and ordinary fixture requests only.
test('a Store anatomy supplier observes its own conditional composition without reads', async () => {
  let held = state()
  let store = new Store(held)
  await get(store, '/query?query=.entity')
  let app = store.anatomy()
  assertEquals(app.scope, 'worker')
  assertEquals(app.observed?.commands, true)
  assertEquals(app.observed?.secrets, false)
  assertEquals(app.skills, [])
  assertEquals(app.views, [])
  assertEquals(app.routes, [])
  assert(app.rules.some((r) => r.name == '@yaks/directory/weigh'))
  assert(!app.packages.some((p) => p.name == '@yaks/visualize'))
  let meta = new Store(state(PLATFORM_STORE))
  await meta.fetch(
    new Request('http://store/query?query=.entity', {
      headers: { 'x-store': PLATFORM_STORE, [KIND]: 'directory' },
    }),
  )
  let directory = meta.anatomy()
  assert(!directory.rules.some((r) => r.name == '@yaks/directory/weigh'))
  assert(
    directory.rules.some((r) => r.name == '@yaks/directory/trash'),
  )
  assertEquals(app.comps.length, store.anatomy().comps.length)
})

// An app store still holding the journal's tables, as every app store did from
// cac5e3065 to T-65227: its schema pages read, two writes, then a boot under an
// earlier deploy's stamp, a write and a deploy that adds a property.
let journaled = await (async () => {
  let { ctx, store } = await recipe()
  let drive = db(ctx)
  let rows = (name: string) => drive.query(select({ from: table(name) }))
  // The journal's tables as they stood then, before it kept its words.
  for (let stmt of journalDdl(storeWords('app').vocab)) {
    if (stmt.t == 'create table' && stmt.name != 'journal_word') {
      drive.query(stmt)
    } else if (stmt.t == 'create index' && stmt.on != 'journal_word') {
      drive.query(stmt)
    }
  }
  drive.query({
    t: 'insert',
    into: 'journal_tx',
    cols: ['ts'],
    rows: [[lit('2026-10-04T00:00:00Z')]],
  })
  let before = rows('journal_tx')
  keep(ctx, 'schema', 'journal-enabled-deploy')
  let query = async (line: string) =>
    await (await get(
      store,
      `/query?q=${encodeURIComponent(line)}&live=1`,
      owner,
    )).json() as Bundle[]
  let [schema] = await query('._comp.name=recipe&?doc')
  let props = await query(`._prop.comp=${schema.entity.eid}`)
  let packages = rows('_namespace').map((row) => row.name)
  // A table no write has raised holds nothing either.
  let described = ['_comp', '_prop', '_vocab'].flatMap((name) =>
    named(ctx, { type: 'table', name }).length ? rows(name) : []
  )
  for (let serves of [2, 7]) {
    await post(
      store,
      '/apply',
      [{ entity: { eid: CAKE }, recipe: { serves } }],
      owner,
    )
  }
  let journal = ['journal_tx', 'journal_change', 'journal_field'].map(rows)
  store = new Store(ctx)
  let [cake] = await query(`.recipe&.entity.eid=${CAKE}`)
  let wrote = (await post(store, '/apply', [{
    entity: { eid: CAKE },
    recipe: { serves: 8 },
  }], owner)).status
  let standing = drive.query({ t: 'pragma', name: 'table_list' })
    .map((t) => String(t.name)).filter((name) => name.startsWith('journal_'))
  let pages = [
    ...await query('._comp.name=_tx'),
    ...await query('._comp.name=_change'),
  ]
  await post(
    store,
    '/vocab',
    JSON.stringify({
      $defs: {
        recipe: {
          component: true,
          properties: { serves: { type: 'number' }, spice: { type: 'string' } },
        },
      },
    }),
    owner,
  )
  let spice = await query(`._prop.comp=${schema.entity.eid}&._prop.name=spice`)
  return {
    schema,
    props,
    packages,
    described,
    before,
    journal,
    cake,
    wrote,
    standing,
    pages,
    spice,
  }
})()

test('an app store derives its schema pages when read and stores none', () => {
  equal((journaled.schema.doc as Comp).title, 'recipe')
  ok(journaled.props.some((b) => (b._prop as Comp).name == 'serves'))
  // Only the core session package's version manifest is retained, for its
  // sending migration.
  equal(journaled.packages, ['@yaks/session'])
  equal(journaled.described, [])
})

test("an app store's writes journal nothing", () => {
  equal(journaled.journal, [journaled.before, [], []])
})

test("an app store's next boot keeps an old journal and serves what it holds", () => {
  equal(journaled.standing.sort(), [
    'journal_change',
    'journal_field',
    'journal_tx',
  ])
  equal((journaled.cake.recipe as Comp).serves, 7)
  equal(journaled.wrote, 200)
  equal(journaled.pages, [])
})

test('an app deploy adding a property serves its page at once', () => {
  equal(journaled.spice.length, 1)
})

test(
  'closing a Store with unsaveable wildlife settles, while an eligible final save completes',
  async () => {
    let ctx = state()
    using _db = ctx.storage
    let manifest = JSON.stringify({
      $defs: {
        recipe: { component: true, properties: { serves: { type: 'number' } } },
        position: {
          component: true,
          sync: 'peers',
          durable: 'forever',
          save: '.recipe (!position.at | .position.at<="30s ago")',
          properties: { x: { type: 'number' }, at: { type: 'number' } },
        },
      },
    })
    // A clock of the Store's own, which only this test moves: the runtime's
    // is every other Store's in the process, and theirs run beside this one.
    // A relay message waits on its batch's 16 ms flush, so that one timer
    // runs on the runtime's.
    let at = Date.now()
    let timers = new Map<number, { fn: () => void; at: number }>(), id = 0
    let time: Time = {
      now: () => at,
      timer: (fn, ms) => {
        if (ms == 16) {
          let t = setTimeout(fn, ms)
          return () => clearTimeout(t)
        }
        let mine = --id
        timers.set(mine, { fn, at: at + ms })
        return () => void timers.delete(mine)
      },
    }
    let store = await watched(ctx, manifest, seated, time)
    let tick = (ms: number) => {
      at += ms
      for (let [id, t] of [...timers]) {
        if (t.at <= at) {
          timers.delete(id)
          t.fn()
        }
      }
    }
    await post(store, '/apply', [{
      entity: { eid: CAKE },
      recipe: { serves: 8 },
    }], seated)
    let ws = await watcher(store)
    ctx.live.push(ws)
    let wildlife = Array.from({ length: 4 }, () => crypto.randomUUID())
    // Stored entities without recipe are never eligible, despite the time arm.
    await post(
      store,
      '/apply',
      wildlife.map((eid) => ({ entity: { eid } })),
      seated,
    )
    await store.webSocketMessage(
      ws,
      JSON.stringify({
        relay: [...wildlife, CAKE].map((eid) => ({
          entity: { eid },
          position: { x: 7, at },
        })),
      }),
    )
    await store.webSocketMessage(
      ws,
      JSON.stringify({
        relay: [{ entity: { eid: CAKE }, position: { x: 9, at: at + 1 } }],
      }),
    )
    await store.webSocketClose(ws)
    tick(1000)
    // Only the eligible hero owns a clock retry. The four wildlife values own none.
    assertEquals(timers.size, 1)
    tick(30_000)
    assertEquals(timers.size, 0)
    let rows = await (await get(store, '/query?q=.position', seated))
      .json() as Bundle[]
    assertEquals(rows.map((b) => b.position), [{ x: 9, at: at - 31_000 + 1 }])
    await post(store, '/apply', [{
      entity: { eid: CAKE },
      recipe: { serves: 9 },
    }], seated)
    tick(0)
    assertEquals(timers.size, 0)
    assertEquals((await get(store, '/query?q=.recipe', seated)).status, 200)
  },
  { tags: ['T-65211'] },
)

// Local ordering and durable floors are distinct from independent revocation.
// Each case owns a deployed, booted store; only the request under test is timed.
let policyFixture = async () => {
  let ctx = state()
  let store = await cookbook(ctx, SCHEMA, {
    ...owner,
    access: 'private',
    policy: 8,
  })
  return { ctx, store }
}
for (
  let [standing, v] of [
    ['public mode', { app: APP, access: 'public', policy: 7 }],
    ['owner standing', { ...owner, access: 'private', policy: 7 }],
    ['editor standing', {
      app: APP,
      access: 'open',
      person: ADA,
      role: 'editor',
      policy: 7,
    }],
    ['unversioned mode', { app: APP, access: 'public' }],
  ] as [string, Vouch][]
) {
  let { store } = await policyFixture()
  test(`Store policy rejects stale ${standing} before remembering it`, async () => {
    equal((await get(store, '/query?q=.recipe', v)).status, 503)
  })
}
let privatePolicy = await policyFixture()
test('Store policy retains private mode after rejecting stale standing', async () => {
  equal(
    (await get(privatePolicy.store, '/query?q=.recipe', {
      app: APP,
      access: 'public',
      policy: 7,
    })).status,
    503,
  )
  equal(
    (await get(privatePolicy.store, '/query?q=.recipe', {
      app: APP,
      policy: 8,
      access: 'private',
    })).status,
    401,
  )
})
let currentPolicy = await policyFixture()
test('Store policy accepts current owner standing', async () => {
  equal(
    (await get(currentPolicy.store, '/query?q=.recipe', {
      ...owner,
      policy: 8,
      access: 'private',
    })).status,
    200,
  )
})
let reopenedPolicy = await (async () => {
  let { ctx } = await policyFixture()
  let store = new Store(ctx, {}, undefined, undefined, fixtureLoad)
  await store.door
  return store
})()
test('Store policy retains its durable floor across wake', async () => {
  equal(
    (await get(reopenedPolicy, '/query?q=.recipe', {
      app: APP,
      access: 'public',
      policy: 7,
    })).status,
    503,
  )
})

// The kernel read what it vouches from the directory at a revision, and the
// store takes it at that word: a current request asks the serving copy
// nothing, however often it comes.
// A private cookbook the kernel last vouched for at `policy`, deployed once.
let privateAt = new Map<number, ReturnType<typeof seededState>>()
let authority = async (
  policy: number,
  directory?: (req: Request) => Promise<Response>,
) => {
  let seeded = privateAt.get(policy) ??
    seededState((ctx) =>
      cookbook(withSockets(ctx), SCHEMA, {
        ...owner,
        access: 'private',
        policy,
      })
    )
  privateAt.set(policy, seeded)
  let ctx = withSockets(await seeded())
  let checks = 0, reads = 0
  let copy = {
    valid: () => {
      checks++
      return Promise.resolve(true)
    },
    publish: () => Promise.resolve(true),
    begin: () => Promise.resolve(policy + 1),
    finish: () => Promise.resolve(true),
    put: () => Promise.resolve(false),
    get: () => Promise.resolve(null),
  }
  let store = new Store(
    ctx,
    {
      SERVING_COPY: { idFromName: (name: string) => name, get: () => copy },
      ...directory && {
        STORE: {
          idFromName: (name: string) => name,
          get: () => ({
            fetch: (req: Request) => {
              reads++
              return directory(req)
            },
          }),
        },
      },
    },
    undefined,
    undefined,
    fixtureLoad,
  )
  await store.door
  return { store, ctx, checks: () => checks, reads: () => reads }
}
let current = await authority(10)
let currentOwner = { ...owner, access: 'private', policy: 10 }
let currentAnswers = [
  (await get(current.store, '/query?q=.entity.eid=missing', currentOwner))
    .status,
  (await get(current.store, '/query?q=.entity.eid=missing', currentOwner))
    .status,
]
test('Store takes a current request at the kernel’s word, asking the copy nothing', () => {
  equal({ answers: currentAnswers, checks: current.checks() }, {
    answers: [200, 200],
    checks: 0,
  })
})

// A request read at an older revision than the store has acted on is read
// again from the directory, which a deploy moving it fails for a moment
// (T-127751), and a role the newer revision took away stays gone.
for (
  let [moving, revoked, status] of [
    [false, false, 200],
    [true, false, 200],
    [true, true, 403],
  ] as const
) {
  let tripped = !moving
  let rows: Bundle[] = [
    { entity: { eid: APP }, app: { space: 'space', access: 'private' } },
    ...revoked ? [] : [{
      entity: { eid: 'seat' },
      member: { space: 'space', person: ADA, role: 'owner' },
    }],
  ]
  let f = await authority(11, () => {
    if (!tripped) {
      tripped = true
      return Promise.reject(new Error('Network connection lost.'))
    }
    return Promise.resolve(
      new Response(JSON.stringify(rows), {
        headers: { 'x-yak-directory-revision': '11' },
      }),
    )
  })
  let answer = (await get(f.store, '/query?q=.entity.eid=missing', {
    ...owner,
    access: 'private',
    policy: 10,
  })).status
  test(`Store rereads an older request${moving ? ' past a directory moving for a moment' : ''}${revoked ? ' without restoring a revoked role' : ''}`, () => {
    equal(answer, status)
    ok(f.reads() >= (moving ? 2 : 1))
  })
}

// A stranger at a private published app stands by their browser's visit: the
// sample's viewer, the editor of the store their visit gave them, and nobody
// in anyone else's. A socket outlives the request that opened it, so each of
// its frames asks the directory again (T-492).
let VIA = 'c0000000-0000-4000-8000-000000000003'
let BO = 'd0000000-0000-4000-8000-000000000004'
for (
  let [stranger, demo, visit, answered] of [
    ['signed out, on the sample', 'ada/cookbook', null, true],
    ['signed out, in their own store', 'ada/demo', 'ada/cookbook', true],
    ['signed in, in their own store', 'ada/demo', 'ada/cookbook', true],
    ['signed out, in another’s store', 'ada/demo', 'ada/other', false],
  ] as const
) {
  let person = stranger.startsWith('signed in') ? BO : null
  let rows: Bundle[] = [
    { entity: { eid: SPACE }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: APP },
      app: { space: SPACE, access: 'private' },
      published: { name: 'cookbook', version: 1 },
      demo: { store: demo },
    },
    ...visit
      ? [{ entity: { eid: visitEdge(VIA, APP) }, visit: { store: visit } }]
      : [],
  ]
  // The directory answers what the query asks, and nothing it did not name.
  let vocab = platformVocab()
  let dir = graph({ storage: ram(vocab), vocab })
  await dir.apply(rows, { trusted: true })
  let f = await authority(12, async (req) =>
    Response.json(
      await dir.read(whole(new URL(req.url).searchParams.get('q')!)),
      { headers: { 'x-yak-directory-revision': '12' } },
    ))
  let ws = wire()
  ws.serializeAttachment({
    read: { person, level: visit ? 'editor' : 'viewer' },
    writer: { actor: { ...person ? { by: person } : {}, via: VIA } },
  })
  f.ctx.live.push(ws)
  await f.store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.recipe', id: 'r' }),
  )
  test(`a stranger’s socket at a private published app, ${stranger}, is ${answered ? 'answered' : 'closed'}`, () => {
    equal([ws.sent.length, ws.readyState], answered ? [1, 1] : [0, 2])
  })
}

// A directory whose clock, while it stalls, finds each look later, and the
// stalls filed while `run` asks it. `ask(late)` sends a request stamped that
// long before now.
let stalls = async (
  run: (
    ask: (late?: number) => Promise<Response>,
    clock: { pass: (ms: number) => void; stall: (ms: number) => void },
  ) => Promise<unknown>,
) => {
  let at = Date.now(), stall = 0
  let store = new Store(state(PLATFORM_STORE), {}, undefined, {
    now: () => at += stall,
  })
  let asked = 0
  let ask = (late = 0) =>
    store.fetch(
      new Request(`http://store/query?q=.space%26.limit=${++asked}`, {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          [SENT]: String(at - late),
        },
      }),
    )
  let reported: Bundle[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => Promise.resolve(void reported.push(...rows)),
    },
  }
  await within(env, {}, () =>
    run(ask, {
      pass: (ms) => void (at += ms),
      stall: (ms) => void (stall = ms),
    }), clock())
  return reported.map((row) =>
    (row.error as Comp).tags as Record<string, string>
  )
}

// A request held while the directory ran nothing else waited on its own
// calls out, and the storage confirming its writes.
test('a request held while the directory ran nothing else is not its stall', async () => {
  equal(
    await stalls(async (ask, { pass, stall }) => {
      await ask()
      pass(10_000)
      stall(500)
      await ask()
    }),
    [],
  )
})

// A directory request the directory held a second or more is filed with what
// the directory ran meanwhile; one that only arrived late while it ran
// nothing heavy was held by its caller or the network, and is not.
test('a directory request held a second says what the directory ran meanwhile', async () => {
  // A store whose every look at the clock, while it stalls, finds it later.
  let at = Date.now(), stall = 0
  let store = new Store(state(PLATFORM_STORE), {}, undefined, {
    now: () => at += stall,
  })
  // Each its own line, so no answer comes from what the store kept.
  let asked = 0
  let ask = (late = 0) =>
    store.fetch(
      new Request(`http://store/query?q=.space%26.limit=${++asked}`, {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          [SENT]: String(at - late),
        },
      }),
    )
  let reported: Bundle[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => Promise.resolve(void reported.push(...rows)),
    },
  }
  await within(env, {}, async () => {
    await ask()
    // Well after the store started, which read a great deal.
    at += 10_000
    await ask(1500)
    stall = 500
    await ask()
  }, clock())
  equal(reported.map((row) => (row.error as Comp).fault), ['directory stall'])
  let tags = (reported[0].error as Comp).tags as Record<string, string>
  equal(tags.request, 'directory GET /query')
  ok(Number(tags.held_ms) >= 1000, tags.held_ms)
  // Each request names the query it asked, so a stall leads to it.
  ok(
    /^GET \/query \.space&\.limit=\d+ \d+ rows \d+ ms/.test(tags.ran),
    tags.ran,
  )
})
