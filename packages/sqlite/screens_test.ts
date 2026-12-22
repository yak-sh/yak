// The ids a reader holds for a screen are what the screen admits, whatever
// another connection wrote since, and following those writes reads only the
// entities they named.
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import {
  col,
  type Driver,
  from,
  lit,
  lt,
  select,
  type Selection,
} from '@yaks/sql'
import { storage } from './mod.ts'
import { storage as reading } from './read-store.ts'
import { open } from './db.ts'
import { open as openRead } from './read-db.ts'
import { owned, screens } from './screens.ts'
import { newest, WRITTEN } from './written.ts'

let comp = (properties = {}) => ({
  component: true,
  type: 'object',
  properties,
})
let vocab = loadVocab([{
  $defs: {
    note: comp({
      body: { type: 'string' },
      by: { type: 'string', ref: 'entity', index: true },
      at: { type: 'string', format: 'date-time' },
    }),
    memo: comp(),
    hidden: comp(),
    late: comp(),
  },
}])

let ada = mint(), bob = mint()
let path = `${Deno.makeTempDirSync()}/graph.db`
let a = open(path), store = storage(a, vocab)
a.query({ t: 'pragma', name: 'synchronous', value: 'off' })
store.install()
store.raise(['note', 'memo', 'hidden'])
let write = (bundles: { entity: { eid: string }; [c: string]: unknown }[]) =>
  store.tx((tx) => tx.patch(bundles as Parameters<typeof tx.patch>[0]))
let note = (eid: string, by: string, rest = {}) => ({
  entity: { eid },
  note: { by, body: 'said' },
  ...rest,
})
write([{ entity: { eid: ada } }, { entity: { eid: bob } }])
let first = mint(), second = mint(), third = mint()
write([note(first, ada), note(second, ada), note(third, bob)])

// The reader, and the statements it ran.
let b = openRead(path), asked: number[] = []
let counted: Driver = Object.assign(Object.create(b), {
  query: (s: Parameters<Driver['query']>[0]) => {
    let rows = b.query(s)
    asked.push(rows.length)
    return rows
  },
})
let reader = reading(counted, vocab)
let line = `(.note.by=${ada}|.memo) !hidden`
let ids = (rows: Iterable<number>) => [...rows].sort((x, y) => x - y)
let held = () => {
  let s = reader.screen(line) as Selection
  return ids(ok(s.held)()!)
}
let fresh = () =>
  ids(
    b.query(select({
      cols: [col('id', 's')],
      from: from(storage(a, vocab).screen(line)!, 's'),
    })).map((r) => Number(r.id)),
  )

test('held ids follow what another connection writes, changes, hides and buries', () => {
  equal(held(), fresh())
  equal(held().length, 2)
  let memo = mint()
  let steps: (() => void)[] = [
    () => write([note(mint(), ada)]),
    () => write([{ entity: { eid: memo }, memo: {} }]),
    () => write([{ entity: { eid: first }, note: { by: bob } }]),
    () => write([{ entity: { eid: second }, hidden: {} }]),
    () => write([{ entity: { eid: second }, hidden: null }]),
    () => write([{ entity: { eid: memo }, memo: null }]),
    // A first write makes the component's table and so moves the schema.
    () => write([note(mint(), ada, { late: {} })]),
    () => store.tx((tx) => tx.remove([{ eid: second }])),
  ]
  for (let step of steps) {
    let before = held()
    step()
    let now = held()
    equal(now, fresh())
    ok(String(now) != String(before))
  }
})

test('following a write reads the entities it named, not the screen', () => {
  write(Array.from({ length: 300 }, () => note(mint(), ada)))
  let all = held().length
  ok(all > 300)
  write([note(mint(), ada)])
  asked.length = 0
  equal(held().length, all + 1)
  ok(Math.max(...asked) < 50, `a statement read ${Math.max(...asked)} rows`)
})

test('a screen past what its caller reads whole answers none', () => {
  let s = reader.screen(line) as Selection
  equal(ok(s.held)(5), null)
  equal((reader.screen('.note.body=said') as Selection).held!(5), null)
})

test('a screen that reads anything but the entity itself is not held', () => {
  let tables = (q: string) => owned(vocab, parse(q))
  equal(tables(line)?.sort(), ['hidden', 'memo', 'note'])
  equal(tables('.note.by=B-7'), undefined)
  equal(tables('.note.by.memo'), undefined)
  equal(tables('.note.at>today'), undefined)
  equal(tables('.note word'), undefined)
  equal(tables(`.entity.eid=${ada}`), undefined)
})

test('a gap the log has pruned past is read whole', () => {
  held()
  write([note(mint(), ada), note(mint(), ada)])
  let last = newest(a)
  a.query({
    t: 'delete',
    from: WRITTEN,
    where: lt(col('seq'), lit(last)),
  })
  equal(held(), fresh())
})

test('a screen is compiled again only once a shape it could name is new', () => {
  let compiles = 0
  let ask = screens(b, vocab)
  let asked = () =>
    ids(
      ask(line, parse(line), () => {
        compiles++
        return reader.screen(line, {})
      })!.held!()!,
    )
  equal(asked(), fresh())
  let first = compiles
  write([note(mint(), ada)])
  equal(asked(), fresh())
  equal(compiles, first)
  write([note(mint(), bob, { memo: {} })])
  equal(asked(), fresh())
  equal(compiles, first + 1)
})
