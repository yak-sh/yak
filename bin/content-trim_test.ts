// T-11335: only the history of marked rows goes, and trash keeps its text.
import { clock, equal, ok, test, throws } from '@yaks/testing'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { edgeKeywords } from '@yaks/edge'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { backed } from '@yaks/journal'
import { history, logFor, plugins, schema } from '@yaks/journal/graph'
import { journalDoc, revise } from '@yaks/journal/vocab'
import { plugins as provenance } from '@yaks/provenance/graph'
import { provenanceDoc } from '@yaks/provenance/vocab'
import {
  and,
  col,
  eq,
  insert,
  scan,
  select,
  table,
  tally,
  val,
} from '@yaks/sql'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { trim } from './content-trim.ts'

let mark = { component: true, properties: {} }
let docs = [journalDoc, provenanceDoc, {
  $defs: {
    content: {
      component: true,
      properties: { body: { type: 'string', store: 'blob' } },
    },
    note: { component: true, properties: { title: { type: 'string' } } },
    entry: mark,
    result: mark,
    output: mark,
    memory: mark,
    expired: mark,
  },
}]
let options = { versions: true, feed: false }
let db = open(':memory:')

let build = (withoutOn = {}) => {
  let vocab = loadVocab(revise(docs, { withoutOn }), [
    edgeKeywords,
    blobKeywords,
  ])
  let derived = blobRead(vocab)
  let store = storage(db, vocab, {
    derived,
    backed: backed(vocab, derived),
    history: history(options),
  })
  for (let s of [...blobSchema(), ...schema({ vocab })]) db.query(s)
  store.install()
  let host = { storage: store, vocab, derived }
  let g = graph({
    storage: store,
    vocab,
    plugins: [
      ...plugins(host, options),
      ...provenance({ vocab }, { journaled: true }),
      blobs(vocab, sqliteBlobs(store.statements)),
    ],
  })
  return { vocab, store, g, log: logFor(host) }
}

let old = build()
await old.g.apply([{ entity: { eid: 'ada' } }, { entity: { eid: 'bob' } }])
let first = 'The first thing this line said, long enough to name. '.repeat(3)
let then = 'What somebody else made of it afterwards, at length. '.repeat(3)
let put = (row: Bundle, by = 'ada') => old.g.apply([{ ...row, $actor: { by } }])
for (
  let [eid, held] of [
    ['line', { entry: {}, note: { title: 'Kept' } }],
    ['safe', { output: {}, note: { title: 'Kept' } }],
    ['note', { note: { title: 'Kept' } }],
    ['saved', { entry: {}, memory: {} }],
  ] as [string, Record<string, Comp>][]
) {
  await put({ entity: { eid }, ...held, content: { body: first } })
  await put({
    entity: { eid },
    content: { body: `${first}${then}` },
    ...(eid == 'safe' ? { note: { title: 'Kept by both' } } : {}),
  }, 'bob')
}
// Text this short stays in trash as itself, and is long enough to name by
// version once cleared.
let answer = 'told '.repeat(12)
await put({ entity: { eid: 'said' }, result: {}, content: { body: answer } })
await put({ entity: { eid: 'said' }, content: null })

let id = (eid: string) =>
  Number(
    db.query(select({
      cols: [col('id')],
      from: table('entity'),
      where: eq(col('eid'), val(eid)),
    }))[0].id,
  )
let versions = (eid: string) =>
  tally(db, 'content$versions', eq(col('entity'), val(id(eid))))
db.query(insert('content$versions', {
  entity: id('line'),
  body: 'branch',
  $branch: 1,
  $to: 0,
}))

let branchTx = Number(
  db.query({
    ...insert('journal_tx', { ts: '2026-12-28', branch: 1 }),
    returning: [col('id')],
  })[0].id,
)
let branchChange = Number(
  db.query({
    ...insert('journal_change', {
      tx: branchTx,
      ordinal: 0,
      entity: id('line'),
      component: 'content',
      operation: 'set',
    }),
    returning: [col('id')],
  })[0].id,
)
db.query(
  insert('journal_field', {
    change: branchChange,
    ordinal: 0,
    field: 'body',
    present: 1,
    value: 'branch',
  }),
)
db.query(insert('$archetype$versions', {
  entity: id('line'),
  component: 'content',
  $branch: 1,
  $to: 0,
}))
let branchRows = () => [
  scan(db, 'journal_tx', eq(col('id'), val(branchTx))),
  scan(db, 'journal_change', eq(col('tx'), val(branchTx))),
  scan(db, 'journal_field', eq(col('change'), val(branchChange))),
  scan(db, 'content$versions', eq(col('$branch'), val(1))),
  scan(db, '$archetype$versions', eq(col('$branch'), val(1))),
]
let branchesBefore = branchRows()

await put({ entity: { eid: 'late' }, result: {}, content: { body: answer } })
await put({ entity: { eid: 'late' }, content: null })
let mine = eq(col('entity'), val(id('late')))
let [oldRow] = scan(db, '_yaks_trash', mine, [
  'rowid',
  'batch',
  'entity',
  'at',
  'body',
])
db.query({ t: 'delete', from: '_yaks_trash', where: mine })
// Temporarily keep this row out of the other tests' trim windows.
db.query(insert('memory', { entity: id('late') }))

let now = build({ content: ['entry', 'result', 'output'] })
let state = async () => {
  let rows = await now.g.get(['line', 'note', 'saved', 'said', 'safe'])
  return Object.fromEntries(rows.map((row) => {
    let { eid } = row.entity
    let fields = (row.authorship as Comp | undefined)?.fields ?? {}
    return [eid, {
      versions: versions(eid),
      journal: [
        ...new Set(
          now.log.history(eid).flatMap((h) => h.deltas.map((d) => d.comp)),
        ),
      ].sort(),
      spans: Object.keys(fields).sort(),
      body: (row.content as Comp | undefined)?.body,
    }]
  }))
}
let input = { storage: now.store, vocab: now.vocab }
let was = await state()
let [beforeTrash] = now.store.trash(['said'])
let rawBefore = scan(db, '_yaks_trash')
let shape = () =>
  scan(
    db,
    '$archetype$versions',
    and(
      eq(col('entity'), val(id('said'))),
      eq(col('component'), val('content')),
    ),
  )
let shapesBefore = shape()
let slowTime = {
  ...clock(),
  now: (() => {
    let n = 0
    return () => n += 2100
  })(),
}

let counted = await trim({ storage: now.store, vocab: now.vocab }, db)
let untouched = await state()
let ran = await trim({ storage: now.store, vocab: now.vocab }, db, {
  write: true,
  window: 1,
  pause: 0,
})
let is = await state()
let again = await trim({ storage: now.store, vocab: now.vocab }, db, {
  write: true,
  pause: 0,
})
let [trash] = now.store.trash(['said'])
let rawAfter = scan(db, '_yaks_trash')
let branchesAfter = branchRows()
let shapesAfter = shape()

test('count changes nothing and predicts the writes', () => {
  equal(untouched, was)
  for (
    let prop of [
      'versions',
      'shapes',
      'changes',
      'trashFilled',
      'spansCleared',
      'attributionHeld',
    ] as const
  ) {
    equal(counted[prop], ran[prop])
  }
  ok(ran.versions > 0 && ran.changes > 0 && ran.shapes > 0)
})

test('only main history of marked content goes; saved memories and other components stay', () => {
  let other = (comps: string[]) => comps.filter((c) => c != 'content')
  equal(is.line, { ...was.line, versions: 1, journal: other(was.line.journal) })
  equal([is.note, is.saved], [was.note, was.saved])
  equal([is.said.versions, is.said.journal], [0, other(was.said.journal)])
  ok(shapesBefore.length > 0)
  equal(shapesAfter, [])
  equal(branchesAfter, branchesBefore)
})

test('keeps at-risk attribution and trims redundant content spans', () => {
  equal(is.line.spans, was.line.spans)
  equal(is.safe.spans, ['["note","title"]'])
  ok(ran.attributionHeld > 0 && ran.writersAtRisk > 0)
})

test('trash reads the exact old text after its version goes, by blob address', () => {
  equal(ran.trashFilled, 1)
  ok(String(rawBefore[0].body).includes('$versions'))
  ok(String(rawAfter[0].body).includes('$text'))
  ok(!String(rawAfter[0].body).includes('$versions'))
  equal(trash, beforeTrash)
  equal((trash.bundles[0].content as Comp).body, answer)
})

test('a second run removes nothing', () => {
  equal([
    again.versions,
    again.shapes,
    again.changes,
    again.fields,
    again.trashFilled,
    again.spansCleared,
  ], [0, 0, 0, 0, 0, 0])
})

test('sees a saved row inserted at a reused rowid after reading the marker page', async () => {
  db.query({ t: 'delete', from: 'memory', where: mine })
  ok(String(oldRow.body).includes('$versions'))
  db.query(insert('_yaks_trash', {
    ...oldRow as Record<string, string | number>,
    body: JSON.stringify({
      entity: { eid: 'late' },
      content: { body: answer },
    }),
  }))
  let earlier = clock()
  let moved = false
  let racing: typeof input = {
    ...input,
    storage: {
      ...input.storage,
      tx: (body, opts) => {
        if (!moved) {
          moved = true
          db.query({ t: 'delete', from: '_yaks_trash', where: mine })
          db.query(insert('_yaks_trash', {
            ...oldRow as Record<string, string | number>,
            batch: 'late replacement',
          }))
        }
        return input.storage.tx(body, opts)
      },
    },
  }
  let result = await trim(racing, db, { write: true, clock: earlier, pause: 0 })
  let [after] = now.store.trash(['late'])
  equal(result.trashFilled, 1)
  equal((after.bundles[0].content as Comp).body, answer)
  equal(after.id, 'late replacement')
  equal(versions('late'), 0)
})

test('counts lock time and stops after the first over-limit window', async () => {
  let out = await trim(input, db, { write: true, window: 1, clock: slowTime })
  equal([out.stopped, out.windows, out.maxMs], [true, 1, 2100])
})

test('refuses a store with an existing branch even when it is trashed', async () => {
  let b = await now.store.branches!.make()
  await now.store.branches!.drop(b.id)
  await throws(
    () => trim(input, db, { write: true }),
    'existing branch',
  )
  await now.store.branches!.restore(b.id)
  await throws(
    () => trim(input, db, { write: true }),
    'existing branch',
  )
})

test('a named branch passes only in the trash and with no writes of its own', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let go = () => trim(input, db, { write: true, pause: 0, forks: [b.id] })
  await throws(go, 'holds writes')
  for (
    let [from, where] of [
      ['journal_field', eq(col('change'), val(branchChange))],
      ['journal_change', eq(col('tx'), val(branchTx))],
      ['journal_tx', eq(col('id'), val(branchTx))],
      ['content$versions', eq(col('$branch'), val(b.id))],
      ['$archetype$versions', eq(col('$branch'), val(b.id))],
    ] as const
  ) db.query({ t: 'delete', from, where })
  equal((await go()).stopped, false)
  await now.store.branches!.restore(b.id)
  await throws(go, 'existing branch')
})

test('trash rows that name no version do not count toward the window limit', async () => {
  let at = eq(col('at'), val('many'))
  for (let i = 0; i < 501; i++) {
    db.query(insert('_yaks_trash', {
      batch: `many ${i}`,
      entity: id('line'),
      at: 'many',
      body: JSON.stringify({ entity: { eid: 'line' } }),
    }))
  }
  equal((await trim(input, db)).trashFilled, 0)
  db.query({ t: 'delete', from: '_yaks_trash', where: at })
})

test('waits for a full log to be cut back, and stops where it is not', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let go = (full: () => boolean, drainMs?: number) =>
    trim(input, db, {
      write: true,
      pause: 0,
      poll: 0,
      forks: [b.id],
      full,
      drainMs,
    })
  let asked = 0
  let short = await go(() => ++asked < 4)
  equal([short.logWaits, short.stopped], [1, false])
  let stuck = await go(() => true, 0)
  equal([stuck.windows, stuck.stopped], [1, true])
  await now.store.branches!.restore(b.id)
})

test('a journal-only trim leaves what past reads, trash and attribution use', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let write = (row: Comp) =>
    now.g.apply([{
      entity: { eid: 'told' },
      ...row,
      $actor: { by: 'ada' },
    } as Bundle])
  // Recorded before the entity took the marker that ends its history.
  await write({ content: { body: first } })
  await write({ content: { body: then } })
  await write({ result: {} })
  let mine = eq(col('entity'), val(id('told')))
  let kept = () => [
    scan(db, 'content$versions', mine),
    scan(db, '$archetype$versions', mine),
    scan(db, 'authorship', mine),
    scan(db, '_yaks_trash'),
  ]
  let told = () =>
    now.log.history('told').flatMap((h) => h.deltas.map((d) => d.comp))
      .filter((c) => c == 'content').length
  let before = kept()
  ok(versions('told') > 1 && told() > 0)
  let go = () =>
    trim(input, db, {
      write: true,
      pause: 0,
      forks: [b.id],
      journalOnly: true,
    })
  let out = await go()
  ok(out.changes > 0)
  equal([out.versions, out.shapes, out.spansCleared], [0, 0, 0])
  equal([kept(), told()], [before, 0])
  equal((await go()).changes, 0)
  await now.store.branches!.restore(b.id)
})

test('a journal-only trim takes a transaction whole or leaves it', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let write = async (rows: Bundle[]) => {
    await now.g.apply(rows)
    return now.log.tip()
  }
  let text = (eid: string, body: string, more = {}): Bundle => ({
    entity: { eid },
    content: { body },
    ...more,
  })
  // Each recorded before its entity took a marker.
  let mixed = await write([text('m1', first, { note: { title: 'A' } })])
  let shared = await write([text('m1', then), text('m2', first)])
  let beside = await write([text('m2', then), text('plain', first)])
  await write([{ entity: { eid: 'm1' }, result: {} }])
  await write([{ entity: { eid: 'm2' }, result: {} }])
  let rows = (seq: number) =>
    scan(db, 'journal_change', eq(col('tx'), val(seq))).length
  let was = [rows(mixed), rows(beside)]
  let go = (write: boolean) =>
    trim(input, db, {
      write,
      window: 1,
      pause: 0,
      forks: [b.id],
      journalOnly: true,
    })
  let count = await go(false)
  let out = await go(true)
  equal([rows(mixed), rows(beside), rows(shared)], [...was, 0])
  equal([out.changes, out.changesMixed], [count.changes, count.changesMixed])
  equal([out.changes, out.ofTool], [2, 2])
  equal((await go(true)).changes, 0)
  await now.store.branches!.restore(b.id)
})

test('a trim of one kind leaves a transaction holding another', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let text = (eid: string): Bundle => ({
    entity: { eid },
    content: { body: `${eid} ${first}` },
  })
  let write = async (rows: Bundle[]) => {
    await now.g.apply(rows)
    return now.log.tip()
  }
  let aged = await write([text('k1')])
  let both = await write([text('k2'), text('k3')])
  let said = await write([text('k4')])
  await write([
    { entity: { eid: 'k1' }, result: {}, expired: {} },
    { entity: { eid: 'k2' }, result: {}, expired: {} },
    { entity: { eid: 'k3' }, result: {} },
    { entity: { eid: 'k4' }, entry: {} },
  ])
  let rows = () =>
    [aged, both, said].map((seq) =>
      scan(db, 'journal_change', eq(col('tx'), val(seq))).length
    )
  let go = (kinds: ('expired' | 'tool' | 'words')[]) =>
    trim(input, db, {
      write: true,
      pause: 0,
      forks: [b.id],
      journalOnly: true,
      kinds,
    })
  let one = await go(['expired'])
  equal([rows(), one.ofExpired, one.changesLater > 0], [[0, 2, 1], 1, true])
  let two = await go(['expired', 'tool'])
  equal([rows(), two.ofExpired, two.ofTool], [[0, 0, 1], 1, 1])
  let three = await go(['expired', 'tool', 'words'])
  equal([rows(), three.ofWords], [[0, 0, 0], 1])
  await now.store.branches!.restore(b.id)
})

test('journal trim keeps whole transactions touching old tombstones with no record of loss', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let text = (eid: string): Bundle => ({
    entity: { eid },
    content: { body: first },
  })
  await now.g.apply([text('old-grave'), text('with-grave')])
  let tx = now.log.tip()
  let grave = id('old-grave')
  await now.g.apply([
    { entity: { eid: 'old-grave' }, entry: {} },
    { entity: { eid: 'with-grave' }, result: {} },
  ])
  // Model a legacy deletion with the marker still present, but without the
  // main shape records that a current deletion would make.
  db.query(
    insert('tombstone', { entity: grave, deleted_at: '2026-12-01T00:00:00Z' }),
  )
  db.query({
    t: 'delete',
    from: '$archetype$versions',
    where: eq(col('entity'), val(grave)),
  })
  let held = () => scan(db, 'journal_change', eq(col('tx'), val(tx))).length
  let go = () =>
    trim(input, db, {
      write: true,
      window: 1,
      pause: 0,
      forks: [b.id],
      journalOnly: true,
    })
  equal(held(), 2)
  let out = await go()
  equal(held(), 2)
  equal(out.changesGraves, 2)
  db.query({
    t: 'delete',
    from: 'tombstone',
    where: eq(col('entity'), val(grave)),
  })
  equal((await go()).changesGraves, 0)
  equal(held(), 0)
  await now.store.branches!.restore(b.id)
})

test('journal trim keeps a value missing from versions and its whole transaction', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let text = (eid: string): Bundle => ({
    entity: { eid },
    content: { body: first },
  })
  await now.g.apply([text('field-owner'), text('field-peer')])
  let linked = now.log.tip()
  await now.g.apply([text('field-free')])
  let free = now.log.tip()
  let changes = (tx: number) =>
    scan(db, 'journal_change', eq(col('tx'), val(tx)))
  let was = changes(linked)
  equal(was.length, 2)
  db.query(insert('journal_field', {
    change: Number(was[0].id),
    ordinal: 0,
    field: 'body',
    present: 1,
    value: JSON.stringify('earlier output only found by expiry here'),
  }))
  let fields = () =>
    scan(db, 'journal_field', eq(col('change'), val(Number(was[0].id))))
  let value = fields()
  await now.g.apply(['field-owner', 'field-peer', 'field-free'].map((eid) => ({
    entity: { eid },
    result: {},
  })))
  let go = (write: boolean) =>
    trim(input, db, {
      write,
      window: 1,
      pause: 0,
      journalOnly: true,
      forks: [b.id],
    })
  for (let write of [false, true]) {
    let counted = await go(write)
    equal([
      counted.changes,
      counted.changesRecorded,
      counted.fields,
      counted.fieldsMissing,
    ], [1, 2, 0, 1])
    equal([changes(linked), fields()], [was, value])
  }
  equal(changes(free), [])
  equal((await go(true)).changes, 0)
  db.query({
    t: 'delete',
    from: 'journal_field',
    where: eq(col('change'), val(Number(was[0].id))),
  })
  equal((await go(true)).changes, 2)
  await now.store.branches!.restore(b.id)
})

test('journal trim sees repeat writes across recorded names and clears only proven copies', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  let bodyWord = now.vocab.prop('content', 'body')?.id ?? 'recorded-body'
  let contentWord = now.vocab.comp('content')?.id ?? 'recorded-content'
  let synonyms = [[bodyWord, 'body'], [contentWord, 'content']]
  for (let [recorded, label] of synonyms) {
    db.query(insert('journal_word', { recorded, label }))
  }
  let fieldRows = (change: number) =>
    scan(db, 'journal_field', eq(col('change'), val(change)))
  let record = async (eid: string, specs: [string, string][]) => {
    await now.g.apply([{ entity: { eid }, content: { body: first } }])
    let tx = now.log.tip(), entity = id(eid)
    let changes = () => scan(db, 'journal_change', eq(col('tx'), val(tx)))
    let address = scan(
      db,
      'content$versions',
      and(eq(col('entity'), val(entity)), eq(col('$branch'), val(0))),
    )[0].body
    ok(typeof address == 'string')
    let before: number[] = []
    for (let [i, [component, field]] of specs.entries()) {
      let change = i == 0 && component == 'content'
        ? Number(changes()[0].id)
        : Number(
          db.query({
            ...insert('journal_change', {
              tx,
              ordinal: i + 1,
              entity,
              component,
              operation: 'upsert',
            }),
            returning: [col('id')],
          })[0].id,
        )
      before.push(change)
      db.query(
        insert('journal_field', {
          change,
          ordinal: 0,
          field,
          present: 1,
          value: JSON.stringify(address),
        }),
      )
    }
    await now.g.apply([{ entity: { eid }, entry: {} }])
    return { changes, fields: () => before.flatMap(fieldRows) }
  }
  let repeated = await record('field-twice', [['content', 'body'], [
    contentWord,
    bodyWord,
  ]])
  let foreign = await record('field-foreign', [['content', 'other']])
  let proven = await record('field-proven', [['content', bodyWord]])
  let kept = [
    repeated.changes(),
    repeated.fields(),
    foreign.changes(),
    foreign.fields(),
  ]
  let go = (write: boolean) =>
    trim(input, db, {
      write,
      window: 1,
      pause: 0,
      journalOnly: true,
      forks: [b.id],
    })
  for (let write of [false, true]) {
    let counted = await go(write)
    equal([
      counted.changes,
      counted.changesRecorded,
      counted.fields,
      counted.fieldsMissing,
    ], [1, 3, 1, 0])
    equal([
      repeated.changes(),
      repeated.fields(),
      foreign.changes(),
      foreign.fields(),
    ], kept)
  }
  equal([proven.changes(), proven.fields()], [[], []])
  equal((await go(true)).changes, 0)
  await now.store.branches!.restore(b.id)
})

test('the live guard can stop the bounded journal writer before a window', async () => {
  let [b] = await now.store.branches!.list()
  await now.store.branches!.drop(b.id)
  for (let eid of ['watched-a', 'watched-b']) {
    await now.g.apply([{ entity: { eid }, content: { body: first } }])
    await now.g.apply([{ entity: { eid }, entry: {} }])
  }
  let go = (guard?: () => Promise<boolean>) =>
    trim(input, db, {
      guard,
      write: true,
      window: 1,
      pause: 0,
      journalOnly: true,
      forks: [b.id],
    })
  let out = await go(() => Promise.resolve(false))
  equal([out.stopped, out.windows, out.changes], [true, 0, 0])
  equal((await go()).changes, 2)
  await now.store.branches!.restore(b.id)
})
