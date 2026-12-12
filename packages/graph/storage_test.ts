// The same batches and queries must carry the same graph behavior across
// every storage adapter, including rollback, aliases, and projections.

import { graphTests } from './testing.ts'
import { assert, assertEquals } from '@std/assert'
import { isPromise } from '@yaks/fp'
import { parse } from '@yaks/query'
import type { Bundle, Graph, Plugin, Storage } from '@yaks/graph'
import { after, each } from '@yaks/fp'
import { graph } from '@yaks/graph'
import { only } from '@yaks/graph/read'
import { token } from '@yaks/graph/sha256'
import { whole } from '@yaks/query'
import { preparedStore, shop } from '../sqlite/testing.ts'

/** A bookmark is content-addressed: its eid is derived from what it marks, so
 * two writers recording the same bookmark land on one entity. This is what
 * gives the script an `$alias` whose id is derived rather than minted. */
let bookmarks: Plugin = {
  name: 'bookmarks',
  derive: { bookmark: (comp) => `mark:${comp.of}` },
}

/** The batch nobody wants: a hook that refuses at the last moment inside the
 * transaction, after the patches have gone in. Whatever it wrote must be
 * gone. */
let doorman: Plugin = {
  name: 'doorman',
  hooks: {
    commit: (bundles) => {
      let bad = bundles.some((b) =>
        (b.doc as Record<string, unknown> | undefined)?.title == 'boom'
      )
      if (bad) throw new Error('refused at commit')
      return bundles
    },
  },
}

/** A fresh alias-id counter. Every contender mints from its own, so an entity
 * the batch named rather than identified is comparable across them. */
let counter = (): () => string => {
  let n = 0
  return () => `x${++n}`
}

/** A graph rigged for the script: the shop vocabulary, both plugins, and a
 * counter of its own. Hand it the storage under test. */
let rig = (storage: Storage): Graph =>
  graph({
    storage,
    vocab: shop,
    plugins: [bookmarks, doorman],
    mint: counter(),
  })

/** One step of the script: a batch, and the clock it is applied under. */
type Step = { name: string; bundles: Bundle[]; now?: string }

let AT = '2026-03-01T00:00:00.000Z'

/** The script: everything a batch can do, in the order a shop would do it. */
let script: Step[] = [
  {
    name: 'create',
    bundles: [
      { entity: { eid: 'm1' }, doc: { title: 'Acme' } },
      {
        entity: { eid: 'p1' },
        doc: { title: 'Mug', body: 'holds tea' },
        product: { price: 12, available: true, status: 'live', maker: 'm1' },
        $actor: { by: 'm1' },
      },
      { entity: { eid: 'p2' }, product: { price: 4, status: 'draft' } },
      { entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } },
      {
        entity: { eid: 'u1' },
        doc: { title: 'Reader' },
        bookmark: { of: 'p1' },
      },
    ],
  },
  {
    name: 'patch a property, leave the rest',
    bundles: [{ entity: { eid: 'p1' }, product: { price: 9 } }],
    now: '2026-03-02T00:00:00.000Z',
  },
  {
    name: 'clear a property',
    bundles: [{ entity: { eid: 'p1' }, product: { status: null } }],
  },
  {
    name: 'drop a component',
    bundles: [{ entity: { eid: 'p2' }, product: null }],
  },
  {
    name: 'a reference to nothing brings nothing into being',
    bundles: [{ entity: { eid: 'r5' }, review: { stars: 2, product: 'p5' } }],
  },
  {
    name: 'a bundle of its own does, and numbers it then',
    bundles: [{ entity: { eid: 'p5' }, product: { price: 5 } }],
  },
  {
    name: '$was holds',
    bundles: [{
      entity: { eid: 'p1' },
      doc: { title: 'Mug II' },
      $was: { doc: { title: token('Mug') } },
    }],
  },
  {
    name: '$was has moved: the whole batch is refused',
    bundles: [
      { entity: { eid: 'p9' }, doc: { title: 'never lands' } },
      {
        entity: { eid: 'p1' },
        doc: { title: 'Mug III' },
        $was: { doc: { title: token('Mug') } },
      },
    ],
  },
  {
    name: 'an alias, and an id derived from it',
    bundles: [
      { entity: { eid: '$maker' }, doc: { title: 'Bodge & Sons' } },
      { entity: { eid: '$mark' }, bookmark: { of: '$maker' } },
    ],
  },
  {
    name: 'a hook refuses inside the transaction',
    bundles: [
      { entity: { eid: 'p8' }, doc: { title: 'boom' } },
      { entity: { eid: 'p7' }, product: { price: 1 } },
    ],
  },
  {
    name: 'the number a refused batch minted is handed out again',
    bundles: [{ entity: { eid: 'p6' }, product: { price: 3 } }],
  },
  {
    name: 'a delete takes its dependents with it',
    bundles: [{ entity: { eid: 'p1' }, $delete: true }],
  },
  {
    name: 'a deleted target detaches its referrers',
    bundles: [{ entity: { eid: 'm1' }, $delete: true }],
  },
  {
    name: 'a write that raced the delete is swallowed, and mints nothing',
    bundles: [{
      entity: { eid: 'p1' },
      product: { price: 2, maker: 'x9' },
      $was: { doc: { title: token('Mug II') } },
    }],
  },
  {
    name: 'any other write brings the dead back, and mints what it names',
    bundles: [{ entity: { eid: 'p1' }, product: { price: 1, maker: 'm9' } }],
  },
]

// What both stores must read back — checked after every step, so a difference
// is caught by the batch that made it rather than by the end of the script.
let READS = [
  '.kind=product',
  '.kind=review',
  '.kind=doc&.order=doc.title',
  '.product.price>0',
  '.product.available=1',
  '!product.status',
  '.product.maker',
  '.doc.title~=mug',
]

// Everything named, alive or in its grave: identity, not search.
let NAMED = [
  'm1',
  'p1',
  'p2',
  'r1',
  'u1',
  'p6',
  'p7',
  'p8',
  'p9',
  'r5',
  'p5',
  'm9',
  'x9',
  'x1',
  'mark:x1',
]

// The components a lookup may name: a few, or none (identity and tombstone
// alone). Whatever it names, it answers what the whole lookup does, cut to
// them — asked of every adapter against its own whole answer, for a set of
// entities and for one.
let PICKS = [['doc', 'review'], []]
  .flatMap((names) => [[NAMED, names], [['p1'], names]])

let picked = (g: Graph, whole: Bundle[]) =>
  each(PICKS, null, (_, [eids, names]) =>
    after(g.get(eids, names), (got) => {
      let want = whole.filter((b) => eids.includes(b.entity.eid))
      assertEquals(got, want.map(only(new Set(names))), `get ${eids} ${names}`)
      return null
    }))

// A bundle as every adapter agrees on it: nulls dropped (an absent property and
// a cleared one are the same fact).
let plain = (b: Bundle): Bundle => {
  let out: Bundle = { entity: b.entity }
  for (let [name, value] of Object.entries(b)) {
    if (name == 'entity') continue
    if (value == null || typeof value != 'object') {
      out[name] = value as never
      continue
    }
    out[name] = Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v != null),
    )
  }
  return out
}

let byNum = (bs: Bundle[]) =>
  [...bs].sort((a, b) => (a.entity.num ?? 0) - (b.entity.num ?? 0)).map(plain)

// One batch, and what the graph reported about it: the bundles it returned, or
// the refusal it threw. Either is compared across the two stores.
type Said = { ok?: Bundle[]; err?: string }

// A refusal, however it arrived: a throw from a synchronous graph, a rejection
// from an asynchronous one. Both are the same outcome and compare the same
// way.
let refused = (e: unknown): Said => ({
  err: `${(e as Error).name}: ${(e as Error).message}`,
})

let say = (
  g: Graph,
  bundles: Bundle[],
  now: string,
): Said | Promise<Said> => {
  try {
    let out = g.apply(bundles, { now })
    return out instanceof Promise
      ? out.then((bs) => ({ ok: byNum(bs) }), refused)
      : { ok: byNum(out) }
  } catch (e) {
    return refused(e)
  }
}

let state = (g: Graph) =>
  after(
    each(READS, [] as Bundle[][], (acc, q) =>
      after(g.read(whole(q)), (bs) => [...acc, byNum(bs)])),
    (reads) =>
      after(
        g.get(NAMED),
        (named) =>
          after(picked(g, named), () => ({
            reads,
            named: byNum(named as Bundle[]),
          })),
      ),
  )

/**
 * Run the script through both graphs and assert they never disagree — what
 * each batch returned, and what the store reads back after it. Build each one
 * with {@link rig} so they share vocabulary, plugins and alias counter.
 *
 * Threaded with @yaks/graph's own sync pass-through, so it returns `void` over
 * two synchronous adapters and a promise as soon as either side is
 * asynchronous. Asserting the return is NOT a promise is therefore how a
 * synchronous adapter proves it stayed synchronous through the whole script.
 */
let parity = (a: Graph, b: Graph): void | Promise<void> =>
  after(
    each(script, null, (_, step) =>
      after(say(a, step.bundles, step.now ?? AT), (sa) =>
        after(say(b, step.bundles, step.now ?? AT), (sb) => {
          assertEquals(sa, sb, `returned: ${step.name}`)
          return after(state(a), (ra) =>
            after(state(b), (rb) => {
              assertEquals(ra, rb, `read back: ${step.name}`)
              return null
            }))
        }))),
    () => {},
  )

// ---- what a door selects ---------------------------------------------------
//
// Agreement cannot catch a rule every door gets wrong alike, so each door also
// answers a few queries with the rows they mean: five products made around one
// moment and read at it, compared with a relative time under each operator
// (the boundaries fall exactly on two of them) and a range of them, and a
// boolean compared with `true` and `false`.

let AROUND = Date.parse('2026-03-01T12:00:00.000Z')
let MIN = 60_000

let STOCK: [eid: string, made: number, product: { available?: boolean }][] = [
  ['ago3h', -180 * MIN, { available: true }],
  ['ago1h', -60 * MIN, { available: false }],
  ['ago30m', -30 * MIN, {}],
  ['in30m', 30 * MIN, { available: true }],
  ['in1h', 60 * MIN, { available: false }],
]

let ANSWERS: [query: string, eids: string[]][] = [
  ['.created.at>1-hour-ago', ['ago30m', 'in1h', 'in30m']],
  ['.created.at>=1-hour-ago', ['ago1h', 'ago30m', 'in1h', 'in30m']],
  ['.created.at<1-hour-ago', ['ago3h']],
  ['.created.at<=1-hour-ago', ['ago1h', 'ago3h']],
  ['.created.at=1-hour-ago', ['ago1h', 'ago30m']],
  ['.created.at>in-1-hour', []],
  ['.created.at>=in-1-hour', ['in1h']],
  ['.created.at<in-1-hour', ['ago1h', 'ago30m', 'ago3h', 'in30m']],
  ['.created.at<=in-1-hour', ['ago1h', 'ago30m', 'ago3h', 'in1h', 'in30m']],
  ['.created.at>now', ['in1h', 'in30m']],
  ['.created.at<=now', ['ago1h', 'ago30m', 'ago3h']],
  ['.created.at=2-hours-ago..now', ['ago1h', 'ago30m']],
  ['.created.at=1-hour-ago...in-1-hour', ['ago1h', 'ago30m', 'in30m']],
  ['.product.available=true', ['ago3h', 'in30m']],
  ['.product.available=false', ['ago1h', 'in1h']],
  ['.product.available=true,false', ['ago1h', 'ago3h', 'in1h', 'in30m']],
  ['.product.available!=true', ['ago1h', 'ago30m', 'in1h']],
]

let iso = (ms: number) => new Date(ms).toISOString()

/**
 * Stock a fresh graph (build it with {@link rig}) and assert it selects, for
 * each query, the rows that query means. Threaded like {@link parity}: `void`
 * over a synchronous adapter, a promise over an asynchronous one.
 */
let answers = (g: Graph): void | Promise<void> =>
  after(
    each(STOCK, null, (_, [eid, made, product]) =>
      after(
        g.apply([{ entity: { eid }, product }], {
          now: iso(AROUND + made),
        }),
        () => null,
      )),
    () =>
      after(
        each(ANSWERS, null, (_, [q, want]) =>
          after(g.read(whole(q), { now: AROUND }), (bs) => {
            assertEquals(bs.map((b) => b.entity.eid).sort(), want, q)
            return null
          })),
        () => {},
      ),
  )

let SERIES = { doc: 'D', product: 'P', review: 'R', bookmark: 'B' }

await graphTests(async ({ adapter, store, test }) => {
  test('the same writes and reads agree with SQLite', async () => {
    // D1 leaves human numbers to its consumer.
    let number = adapter == 'd1' ? false : SERIES
    using reference = preparedStore(shop, { number })
    let out = parity(rig(await store(shop, { number })), rig(reference))
    assertEquals(isPromise(out), adapter == 'd1')
    await out
  })

  let stocked = rig(await store(shop))
  test('a graph selects the rows each query means', () => answers(stocked))

  let s = await store(shop)
  await s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'first' }, product: { price: 20 } },
      { entity: { eid: 'second' }, product: { price: 10 } },
      { entity: { eid: 'third' }, product: { price: 30 } },
    ])
  )
  let limited = parse('.product.price>=20 .limit=1')
  test('unordered reads retain filters, limits and separate cached defaults', async () => {
    let any = await s.rows(limited, { unordered: true })
    assertEquals(any.length, 1)
    assert(['first', 'third'].includes(String(any[0].eid)))
    assertEquals(await s.rows(limited), [{ eid: 'third' }])
  })
  for (
    let query of [
      '.product .order=product.price .limit=1',
      '.product .after=second .limit=1',
    ]
  ) {
    let q = parse(query)
    let expected = await s.rows(q)
    test(`unordered leaves requested sequences intact: ${query}`, async () =>
      assertEquals(await s.rows(q, { unordered: true }), expected))
  }
})
