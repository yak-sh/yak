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

// Many moments and few calls, the newest three of them to `session_open`.
// `grow` says `n` more calls and reads the newest three, found by an index
// that lists its owners at no cost here, so the walk's own cost is counted.
let moments = () => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let at = 0
  g.apply(Array.from({ length: 6000 }, () => ({
    entity: { eid: `run-${at}` },
    created: { at: at++ },
    session: {},
  })))
  return (n: number) => {
    g.apply(Array.from({ length: n }, (_, i) => ({
      entity: { eid: `call-${at}` },
      created: { at: at++ },
      call: { name: i < n - 3 ? 'mail_send' : 'session_open' },
    })))
    // SQLite weighs a Bloom filter by the tables' statistics.
    driver.query({ t: 'analyze' })
    let newest: Extension = {
      name: 'grams',
      compile: {},
      contains: () => ({
        owners: select({
          cols: [col('entity')],
          from: table('created'),
          where: op('>=', col('at'), val(at - 3)),
        }),
        few: false,
      }),
    }
    let read = compile(
      parse('.call.name~=session .order=-created.at .limit=3'),
      vocab,
      { extend: [newest], census: { held: () => 1e6, largest: () => 1e6 } },
    )
    let before = steps()
    let eids = driver.query(read).map((r) => r.eid)
    let cost = steps() - before
    equal(eids, [1, 2, 3].map((k) => `call-${at - k}`))
    return cost
  }
}

test('a page of a substring reads its walk, not every row of the component', () => {
  let grow = moments()
  let small = grow(100), large = grow(500)
  ok(large - small < 500, `${small} then ${large} steps`)
})
