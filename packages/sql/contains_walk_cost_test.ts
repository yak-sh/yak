// A substring test whose index names too many owners to drive the read
// narrows the rows an indexed test already walks: a session's entries that
// are not among the owners are passed over on the walk itself, before any
// other component of theirs is read. On the box, a session of 92,670 entries
// read every one's creation stamp and entity to keep its 1,125 calls named
// `~=session` (bug 9adfe3b8).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import {
  col,
  compile,
  type Extension,
  op,
  render,
  select,
  table,
  val,
} from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    session: { component: true, properties: {} },
    entry: {
      component: true,
      unique: [['session', 'seq']],
      properties: {
        session: { type: 'string', ref: 'session', index: true },
        seq: { type: 'number' },
      },
    },
    created: {
      component: true,
      properties: { at: { type: 'number', index: true } },
    },
    call: { component: true, properties: { name: { type: 'string' } } },
  },
})

// An index of call names that finds every owner, never few of them.
let grams: Extension = {
  name: 'grams',
  compile: {},
  contains: (comp, prop, needle) =>
    comp == 'call' && prop == 'name'
      ? {
        owners: select({
          cols: [col('entity')],
          from: table('call'),
          where: op('like', col('name'), val(`%${needle}%`)),
        }),
        few: false,
      }
      : null,
}

let read = () =>
  render(compile(
    parse(
      '.entry.session=run&.created.at>1&.call&.call.name~=session .order=entry.seq .limit=50',
    ),
    vocab,
    // The box's calls and entries, many more than one session's.
    { extend: [grams], census: { held: () => 1e6, largest: () => 1e6 } },
  ))

let said = (eid: string, seq: number, rest: Omit<Bundle, 'entity'> = {}) => ({
  entity: { eid },
  entry: { session: 'run', seq },
  created: { at: 2 },
  ...rest,
})

// A session of three calls, one to each tool, among another session's lines:
// as on the box, `.created.at>1` holds many more rows than one session has.
// `grow` says `n` more lines in it before the calls.
let world = () => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  g.apply([
    { entity: { eid: 'run' }, session: {} },
    { entity: { eid: 'other' }, session: {} },
    ...Array.from({ length: 4096 }, (_, i) => ({
      entity: { eid: `else-${i}` },
      entry: { session: 'other', seq: i },
      created: { at: 2 },
    })),
    said('opened', 1e6, { call: { name: 'session_open' } }),
    said('mailed', 1e6 + 1, { call: { name: 'mail_send' } }),
    said('sent', 1e6 + 2, { call: { name: 'session_send' } }),
  ])
  let lines = 0
  return {
    grow: (n: number) => {
      g.apply(Array.from({ length: n }, () => said(`line-${lines}`, lines++)))
      let before = steps()
      let rows = driver.query(read())
      return { eids: rows.map((r) => r.eid), cost: steps() - before }
    },
  }
}

test('a substring test passes over the walked rows it cannot hold', () => {
  let { grow } = world()
  let small = grow(100), large = grow(500)
  equal([small.eids, large.eids], [['opened', 'sent'], ['opened', 'sent']])
  ok(
    large.cost - small.cost < 500 * 15,
    `${small.cost} then ${large.cost} steps`,
  )
})
