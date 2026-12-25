// T-11335: only the history of marked rows goes, and trash keeps its text.
import { equal, test } from '@yaks/testing'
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
import { col, eq, insert, select, table, tally, val } from '@yaks/sql'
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
    ['note', { note: { title: 'Kept' } }],
    ['saved', { entry: {}, memory: {} }],
  ] as [string, Record<string, Comp>][]
) {
  await put({ entity: { eid }, ...held, content: { body: first } })
  await put({ entity: { eid }, content: { body: `${first}${then}` } }, 'bob')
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

let now = build({ content: ['entry', 'result', 'output'] })
let state = async () => {
  let rows = await now.g.get(['line', 'note', 'saved', 'said'])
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
let was = await state()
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
console.log(
  db.query(
    select({ cols: [col('batch'), col('body')], from: table('_yaks_trash') }),
  ),
)

test('a count writes nothing and names what a run would clear', () => {
  equal(untouched, was)
  equal(
    [counted.versions, counted.changes, counted.trashNaming],
    [ran.versions, ran.changes, 1],
  )
})

test('only the history of content on a marked row goes', () => {
  let other = (comps: string[]) => comps.filter((c) => c != 'content')
  // The branch's version is all `line` keeps.
  equal(is.line, {
    ...was.line,
    versions: 1,
    journal: other(was.line.journal),
    spans: ['["note","title"]'],
  })
  equal([is.note, is.saved], [was.note, was.saved])
  equal([is.said.versions, is.said.journal], [0, other(was.said.journal)])
})

test('a saved row that named a version holds the text again', () => {
  equal([ran.trashFilled, ran.trashStillNaming], [1, 0])
  equal((trash.bundles[0].content as Comp).body, answer)
})

test('a second run finds nothing', () => {
  equal(
    [again.versions, again.changes, again.fields, again.spansCleared],
    [0, 0, 0, 0],
  )
})
