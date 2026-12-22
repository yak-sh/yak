// A whole found by what its parts mean: `entry.session` says `part: true`, so
// `.near=X .session` ranks each session by the nearest thing said in it.

import { equal, test } from '@yaks/testing'
import { parse } from '@yaks/query'
import { compile, insert, type Stmt } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { semantic } from './compile.ts'
import { schema } from './ddl.ts'
import { fields } from './fields.ts'
import { sweep } from './sweep.ts'
import { embedder, mem } from './testing.ts'
import { raised, SPINE, text, TOMBSTONE } from '../sqlite/testing.ts'

let id = { name: 'entity', type: 'integer', pk: true } as const
let TABLES: Stmt[] = [
  SPINE,
  TOMBSTONE,
  raised('session', id),
  raised('doc', id, text('title')),
  raised('content', id, text('body')),
  raised('entry', id, { name: 'session', type: 'integer' }),
]

let body = { type: 'string' }
let part = { type: 'string', ref: 'session', death: 'cascade', part: true }
let vocab = loadVocab({
  $defs: {
    entity: { component: true, type: 'object', wire: false, properties: {} },
    session: { component: true, type: 'object', properties: {} },
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string', search: true } },
    },
    content: { component: true, type: 'object', properties: { body } },
    entry: {
      component: true,
      type: 'object',
      search: ['content.body'],
      properties: { session: part },
    },
  },
})

let db = mem()
for (let s of [...TABLES, ...schema()]) db.query(s)
let next = 0
let put = (comp: string, values: Record<string, string | number> = {}) => {
  let n = ++next
  db.query(insert('entity', { id: n, eid: `e${n}` }))
  db.query(insert(comp, { entity: n, ...values }))
  return n
}
let session = (...said: string[]) => {
  let s = put('session')
  for (let body of said) {
    let e = put('entry', { session: s })
    db.query(insert('content', { entity: e, body }))
  }
  return `e${s}`
}
let asked = `e${put('doc', { title: 'telnyx voice number' })}`
// One session says the same near thing many times, more than a first draw
// holds, so the others are found only by drawing past them.
let loud = session(...Array(70).fill('telnyx voice number'))
let near = session('lunch plans', 'the voice number again')
let far = session('a recipe for bread')
await sweep(db, fields(vocab), embedder, next)

let found = (q: string, limit = 3) =>
  db.query(compile(parse(q), vocab, {
    extend: [semantic(db, embedder, { limit })],
  })).map((r) => String(r.eid))

test('.near ranks each session by the nearest thing said in it', () => {
  equal(found(`.near=${asked}&.session&.order=similar`), [loud, near, far])
})

test('a neighbourhood of sessions holds as many as it is asked for', () => {
  equal(found(`.near=${asked}&.session&.order=similar`, 2), [loud, near])
})

test('.near without a session asked for selects the entries', () => {
  equal(found(`.near=${asked}&.entry`).includes(loud), false)
})
