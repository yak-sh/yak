// A whole found by its parts: `entry.session` says `part: true`, so a query
// asking for a `.session` with words reads what was said in each one.

import { equal, test } from '@yaks/testing'
import { parse } from '@yaks/query'
import { compile, insert, type Stmt } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { fields } from './fields.ts'
import { schema } from './ddl.ts'
import { search } from './compile.ts'
import { mem, raised, SPINE, text, TOMBSTONE } from './testing.ts'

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
      properties: {
        session: {
          type: 'string',
          ref: 'session',
          death: 'cascade',
          part: true,
        },
      },
    },
  },
})

let db = mem()
for (let s of [...TABLES, ...schema(fields(vocab))]) db.query(s)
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
let talk = session('the telnyx number', 'voice calls drop')
let other = session('a telnyx invoice')
let titled = session('lunch')
db.query(
  insert('doc', { entity: Number(titled.slice(1)), title: 'voice plan' }),
)
let often = session('voice voice voice', 'voice')

let found = (q: string) =>
  db.query(compile(parse(q), vocab, { extend: [search(fields(vocab), db)] }))
    .map((r) => String(r.eid))
let sorted = (q: string) => found(q).sort()

test('a session is found by words said anywhere in it', () => {
  equal(sorted('.session telnyx voice'), [talk])
  equal(sorted('.session telnyx'), [talk, other].sort())
})

test('a session is found by its own text too', () => {
  equal(sorted('.session voice'), [talk, titled, often].sort())
})

test('a page of sessions ranks its own text, then the best of their parts', () => {
  equal(found('.session voice .limit=3'), [titled, often, talk])
})

test('a filler word beside a distinctive one does not filter sessions', () => {
  equal(sorted('.session what about the telnyx'), [talk, other].sort())
})

test('words without a session asked for find the entries', () => {
  equal(found('telnyx voice'), [])
  equal(found('voice .entry').length, 3)
})
