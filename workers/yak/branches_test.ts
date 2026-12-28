// An app store's branches through its kernel doors: its first branch turns
// its versions on, a branch reads main as of its fork under its own writes,
// and a later incarnation composes the versions its data requires.
import { clock, equal, ok, test } from '@yaks/testing'
import { requirements, SHEDDING, shedding } from '@yaks/sqlite'
import { and, col, eq, lit, select, table } from '@yaks/sql'
import { driver } from '@yaks/durable-object'
import { bounded } from '@yaks/durable-object/ceiling'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directory, fetch as directoryFetch, storeName } from './directory.ts'
import { doorOf } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import { KERNEL } from '@yaks/store/meta'
import { Store } from './graph.ts'
import { declared, platform, state } from './testing.ts'

let p = platform('branch probe')
let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
let space = await ownedBy(dir, 'branch-owner', 'branching')
await dir.apply({
  entities: [{
    entity: { eid: '$app' },
    app: {
      slug: 'drafts',
      version: 1,
      space: space.eid,
      store: 'branching/drafts.123456',
      access: 'public',
    },
    doc: { title: 'Drafts' },
  }],
})
let app = (await dir.app(space, 'drafts'))!
await declared(p.env, space, app)
let name = storeName(space, app)
let ask = storeOf(p.env.STORE, name, { eid: app.eid, access: 'public' })
let send = async (path: string, init: RequestInit = {}) => {
  let r = await ask(path, init, KERNEL)
  return { status: r.status, body: r.status == 204 ? null : await r.json() }
}
let post = (path: string, body: unknown) =>
  send(path, { method: 'POST', body: JSON.stringify(body) })
let titles = (rows: { doc?: { title: string } }[]) =>
  rows.map((r) => r.doc?.title).sort()

let kept = crypto.randomUUID(), born = crypto.randomUUID()
await post('/apply', [{ entity: { eid: kept }, doc: { title: 'live' } }])
let ctx = p.states.get(name)!
let required = () => requirements(driver(ctx.storage))
let before = required()
let listed = await send('/branches')
let made = await post('/branches', {})
let id = made.body.branch.id
let wrote = await post(`/branches/${id}/apply`, {
  bundles: [
    { entity: { eid: kept }, doc: { title: 'drafted' } },
    { entity: { eid: born }, doc: { title: 'new' } },
  ],
})
await post('/apply', [{ entity: { eid: kept }, doc: { title: 'live again' } }])
let onIt = await post(`/branches/${id}/query`, { query: '.doc' })
let main = await send('/query?q=.doc')
let changes = await send(`/branches/${id}/changes`)

// A new incarnation over the same object, as a deploy or an eviction makes.
let again = new Store(ctx, p.env)
let reread = await again.fetch(
  new Request(`https://store/branches/${id}/query`, {
    method: 'POST',
    headers: { ...KERNEL, 'x-store': name },
    body: JSON.stringify({ query: '.doc' }),
  }),
)
let rereadRows = await reread.json()
let dropped = await send(`/branches/${id}`, { method: 'DELETE' })
let after = await send('/branches')
let trash = await send('/branches?trash=true')
let restored = await post(`/branches/${id}/restore`, {})
let recovered = await post(`/branches/${id}/query`, { query: '.doc' })
await send(`/branches/${id}`, { method: 'DELETE' })

test('a store keeps no versions until its first branch, and then requires the journal', () => {
  equal(before.includes('@yaks/journal'), false)
  equal(listed.body, { branches: [] })
  equal(made.status, 201)
  ok(required().includes('@yaks/journal'))
})

test('a branch reads main as of its fork under its own writes, and main never sees it', () => {
  equal(wrote.status, 200, JSON.stringify(wrote.body))
  equal(titles(onIt.body.rows), ['drafted', 'new'])
  equal(titles(main.body), ['live again'])
})

test('a branch’s changes are each component it wrote', () =>
  equal(
    changes.body.changes.map((c: { eid: string }) => c.eid).sort(),
    [kept, born].sort(),
  ))

test('a later incarnation composes the versions its data requires', () => {
  equal(reread.status, 200, JSON.stringify(rereadRows))
  equal(titles(rereadRows.rows), ['drafted', 'new'])
})

test('a trashed branch is hidden and returns with its writes on restore', () => {
  equal(dropped.status, 204)
  equal(after.body, { branches: [] })
  equal(trash.body.branches.map((b: { id: number }) => b.id), [id])
  ok(trash.body.branches[0].trashed)
  equal(restored.status, 200)
  equal(restored.body.branch.id, id)
  equal(titles(recovered.body.rows), ['drafted', 'new'])
})

test('a store with more live rows than one pass takes still makes its first branch in one call', async () => {
  let time = clock(Date.now())
  let ctx = { ...state(), work: { seedRows: 8, seedPages: 1 } }
  using _ = ctx.storage
  let store = new Store(ctx, { CLOCK: time })
  let at = doorOf((r) => store.fetch(r), 'branching/many')
  let send = (path: string, body: unknown) =>
    at(path, { method: 'POST', body: JSON.stringify(body) }, KERNEL)
  let deployed = await send('/vocab', {})
  equal(deployed.status, 200, await deployed.text())
  let rows = Array.from({ length: 9 }, (_, n) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: `row ${n}` },
  }))
  let wrote = await send('/apply', rows)
  equal(wrote.status, 200, await wrote.text())
  let pending = send('/branches', {})
  await time.advance(10_000)
  let made = await pending
  let body = await made.json()
  equal(made.status, 201, JSON.stringify(body))
  let fork = await send(`/branches/${body.branch.id}/query`, { query: '.doc' })
  equal(titles((await fork.json()).rows), titles(rows))
  await ctx.settled()
})

test('a first branch waits on its store’s rows, not on rests between their pages', async () => {
  let time = clock(Date.now())
  let ctx = { ...state(), work: { seedRows: 8, seedPages: 1 } }
  using _ = ctx.storage
  let store = new Store(ctx, { CLOCK: time })
  let at = doorOf((r) => store.fetch(r), 'branching/rested')
  let send = (path: string, body: unknown) =>
    at(path, { method: 'POST', body: JSON.stringify(body) }, KERNEL)
  equal((await send('/vocab', {})).status, 200)
  let rows = Array.from({ length: 200 }, (_, n) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: `row ${n}` },
  }))
  equal((await send('/apply', rows)).status, 200)
  let settled = false
  let pending = send('/branches', {}).finally(() => settled = true)
  // Each step is a turn of the event loop, which a pass sets its timer in.
  while (!settled) await time.advance(100)
  let made = await pending
  equal(made.status, 201, await made.text())
  await ctx.settled()
})

test('a first branch takes its store’s first versions whole, and tells no runaway', async () => {
  let time = clock(Date.now())
  let ctx = { ...state(), work: { seedRows: 8, seedPages: 1 } }
  using _ = ctx.storage
  // The test storage counts no rows; here each insert into a table of
  // versions writes 600, so a page fits the mover's share of the window
  // below and the first versions together pass it.
  let { exec } = ctx.storage.sql
  ctx.storage.sql.exec = (query, ...bindings) =>
    Object.assign(exec(query, ...bindings), {
      rowsRead: 0,
      rowsWritten: /^\s*insert into "[^"]*\$versions"/i.test(query) ? 600 : 0,
    })
  let told: string[] = []
  bounded(ctx.storage, {
    windows: [{ ms: 60_000, read: 1e9, written: 1_000 }],
    now: () => time.now(),
    report: (e) => told.push(e.name),
  })
  let store = new Store(ctx, { CLOCK: time })
  let at = doorOf((r) => store.fetch(r), 'branching/taken')
  let send = (path: string, body: unknown) =>
    at(path, { method: 'POST', body: JSON.stringify(body) }, KERNEL)
  equal((await send('/vocab', {})).status, 200)
  let rows = Array.from({ length: 9 }, (_, n) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: `row ${n}` },
  }))
  equal((await send('/apply', rows)).status, 200)
  let pending = send('/branches', {})
  await time.advance(10_000)
  let made = await pending
  equal(made.status, 201, await made.text())
  equal(told, [])
  await ctx.settled()
})

test('a branch door is the kernel’s alone', async () => {
  let r = await ask('/branches', {}, {})
  ok(r.status >= 400, String(r.status))
  await r.body?.cancel()
})

test('a store’s alarm clears the open archetype rows its history no longer keeps', async () => {
  let time = clock(Date.now())
  let ctx = state()
  using _ = ctx.storage
  let first = new Store(ctx, { CLOCK: time })
  let send = (store: Store, path: string, body: unknown) =>
    doorOf((r) => store.fetch(r), 'branching/cleared')(
      path,
      { method: 'POST', body: JSON.stringify(body) },
      KERNEL,
    )
  equal((await send(first, '/vocab', {})).status, 200)
  let rows = Array.from({ length: 9 }, (_, n) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: `row ${n}` },
  }))
  equal((await send(first, '/apply', rows)).status, 200)
  let pending = send(first, '/branches', {})
  await time.advance(10_000)
  equal((await pending).status, 201)
  await ctx.settled()
  // As a store from when main kept a row for what each entity holds.
  let sql = driver(ctx.storage)
  sql.query({
    t: 'insert',
    into: '$archetype$versions',
    cols: ['entity', 'component', '$branch', '$from', '$to'],
    q: select({
      cols: [col('id'), lit('doc'), lit(0), lit(null), lit(0)],
      from: table('entity'),
    }),
  })
  sql.query({
    t: 'update',
    table: 'server_meta',
    set: { v: lit('0') },
    where: eq(col('k'), lit(SHEDDING)),
  })
  let open = () =>
    driver(ctx.storage).query(select({
      cols: [col('entity')],
      from: table('$archetype$versions'),
      where: and(eq(col('$branch'), lit(0)), eq(col('$to'), lit(0))),
    })).length
  ok(open() > 0)
  // The next incarnation arms its alarm as it wakes, and the alarm clears them.
  let next = new Store(ctx, { CLOCK: time })
  await (await doorOf((r) => next.fetch(r), 'branching/cleared')(
    '/query?q=.doc',
    {},
    KERNEL,
  )).body?.cancel()
  await time.advance(1_000)
  await ctx.settled()
  ok(await ctx.storage.getAlarm() != null)
  for (let n = 0; n < 5 && shedding(driver(ctx.storage)); n++) {
    await time.advance(60_000)
    await next.alarm()
    await ctx.settled()
  }
  equal(open(), 0)
  equal(shedding(driver(ctx.storage)), false)
})
