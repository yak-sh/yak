import { line, whole } from '@yaks/query'
import { statements } from '@yaks/sqlite'
// The store mover (mover.ts) through a Store's own doors: rows moved from the
// alarm after boot, a rehearsal that moves nothing, and a failing batch that
// leaves the store serving until fixed code arrives.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { type Bundle, type Comp, graph, Stale, token } from '@yaks/graph'
import { loadVocab, pick, Unknown, type VocabDoc } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { doorOf } from '@yaks/store/door'
import { DIRECTORY, PLATFORM_STORE } from '@yaks/platform/names'
import { rehearsal } from '@yaks/admin/mover'
import { type Rehearsal, type Standing } from '@yaks/store/mover'
import { lit, revision } from '@yaks/sql'
import { Store } from './graph.ts'
import { shapeOf } from './store-schema.ts'
import { KV, SHARING, slotsOf } from '@yaks/store/store-schema'
import { keyed } from '@yaks/sqlite/beside'
import { storage as sqliteStorage } from '@yaks/sqlite'
import { blobRead, blobs, sqliteBlobs } from '@yaks/blob'
import { metaKeywords } from '@yaks/store/manifest-words'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { dispatchMove, dispatchRule } from '@yaks/tools/dispatch-move'
import { batch } from '@yaks/store/mover'
import { type Rule } from '@yaks/store/mover'
import { older, seededState, state } from './testing.ts'
import { driver } from '@yaks/durable-object'
import { bounded, type Options } from '@yaks/durable-object/ceiling'

let NAME = 'ada/notes'
let BATCH = 3

// An app whose rows say a word two ways, the way a rename leaves them.
let WORDS = JSON.stringify({
  $defs: {
    was: { properties: { word: { type: 'string' } } },
    now: { properties: { word: { type: 'string' } } },
  },
})

let rule = (o: Partial<Rule> = {}): Rule => ({
  mark: 'yak/store/now/1',
  find: line`.was`,
  move: (row) => [{
    entity: row.entity,
    was: null,
    now: { word: (row.was as { word: string }).word },
  }],
  live: 'apps',
  ...o,
})

// One app store an older release wrote, holding `n` rows in the old shape,
// and the doors onto it.
let store = async (n: number, ...rules: Rule[]) => {
  return await movingStore(n, {}, rules)
}

let deploy = async (door: ReturnType<typeof doorOf>) => {
  let response = await door('/vocab', { method: 'POST', body: WORDS }, KERNEL)
  assertEquals(response.status, 200, await response.text())
}

let deployed = seededState(async (ctx) => {
  let store = new Store(ctx, {}, [])
  await deploy(doorOf((r) => store.fetch(r), NAME))
})

// `n` rows in the old shape, written through the kernel's door.
let fill = async (meta: ReturnType<typeof metaOf>, n: number) => {
  let rows = Array.from({ length: n }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    was: { word: `w${i}` },
  }))
  for (let i = 0; i < n; i += 100) {
    await meta.apply(rows.slice(i, i + 100) as Bundle[], KERNEL)
  }
}

// The deployed store holding `n` rows, written once for every case that
// starts from as many.
let filled = new Map<number, ReturnType<typeof seededState>>()
let holding = (n: number) => {
  let seeded = filled.get(n) ?? seededState(async (ctx) => {
    let store = new Store(ctx, {}, [])
    let door = doorOf((r) => store.fetch(r), NAME)
    await deploy(door)
    await fill(metaOf(door), n)
  })
  filled.set(n, seeded)
  return seeded()
}

let movingStore = async (
  n: number,
  env: ConstructorParameters<typeof Store>[1],
  rules: Rule[],
  ceiling?: Options,
) => {
  // The ceiling case measures what the initial writes spend in its window.
  let ctx = ceiling ? state() : n ? await holding(n) : await deployed()
  older(ctx)
  let work = Object.assign(ctx, {
    work: ceiling ? undefined : { moveRows: BATCH },
  })
  let bound = bounded(ctx.storage, ceiling ?? {})
  let o = new Store(work, env, rules)
  let fetch = (r: Request) => o.fetch(r)
  let door = doorOf(fetch, NAME)
  let meta = metaOf(door)
  let post = async (path: string, body?: string) =>
    await (await door(path, { method: 'POST', body }, KERNEL)).json()
  if (ceiling) await deploy(door)
  await o.door
  await ctx.settled()
  if (ceiling) await fill(meta, n)
  return {
    wake: (...rules: Rule[]) => o = new Store(work, env, rules),
    schema: () => revision(driver(ctx.storage), 'schema'),
    columns: (name: string) =>
      driver(ctx.storage).query({ t: 'pragma', name: 'table_info', arg: name })
        .map((c) => c.name),
    failDrop: () => {
      let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
      ctx.storage.sql.exec = (sql, ...args) => {
        if (/alter table.*drop column/i.test(sql)) {
          throw new Error('contraction failed')
        }
        return exec(sql, ...args)
      }
      return () => ctx.storage.sql.exec = exec
    },
    alarm: () => o.alarm(),
    /** Spend rows written against the store's ceiling, as its requests do. */
    write: (rowsWritten: number) =>
      bound.count({ shape: () => 'w', rowsRead: 0, rowsWritten, returned: 0 }),
    query: (q: string) => meta.query(whole(q)),
    trash: (eids: string[]) => meta.trash!(eids),
    declare: (doc: unknown) => post('/vocab', JSON.stringify(doc)),
    apply: (rows: Bundle[]) => meta.apply(rows, KERNEL),
    source: (rows: Bundle[], doc: VocabDoc) => {
      let vocab = loadVocab(
        [...shapeOf('app', WORDS).vocab.docs, doc],
        metaKeywords,
      )
      let g = graph({
        vocab,
        plugins: [blobs(vocab, sqliteBlobs(statements(driver(ctx.storage))))],
        storage: sqliteStorage(driver(ctx.storage), vocab, {
          derived: blobRead(vocab),
          // A table comes with its search index, as the Store's own does.
          over: () => shapeOf('app', WORDS).over,
        }),
      })
      return g.apply(rows, { trusted: true })
    },
    moves: async () => (await post('/move')).rules as Standing[],
    held: async () => (await post('/move')).alarm as string | null,
    /** One request's rehearsal, as the store answers it. */
    rehearseOne: (rule = '') =>
      post(`/move?rehearse=1${rule && `&rule=${rule}`}`) as Promise<
        { rules: Rehearsal[]; next?: string }
      >,
    rehearse: async (rule?: string) =>
      (await (await rehearsal(
        (path) => door(path, { method: 'POST' }, KERNEL),
        rule,
      )).json()).rules as Rehearsal[],
  }
}

let count = async (s: { query: (q: string) => Promise<Bundle[]> }, q: string) =>
  (await s.query(q)).length

test('a live rule moves every row from the alarm, and says it is done', async () => {
  let rows = 5 * BATCH
  let s = await store(rows, rule())
  // Woken, a store owing rows says the alarm it will move them from.
  assert(Date.parse(String(await s.held())) <= Date.now())
  let [first] = await s.query('.was')
  for (let i = 0; i < 5 && (await s.moves())[0]?.done == null; i++) {
    await s.alarm()
  }
  let [said] = await s.moves()
  assertEquals([said.moved, said.forwarded, !!said.done], [
    rows,
    undefined,
    true,
  ])
  assertEquals(await count(s, '.was'), 0)
  assertEquals(await count(s, '.now'), rows)
  let [moved] = await s.query(`.entity.eid=${first.entity.eid}&.now`)
  assertEquals(moved.now, first.was)
})

test('a purging rule keeps no copy of what it deletes', async () => {
  let s = await store(
    BATCH + 1,
    rule({
      purge: true,
      move: ({ entity }) => [{ entity, tombstone: {} }],
    }),
  )
  let eids = (await s.query('.was')).map((b) => b.entity.eid)
  assertEquals((await s.rehearse())[0].failed, undefined)
  assertEquals(await count(s, '.was'), BATCH + 1)
  for (let i = 0; i < 5 && (await s.moves())[0]?.done == null; i++) {
    await s.alarm()
  }
  assertEquals(await count(s, '.was'), 0)
  assertEquals(await s.trash(eids), [])
})

test('the alarm keeps each release text once, and says how many it moved', async () => {
  let ctx = await deployed()
  let kv = keyed(driver(ctx.storage), KV)
  let whole = Array.from(
    { length: 60 },
    (_, i): [string, string] => [`tools:r${i}`, `{"n":${i % 2}}`],
  )
  kv.setAll(whole)
  let o = new Store(ctx, {}, [])
  let door = doorOf((r) => o.fetch(r), NAME)
  let said = async () => {
    let r = await door('/move', { method: 'POST' }, KERNEL)
    return ((await r.json()).rules as Standing[]).find((r) =>
      r.mark == SHARING
    )!
  }
  assertEquals((await said()).done, undefined)
  for (let i = 0; i < 5 && !(await said()).done; i++) await o.alarm()
  assertEquals((await said()).moved, 60)
  assertEquals(kv.under('tools:'), [])
  let slots = slotsOf(() => driver(ctx.storage))
  assertEquals(whole.map(([k]) => slots.read(k)), whole.map(([, v]) => v))
})

// A file raised by this code holds no row an older release wrote: the rule
// stands done from the first wake, and a row in its old shape written since
// is a writer's, left where it is.
test('a store this code raises holds each rule done, and moves nothing', async () => {
  let ctx = state('', false)
  let o = new Store(ctx, {}, [rule()])
  let door = doorOf((r) => o.fetch(r), NAME)
  await deploy(door)
  await fill(metaOf(door), BATCH)
  await ctx.settled()
  o = new Store(ctx, {}, [rule()])
  await o.alarm()
  let { rules } = await (await door('/move', { method: 'POST' }, KERNEL)).json()
  let [said] = rules as Standing[]
  assertEquals([said.mark, said.moved, !!said.done], [rule().mark, 0, true])
  assertEquals((await metaOf(door).query(whole('.was'))).length, BATCH)
})

test('a rehearsal says what a rule would move, and moves nothing', async () => {
  let rows = 5 * BATCH
  let s = await store(rows, rule({ live: undefined }))
  let [r] = await s.rehearse()
  assertEquals([r.rows, r.moved, r.failed], [rows, rows, undefined])
  await s.alarm()
  assertEquals(await count(s, '.was'), rows)
  let [said] = await s.moves()
  assertEquals([said.live, said.done], [false, undefined])
})

test('a failing batch unwinds, the store serves, and a fix finishes it', async () => {
  let broken = rule({
    move: (row) => {
      if ((row.was as { word: string }).word == 'w0') throw new Error('no')
      return rule().move(row)
    },
  })
  let s = await store(5, broken)
  assertEquals((await s.rehearse())[0].failed, 'no')
  await s.alarm()
  assertEquals((await s.moves())[0].failed, 'no')
  assertEquals(await count(s, '.was'), 5)
  s.wake(rule())
  await s.alarm()
  assertEquals(await count(s, '.now'), 5)
  assert((await s.moves())[0].done)
})

test('a rule reading words a store does not speak is done there', async () => {
  let s = await store(1, rule({ find: line`.nowhere` }))
  assertEquals((await s.rehearse())[0].unspoken, 'nowhere')
  await s.alarm()
  let [said] = await s.moves()
  assertEquals([said.unspoken, said.moved, !!said.done], ['nowhere', 0, true])
})

// d9f015365 refused `.effect.attempts=0` as `Unknown`, in stores that speak
// both words, and the dead-mail mover took that for a store with no mail.
test('a rule refused in words the store speaks fails its batch', () => {
  let refusing = (speaks: boolean) => ({
    read: () => {
      throw new Unknown('effect.entity', 'unknown property: effect.entity')
    },
    rows: () => [],
    apply: () => [],
    tx: <T>(body: () => T) => body(),
    speaks: () => speaks,
  })
  let attempts = rule({ find: line`.effect.attempts=0` })
  assertThrows(() => batch(refusing(true), attempts, null, 5), Unknown)
  assertEquals(
    batch(refusing(false), attempts, null, 5).unspoken,
    'effect.entity',
  )
})

let dispatchStore = async () => {
  let s = await store(0, dispatchRule)
  await s.declare(pick(kernelDoc, ['admitted', 'waiting']))
  await s.apply(['actor', 'run', 'other', 'another'].map((eid) => ({
    entity: { eid },
    doc: { title: eid },
  })))
  return s
}

let legacy = (state: string, eid = state): Bundle => ({
  entity: { eid },
  dispatch: { state, args: '{"prompt":"keep me","cwd":"/scratch"}', order: 7 },
  admitted: { at: '2026-09-01T00:00:00.000Z', by: 'actor', via: 'run' },
  waiting: { at: '2026-09-02T00:00:00.000Z', by: 'actor', via: 'run' },
  doc: { title: 'unrelated words' },
})

let states = ['queued', 'active', 'waiting', 'settled']

test('dispatch rehearsal rule converts all four states and keeps the envelope', async () => {
  assertEquals(dispatchRule.live, undefined)
  assertEquals(
    dispatchRule.find,
    '.dispatch.state=queued,active,waiting,settled&*',
  )
  let s = await dispatchStore()
  await s.apply([
    ...states.map((state) => legacy(state)),
    legacy('future'),
    { entity: { eid: 'already' }, dispatch: { args: 'unchanged', order: 0 } },
  ])
  let rows = await s.query(dispatchRule.find)
  assertEquals(rows.map((b) => b.entity.eid).sort(), [...states].sort())
  await s.apply(rows.flatMap(dispatchMove))
  for (let state of states) {
    let [row] = await s.query(`.entity.eid=${state}&*`)
    let dispatch = row.dispatch as Comp | undefined
    assertEquals(dispatch?.state ?? null, null)
    assertEquals(!!row.admitted, state == 'active')
    assertEquals(!!row.waiting, state == 'waiting')
    let before = rows.find((b) => b.entity.eid == state)!
    assertEquals(row.doc, before.doc)
    if (state == 'active') assertEquals(row.admitted, before.admitted)
    if (state == 'waiting') assertEquals(row.waiting, before.waiting)
    if (state == 'settled') assertEquals(dispatch, undefined)
    else {
      assertEquals(dispatch?.args, (legacy(state).dispatch as Comp).args)
      assertEquals(dispatch?.order, 7)
    }
    assertEquals(dispatchMove(row), [])
  }
  assertEquals(await s.query(dispatchRule.find), [])
  let [future] = await s.query('.entity.eid=future&*')
  assertEquals((future.dispatch as Comp).state, 'future')
  assertEquals(dispatchMove(future), [])
  assertEquals(dispatchMove({ entity: { eid: 'absent' } }), [])
  let [already] = await s.query('.entity.eid=already&*')
  assertEquals((already.dispatch as Comp).args, 'unchanged')
  assertEquals((already.dispatch as Comp).order, 0)
  assertEquals(dispatchMove(already), [])
})

test('dispatch conversion creates missing marks without changing empty envelopes', async () => {
  let s = await dispatchStore()
  await s.apply(states.map((state) => ({
    entity: { eid: state },
    dispatch: { state, args: '', order: 0 },
  })))
  let rows = await s.query(dispatchRule.find)
  let applied = await s.apply(rows.flatMap(dispatchMove))
  for (let state of states) {
    if (state == 'settled') {
      assert(applied.find((b) => b.entity.eid == state)?.tombstone)
      assertEquals(await s.query('.entity.eid=settled&*'), [])
      continue
    }
    let [row] = await s.query(`.entity.eid=${state}&*`)
    assertEquals(!!row.admitted, state == 'active')
    assertEquals(!!row.waiting, state == 'waiting')
    let dispatch = row.dispatch as Comp
    assertEquals([dispatch.state, dispatch.args, dispatch.order], [
      undefined,
      '',
      0,
    ])
  }
})

test('dispatch guards include absent envelope and mark properties', () => {
  let row: Bundle = { entity: { eid: 'bare' }, dispatch: { state: 'queued' } }
  assertEquals(dispatchMove(row), [{
    entity: row.entity,
    dispatch: { state: null },
    admitted: null,
    waiting: null,
    $was: {
      dispatch: { state: token('queued'), args: null, order: null },
      admitted: { at: null, by: null, via: null },
      waiting: { at: null, by: null, via: null },
    },
  }])
})

test('dispatch rehearsal rolls back and an alarm never activates it', async () => {
  let s = await dispatchStore()
  await s.apply(states.map((state) => legacy(state)))
  let before = await s.query('*')
  let [r] = await s.rehearse()
  assertEquals([r.mark, r.rows, r.moved, r.failed], [
    dispatchRule.mark,
    4,
    4,
    undefined,
  ])
  assertEquals(await s.query('*'), before)
  await s.alarm()
  assertEquals(await s.query('*'), before)
  let [said] = await s.moves()
  assertEquals([said.live, said.done], [false, undefined])
})

test('dispatch conversion refuses changes to the old state, envelope or marks', async () => {
  let s = await dispatchStore()
  let changes = {
    dispatch: { state: 'waiting', args: 'new input', order: 8 },
    admitted: { at: '2026-09-03T00:00:00.000Z', by: 'other', via: 'another' },
    waiting: { at: '2026-09-03T00:00:00.000Z', by: 'other', via: 'another' },
  }
  for (let [comp, props] of Object.entries(changes)) {
    for (let [prop, value] of Object.entries(props)) {
      let eid = `${comp}-${prop}`
      let other = `${eid}-other`
      await s.apply([legacy('settled', eid), legacy('queued', other)])
      let [row] = await s.query(`.entity.eid=${eid}&*`)
      let [untouched] = await s.query(`.entity.eid=${other}&*`)
      let patch = [...dispatchMove(untouched), ...dispatchMove(row)]
      await s.apply([{ entity: { eid }, [comp]: { [prop]: value } }])
      let changed = await s.query(`.entity.eid=${eid}&*`)
      await assertRejects(() => s.apply(patch), Stale, `${comp}.${prop}`)
      assertEquals(await s.query(`.entity.eid=${eid}&*`), changed)
      assertEquals(await s.query(`.entity.eid=${other}&*`), [untouched])
    }
  }
  for (let mark of ['admitted', 'waiting']) {
    let eid = `new-${mark}`
    await s.apply([{ entity: { eid }, dispatch: { state: 'queued' } }])
    let [row] = await s.query(`.entity.eid=${eid}&*`)
    let patch = dispatchMove(row)
    await s.apply([{
      entity: { eid },
      [mark]: { at: '2026-09-03T00:00:00.000Z' },
    }])
    let changed = await s.query(`.entity.eid=${eid}&*`)
    await assertRejects(() => s.apply(patch), Stale, `${mark}.at`)
    assertEquals(await s.query(`.entity.eid=${eid}&*`), changed)
  }
  // A writer after conversion can restore state: guards cannot stop that.
  // This is why the rule stays rehearsal-only until old writers are gone.
  await s.apply([legacy('active', 'old-writer')])
  let [row] = await s.query('.entity.eid=old-writer&*')
  await s.apply(dispatchMove(row))
  await s.apply([{ entity: row.entity, dispatch: { state: 'queued' } }])
  let [written] = await s.query('.entity.eid=old-writer&*')
  assertEquals((written.dispatch as Comp).state, 'queued')
  assertEquals(
    (await s.query(`${dispatchRule.find}&.entity.eid=old-writer`))
      .length,
    1,
  )
  await s.apply(dispatchMove(written))
  let [converted] = await s.query('.entity.eid=old-writer&*')
  assertEquals(converted.admitted, undefined)
  assertEquals((converted.dispatch as Comp).state ?? null, null)
})

test('source reads do not move or count sources, and rehearsal rolls back', async () => {
  let source = crypto.randomUUID()
  let reading = rule({
    live: undefined,
    move: (row, read) => {
      assert(read)
      let [from] = read(line`.entity.eid=${source}&.now`)
      return [{
        entity: row.entity,
        was: null,
        now: from.now,
      }]
    },
  })
  let rows = BATCH + 1
  let s = await store(rows, reading)
  await s.apply([{ entity: { eid: source }, now: { word: 'source' } }])
  let before = await s.query(`.entity.eid=${source}`)
  let [r] = await s.rehearse()
  assertEquals([r.rows, r.moved, r.batches, r.failed], [
    rows,
    rows,
    2,
    undefined,
  ])
  assertEquals(await count(s, '.was'), rows)
  assertEquals(await count(s, '.now'), 1)
  assertEquals(await s.query(`.entity.eid=${source}`), before)
  s.wake({ ...reading, live: 'apps' })
  await s.alarm()
  let [said] = await s.moves()
  assertEquals([said.moved, !!said.done], [rows, true])
  assertEquals(await count(s, '.was'), 0)
  assertEquals(await count(s, '.now.word=source'), rows + 1)
  assertEquals(await s.query(`.entity.eid=${source}`), before)
})

let contracting = () =>
  rule({
    find: line`.was.word`,
    move: (
      row,
    ) => [{
      entity: row.entity,
      was: { word: null },
      now: { word: (row.was as Comp).word },
    }],
    drop: ['was.word'],
  })

// A platform word's retired column, shed with no row to rewrite.
let shedding: Rule = {
  mark: 'yak/store/shed/1',
  stores: 'directory',
  live: 'all',
  find: line`.commit&*`,
  move: () => [],
  drop: ['commit.sha'],
}

test('mover contraction waits for the last value and rehearsal restores the column', async () => {
  let rows = 6 * BATCH
  let s = await store(rows, contracting())
  let [rehearsed] = await s.rehearse()
  assertEquals([rehearsed.moved, rehearsed.failed], [rows, undefined])
  assert(s.columns('was').includes('word'))
  assertEquals(await count(s, '.was.word'), rows)
  await s.alarm()
  assert(s.columns('was').includes('word'))
  assertEquals(await count(s, '.was.word'), BATCH)
  await s.alarm()
  assert(!s.columns('was').includes('word'))
  assertEquals(await count(s, '.now'), rows)
  assertEquals(await count(s, '.was'), rows)
  let [said] = await s.moves()
  assertEquals([said.moved, !!said.done], [rows, true])
  s.wake(contracting())
  await s.alarm()
  assert(!s.columns('was').includes('word'))
  assertEquals((await s.moves())[0].moved, rows)

  // A core word has already contracted its declaration. Its retired column
  // must contract through the mover without giving that column back to callers.
  let ctx = state(PLATFORM_STORE)
  older(ctx)
  let own = new Store(ctx, {}, [shedding])
  let door = doorOf((r) => own.fetch(r), DIRECTORY)
  let meta = metaOf(door)
  let eid = '0123456789012345678901234567890123456789'
  let repo = 'https://ada.yaks.app/notes.git'
  await meta.apply([
    { entity: { eid: repo }, repository: { origin: repo } },
    { entity: { eid }, commit: { repo, message: 'Ship' } },
  ], KERNEL)
  let sql = driver(ctx.storage)
  sql.query({
    t: 'alter table',
    table: 'commit',
    add: { name: 'sha', type: 'text' },
  })
  sql.query({ t: 'update', table: 'commit', set: { sha: lit(eid) } })
  let columns = () =>
    sql.query({ t: 'pragma', name: 'table_info', arg: 'commit' }).map((c) =>
      c.name
    )
  let move = async (rehearse = false) =>
    (await (await door(`/move${rehearse ? '?rehearse=1' : ''}`, {
      method: 'POST',
    }, KERNEL)).json()).rules
  let before = await meta.query('.commit&*')
  let [proof] = await move(true)
  assertEquals([proof.moved, proof.failed], [1, undefined])
  assert(columns().includes('sha'))
  assertEquals(await meta.query('.commit&*'), before)
  await own.alarm()
  assert(!columns().includes('sha'))
  assertEquals(await meta.query('.commit&*'), before)
  own = new Store(ctx, {}, [shedding])
  assertEquals(await meta.query('.commit&*'), before)
  assertEquals(
    (await meta.query(line`.commit.repo.repository.origin=${repo}`)).map((b) =>
      b.entity.eid
    ),
    [eid],
  )
  assertEquals((await move())[0].moved, 1)
})

test('a store rehearses one rule a request and names the next', async () => {
  let marks = ['yak/store/one/1', 'yak/store/two/1'] as const
  let s = await store(1, ...marks.map((mark) => rule({ mark })))
  let first = await s.rehearseOne()
  assertEquals(first.rules.map((r) => r.mark), [marks[0]])
  assertEquals(first.next, marks[1])
  let all = await s.rehearse()
  assertEquals(all.slice(0, 2).map((r) => [r.mark, r.moved]), [
    [marks[0], 1],
    [marks[1], 1],
  ])
  assertEquals(new Set(all.map((r) => r.mark)).size, all.length)
  assertEquals((await s.rehearse(marks[1])).map((r) => r.mark), [marks[1]])
  assertEquals(await s.rehearse('yak/store/none/1'), [])
})

test('a refused contraction unwinds its data batch and retries after wake', async () => {
  let s = await store(1, contracting())
  let restore = s.failDrop()
  try {
    let [rehearsed] = await s.rehearse()
    assertEquals(rehearsed.failed, 'contraction failed')
    await s.alarm()
    assertEquals(await count(s, '.was.word'), 1)
    assertEquals(await count(s, '.now'), 0)
    assert(s.columns('was').includes('word'))
    assertEquals((await s.moves())[0].failed, 'contraction failed')
  } finally {
    restore()
  }
  s.wake(contracting())
  await s.alarm()
  assertEquals(await count(s, '.now'), 1)
  assert(!s.columns('was').includes('word'))
})

test('a mover past its share of a window waits for the window to end', async () => {
  let at = { t: 0 }
  let s = await movingStore(120, {}, [rule()], {
    now: () => at.t,
    windows: [{ ms: 60_000, read: 1e9, written: 1_000 }],
  })
  s.write(500)
  await s.alarm()
  at.t = 59_999
  await s.alarm()
  assertEquals(await count(s, '.was'), 120)
  at.t = 60_000
  await s.alarm()
  assertEquals(await count(s, '.was'), 0)
})

// Store setup and alarms are fixture preparation; the timed test checks their
// captured interface answers, including delivery-time observations.
let proof = async (
  name: string,
  run: (
    equal: (actual: unknown, expected: unknown) => void,
    ok: (value: unknown) => void,
  ) => Promise<void>,
) => {
  let checks: (() => void)[] = []
  await run(
    (actual, expected) => {
      let observed = structuredClone(actual),
        wanted = structuredClone(expected)
      checks.push(() => assertEquals(observed, wanted))
    },
    (value) => checks.push(() => assert(value)),
  )
  test(name, () => {
    for (let check of checks) check()
  })
}

await proof(
  'contracting absent columns keeps the serving schema and warmed reads',
  async (equal, ok) => {
    let s = await store(
      1,
      rule({
        find: line`.now`,
        move: () => [],
        drop: ['now.earlier', 'missing.earlier'],
      }),
    )
    let before = await s.query('.was&*')
    equal(await s.query('.was&*'), before)
    let schema = s.schema()
    await s.alarm()
    let [moved] = await s.moves()
    equal([moved.moved, moved.failed], [0, undefined])
    ok(moved.done)
    equal(s.schema(), schema)
    equal(await s.query('.was&*'), before)
  },
)

let forwarding = (): Rule & { forward: (row: Bundle) => Bundle[] } => ({
  ...rule(),
  forward: (row) => [{ entity: row.entity, now: row.was }],
})

await proof(
  'a mover forwards durably before removal and rehearsal never sends',
  async (equal) => {
    let sent: Bundle[][] = []
    let s = await movingStore(1, {
      ERRORS: {
        send: async (rows) => {
          equal(await count(s, '.was'), 1)
          sent.push(rows)
        },
      },
    }, [forwarding()])
    let before = await s.query('*')
    let rehearsed = (await s.rehearse())[0]
    equal([rehearsed.moved, rehearsed.forwarded], [1, 1])
    equal(sent, [])
    equal(await s.query('*'), before)
    await s.alarm()
    equal(sent.length, 1)
    equal(
      sent[0].map((b) => b.entity.eid),
      before.filter((b) => b.was).map((b) => b.entity.eid),
    )
    equal(await count(s, '.was'), 0)
    let moved = (await s.moves())[0]
    equal([moved.moved, moved.forwarded], [1, 1])
  },
)

await proof(
  'a failed mover delivery retains source rows and retries the same identities',
  async (equal) => {
    let sent: Bundle[][] = [], fail = true
    let s = await movingStore(1, {
      ERRORS: {
        send: (rows) => {
          sent.push(rows)
          return fail
            ? Promise.reject(new Error('queue unavailable'))
            : Promise.resolve()
        },
      },
    }, [forwarding()])
    let before = await s.query('*')
    await s.alarm()
    equal(await s.query('*'), before)
    equal((await s.moves())[0].failed, 'queue unavailable')
    let failed = (await s.moves())[0]
    equal([failed.moved, failed.forwarded], [0, 0])
    fail = false
    s.wake(forwarding())
    await s.alarm()
    equal(sent.length, 2)
    equal(sent[1], sent[0])
    equal(await count(s, '.was'), 0)
    let moved = (await s.moves())[0]
    equal([moved.moved, moved.forwarded], [1, 1])
  },
)

await proof(
  'a mover reads retired sources, forwards selected rows and restores indexes after contraction',
  async (equal, ok) => {
    let source: VocabDoc = {
      $defs: {
        now: {
          component: true,
          extends: true,
          type: 'object',
          properties: { earlier: { type: 'string' } },
        },
      },
    }
    let moving: Rule = {
      mark: 'yak/store/retired-source/1',
      find: line`.now.earlier&*`,
      source,
      move: (row) => [{
        entity: row.entity,
        now: row.output
          ? { earlier: null, word: (row.now as Comp).earlier }
          : null,
        $was: {
          now: {
            earlier: token((row.now as Comp).earlier),
            word: token((row.now as Comp).word),
          },
        },
      }],
      forward: (row) =>
        row.output ? [] : [{
          entity: row.entity,
          now: { word: (row.now as Comp).earlier },
        }],
      drop: ['now.earlier'],
    }
    let sent: Bundle[][] = []
    let s = await movingStore(0, {
      ERRORS: {
        send: (rows) => {
          sent.push(rows)
          return Promise.resolve()
        },
      },
    }, [moving])
    await s.source([
      {
        entity: { eid: 'local' },
        output: {},
        content: { body: 'keep the whole content' },
        now: { earlier: 'kept' },
      },
      {
        entity: { eid: 'transfer' },
        doc: { title: 'preserved beside transferred data' },
        now: { earlier: 'sent' },
      },
    ], source)
    equal((await s.query('preserved')).map((b) => b.entity.eid), ['transfer'])
    let before = await s.query('*')
    equal(
      (before.find((b) => b.entity.eid == 'local')!.now as Comp).earlier,
      undefined,
    )
    let [rehearsed] = await s.rehearse()
    equal([
      rehearsed.rows,
      rehearsed.moved,
      rehearsed.forwarded,
      rehearsed.failed,
    ], [2, 2, 1, undefined])
    equal(sent, [])
    equal(await s.query('*'), before)
    ok(s.columns('now').includes('earlier'))
    s.wake({ ...moving, live: 'apps' })
    await s.alarm()
    equal(
      sent.map((rows) =>
        rows.map((row) => ({ entity: { eid: row.entity.eid }, now: row.now }))
      ),
      [
        [{ entity: { eid: 'transfer' }, now: { word: 'sent' } }],
      ],
    )
    let [local] = await s.query('.entity.eid=local&*')
    equal(local.now, { word: 'kept' })
    equal((local.content as Comp).body, 'keep the whole content')
    let [transferred] = await s.query('.entity.eid=transfer&*')
    equal((transferred.doc as Comp).title, 'preserved beside transferred data')
    equal(transferred.now, undefined)
    ok(!s.columns('now').includes('earlier'))
    equal((await s.query('preserved')).map((b) => b.entity.eid), ['transfer'])
    await s.apply([{
      entity: { eid: 'transfer' },
      doc: { title: 'search after move' },
    }])
    equal((await s.query('preserved')).length, 0)
    equal((await s.query('search')).map((b) => b.entity.eid), ['transfer'])
    let moved = (await s.moves())[0]
    equal([moved.moved, moved.forwarded], [2, 1])
    await s.alarm()
    equal(sent.length, 1)
    let [again] = await s.rehearse()
    equal([again.rows, again.moved, again.forwarded], [0, 0, 0])
  },
)

await proof(
  'a mover reads a retired word stored under its identity',
  async (equal) => {
    let source: VocabDoc = {
      $defs: {
        gone: {
          $id: `urn:uuid:${crypto.randomUUID()}`,
          component: true,
          type: 'object',
          properties: {
            said: { $id: `urn:uuid:${crypto.randomUUID()}`, type: 'string' },
          },
        },
      },
    }
    let moving = rule({
      mark: 'yak/store/identified-source/1',
      find: line`.gone.said&*`,
      source,
      move: (row) => [{
        entity: row.entity,
        gone: null,
        now: { word: (row.gone as Comp).said },
      }],
    })
    let s = await movingStore(0, {}, [])
    await s.source([{ entity: { eid: 'old' }, gone: { said: 'kept' } }], source)
    // Woken again, the store speaks its own words, never the source's.
    s.wake(moving)
    equal((await s.rehearse())[0].rows, 1)
    await s.alarm()
    let [moved] = await s.query('.entity.eid=old&*')
    equal(moved.now, { word: 'kept' })
  },
)

await proof(
  'mover source guards retain changes made while delivery is in flight',
  async (equal, ok) => {
    let s = await movingStore(1, {
      ERRORS: {
        send: async () => {
          let [row] = await s.query('.was&*')
          await s.apply([{
            entity: row.entity,
            was: { word: 'changed during delivery' },
          }])
        },
      },
    }, [{
      ...forwarding(),
      move: (row) =>
        rule().move(row).map((patch) => ({
          ...patch,
          $was: { was: { word: token((row.was as Comp).word) } },
        })),
    }])
    await s.alarm()
    let [row] = await s.query('.was&*')
    equal((row.was as Comp).word, 'changed during delivery')
    equal(await count(s, '.now'), 0)
    let failed = (await s.moves())[0]
    equal([failed.moved, failed.forwarded], [0, 0])
    ok((await s.moves())[0].failed?.includes('was.word'))
  },
)

await proof(
  'a platform move skips a component declared by the app',
  async (equal) => {
    // It owes what the same store without the rule owes, and moves nothing.
    let s = await store(1, rule({ core: ['was'] })), bare = await store(1)
    equal(await s.rehearse(), await bare.rehearse())
    await s.alarm()
    await bare.alarm()
    equal(await count(s, '.was'), 1)
    equal(await count(s, '.now'), 0)
    let owed = async (o: typeof s) =>
      (await o.moves()).map(({ mark, moved, unspoken }) => ({
        mark,
        moved,
        unspoken,
      }))
    equal(await owed(s), await owed(bare))
  },
)

// A word the store's own vocabulary has let go, read only while its rule moves.
let goneSource: VocabDoc = {
  $defs: {
    gone: {
      component: true,
      type: 'object',
      properties: { source: { type: 'string' }, line: { type: 'number' } },
    },
  },
}
let goneRule: Rule = {
  mark: 'yak/store/gone/1',
  core: ['gone'],
  live: 'apps',
  find: line`.gone`,
  source: goneSource,
  move: (row) => [{ entity: { eid: row.entity.eid }, gone: null }],
  drop: ['gone.source', 'gone.line'],
}

await proof(
  'retired rows are cleared and shed, and a store without them is done',
  async (equal, ok) => {
    let s = await store(0, goneRule)
    await s.source([
      {
        entity: { eid: 'read' },
        doc: { title: 'kept' },
        gone: { source: '/a.jsonl', line: 3 },
      },
      { entity: { eid: 'bare' }, gone: {} },
    ], goneSource)
    let before = await s.query('*')
    let [rehearsed] = await s.rehearse()
    equal([rehearsed.rows, rehearsed.moved, rehearsed.failed], [
      2,
      2,
      undefined,
    ])
    equal(await s.query('*'), before)
    ok(s.columns('gone').includes('source'))
    s.wake(goneRule)
    await s.alarm()
    let [moved] = await s.moves()
    equal([moved.moved, moved.failed, !!moved.done], [2, undefined, true])
    equal(s.columns('gone'), ['entity'])
    equal((await s.query('.entity.eid=read&*'))[0].doc, { title: 'kept' })
    equal((await s.rehearse())[0].rows, 0)

    let fresh = await store(0, goneRule)
    let [none] = await fresh.rehearse()
    equal([none.rows, none.failed, none.unspoken], [0, undefined, 'gone'])
    await fresh.alarm()
    let [done] = await fresh.moves()
    equal([done.moved, done.failed, !!done.done, done.unspoken], [
      0,
      undefined,
      true,
      'gone',
    ])
  },
)
