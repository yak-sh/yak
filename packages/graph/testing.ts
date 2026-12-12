// Test fixtures (not published — see deno.json): a small bookstore vocabulary,
// a storage adapter over a plain Map, and a wrapper that makes that adapter
// asynchronous. The tests use all three.
//
// The Map adapter is the smallest thing that can be a {@link Storage}: it
// answers only the query shape `apply()` itself asks (`.comp.prop=<eid>`, and
// a disjunction of those, which is how the gather finds what points at a dying
// entity), which is exactly the point — the core must not need a SQL compiler
// to work, or it could never run in a browser tab over a map of bundles.

import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import type { Clause, Query as Ast } from '@yaks/query'
import { isPromise } from '@yaks/fp'
import type { Bundle, Comp, Eid, Entity } from './bundle.ts'
import { comps, TOMBSTONE, tombstoned } from './bundle.ts'
import type { Query, Row, Storage, Taken, Tx } from './storage.ts'
import { only } from './projection.ts'
import { cleanup, type test } from '@yaks/testing'
import { matrix } from '@yaks/testing/matrix'
import type { RamOpts } from '@yaks/ram'
import type { Opts as SqliteOpts } from '@yaks/sqlite'

// A bookstore: books by publishers, reviews about books, bookmarks that only
// exist to point at something. One reference per death behavior, so the
// cascade rules are all exercised by a domain anyone can hold in their head.
let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: {
        num: { type: 'number', stamped: true },
        archetype: { type: 'string', stamped: true },
      },
    },
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    book: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        pages: { type: 'number' },
        shelved: { type: 'boolean' },
        status: { type: 'string', enum: ['draft', 'stocked', 'sold'] },
        // deleting a publisher leaves the book, publisher-less
        publisher: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
    review: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        stars: { type: 'number' },
        // a review of a deleted book has nothing left to be about
        book: { type: 'string', ref: 'book', death: 'cascade' },
      },
    },
    bookmark: {
      component: true,
      type: 'object',
      properties: {
        // the row's whole reason to exist is the reference
        of: { type: 'string', ref: 'entity', death: 'release' },
      },
    },
    // A mark: a component a client writes empty and the graph fills in, once.
    // Declaring these three properties server-owned is what makes it a mark
    // (@yaks/graph stamp.ts).
    sold: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
        via: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}

/** The bookstore vocabulary the package's tests write against. */
export let books: Vocab = loadVocab(doc)

type Adapter = 'ram' | 'sqlite' | 'durable' | 'd1'
type StoreOpts = RamOpts & SqliteOpts
type GraphTests = {
  adapter: Adapter
  test: typeof test
  store: (vocab?: Vocab, options?: StoreOpts) => Promise<Storage>
}

let disposable = <T extends Disposable>(value: T): T => {
  cleanup(() => value[Symbol.dispose]())
  return value
}

type Factory = (
  vocab: Vocab,
  opts: StoreOpts,
  cached: boolean,
) => Storage | Promise<Storage>

let fixtures = async (): Promise<Record<Adapter, Factory>> => {
  let [
    { ram },
    { preparedStore, snapshot },
    { storage: durableStore },
    { durable },
    { storage: d1Store },
    { d1 },
    { prepare },
  ] = await Promise.all([
    import('@yaks/ram'),
    import('../sqlite/testing.ts'),
    import('../durable-object/store.ts'),
    import('../durable-object/testing.ts'),
    import('../d1/store.ts'),
    import('../d1/testing.ts'),
    import('../d1/d1.ts'),
  ])
  let objects = new WeakMap<
    Vocab,
    ReturnType<ReturnType<typeof durable>['checkpoint']>
  >()
  let images = new WeakMap<
    Vocab,
    ReturnType<ReturnType<typeof d1>['snapshot']>
  >()
  return {
    ram,
    sqlite: (vocab, opts) => {
      let image = opts.over
        ? snapshot(vocab, { ...opts, over: undefined }, [...opts.over(vocab)])
        : undefined
      return disposable(preparedStore(vocab, opts, image))
    },
    durable: (vocab, opts, cached) => {
      let copy = cached ? objects.get(vocab) : undefined
      let db = disposable(copy ? copy() : durable())
      let store = durableStore(db, vocab, opts)
      if (!copy) {
        store.install()
        if (cached) objects.set(vocab, db.checkpoint())
      }
      return store
    },
    d1: async (vocab, opts, cached) => {
      let image = cached ? images.get(vocab) : undefined
      let db = disposable(d1(image))
      let store = d1Store(db, vocab, opts)
      if (!image) {
        await store.install()
        let extra = opts.over?.(vocab)
        if (extra?.length) {
          await db.batch(extra.map((stmt) => prepare(db, stmt, vocab)))
        }
        if (cached) images.set(vocab, db.snapshot())
      }
      return store
    },
  }
}
let factories: ReturnType<typeof fixtures> | undefined

/** Run graph behavior against each of its storage adapters in process. */
export let graphTests = async (
  declare: (fixture: GraphTests) => unknown,
): Promise<void> => {
  let builds = await (factories ??= fixtures())
  await matrix(
    ['ram', 'sqlite', 'durable', 'd1'] as const,
    (adapter, test) =>
      declare({
        adapter,
        test,
        store: async (vocab = books, options = {}) =>
          await builds[adapter](
            vocab,
            { number: true, ...options },
            // Numbering changes writes only. Reuse the schema from its own
            // adapter, while custom storage options get their own install.
            Object.keys(options).every((name) => name == 'number'),
          ),
      }),
  )
}

type Rec = { num: number; dead: boolean; comps: Record<string, Comp> }

// One `comp.prop = value` equality, or `comp.prop = a,b` for any of a list, as
// the two query shapes this adapter answers spell it.
type Eq = { comp: string; prop: string; values: string[] }

let equality = (clause: Clause): Eq => {
  if (clause.kind != 'pred' || clause.op != '=') {
    throw new Error('memory(): only `comp.prop = value` is answered')
  }
  let [comp, prop] = clause.path
  let v = clause.value
  let items = v?.kind == 'list' ? v.items : v ? [v] : []
  let values = items.flatMap((i) => i.kind == 'scalar' ? [i.raw] : [])
  if (!prop || !values.length || values.length < items.length) {
    throw new Error('memory(): only `comp.prop = value` is answered')
  }
  return { comp, prop, values }
}

// The query shapes this adapter answers: one equality, or a disjunction of
// them — which is what the gather's backwards read is (@yaks/graph's
// `pointing`).
let equalities = (query: Query): Eq[] => {
  if (typeof query == 'string') throw new Error('memory(): AST queries only')
  let [clause, ...rest] = (query as Ast).clauses
  if (rest.length || !clause) {
    throw new Error('memory(): only `comp.prop = value` is answered')
  }
  return clause.kind == 'or' ? clause.clauses.map(equality) : [equality(clause)]
}

/**
 * A synchronous storage adapter over a Map — enough of one to run `apply()`,
 * and nothing more. Rolls a transaction back by restoring the snapshot it took
 * when the transaction opened.
 */
export let memory = (): Storage => {
  let rows = new Map<Eid, Rec>()
  let next = 1

  let bundleOf = (eid: Eid): Bundle | undefined => {
    let r = rows.get(eid)
    if (!r) return undefined
    if (r.dead) return tombstoned({ eid, num: r.num })
    return { entity: { eid, num: r.num }, ...r.comps }
  }

  let tx: Tx = {
    get: (eids, names) =>
      eids.flatMap((e) => bundleOf(e) ?? []).map(
        only(names ? new Set(names) : null),
      ),
    read: (query, _opts, names) => {
      let any = equalities(query)
      return [...rows]
        .filter(([, r]) =>
          !r.dead &&
          any.some((e) => e.values.some((v) => v === r.comps[e.comp]?.[e.prop]))
        )
        .flatMap(([eid]) => bundleOf(eid) ?? [])
        .map(only(names ? new Set(names) : null))
    },
    patch: (bundles) => {
      let born: Entity[] = []
      for (let b of bundles) {
        let eid = b.entity.eid
        let r = rows.get(eid)
        if (!r) {
          r = { num: next++, dead: false, comps: {} }
          rows.set(eid, r)
          born.push({ eid, num: r.num })
        }
        if (r.dead) continue
        for (let [name, patch] of comps(b)) {
          if (patch == null) {
            delete r.comps[name]
            continue
          }
          let cur = r.comps[name] ?? {}
          r.comps[name] = { ...cur, ...patch }
        }
      }
      return born
    },
    remove: (entities) => {
      for (let { eid } of entities) {
        let r = rows.get(eid)
        if (!r) continue
        r.dead = true
        r.comps = {}
      }
    },
    revive: (eids) => {
      for (let eid of eids) {
        let r = rows.get(eid)
        if (r) r.dead = false
      }
    },
  }

  // A patch replaces a component and never changes one in place, so a row's
  // record of components is all a snapshot copies.
  let snapshot = () =>
    new Map([...rows].map(([k, r]) => [k, { ...r, comps: { ...r.comps } }]))

  return {
    install: () => {},
    read: (query, opts, names) => tx.read(query as Taken, opts, names),
    rows: (query) =>
      (tx.read(query as Taken) as Bundle[]).map((b) =>
        ({ eid: b.entity.eid }) as Row
      ),
    get: (eids, names) => tx.get(eids, names),
    tx: (body) => {
      let saved = snapshot()
      let undo = (e: unknown) => {
        rows = saved
        throw e
      }
      try {
        let out = body(tx)
        return (isPromise(out) ? out.catch(undo) : out) as typeof out
      } catch (e) {
        return undo(e)
      }
    },
  }
}

/** The same adapter, asynchronous: every method answers with a promise. What
 * proves the pipeline's sync pass-through actually passes async through. */
export let slow = (base: Storage): Storage => ({
  install: () => Promise.resolve(base.install()),
  read: (query, opts, names) => Promise.resolve(base.read(query, opts, names)),
  rows: (query, opts) => Promise.resolve(base.rows(query, opts)),
  get: (eids, names) => Promise.resolve(base.get(eids, names)),
  tx: (body) =>
    base.tx((tx) =>
      body({
        read: (q, o, names) => Promise.resolve(tx.read(q, o, names)),
        get: (eids, names) => Promise.resolve(tx.get(eids, names)),
        patch: (bundles) => Promise.resolve(tx.patch(bundles)),
        remove: (entities) => Promise.resolve(tx.remove(entities)),
        ...tx.book && {
          book: (bundles: Bundle[]) => Promise.resolve(tx.book!(bundles)),
        },
        ...tx.discard && {
          discard: (entities: Entity[]) =>
            Promise.resolve(tx.discard!(entities)),
        },
        revive: (eids) => Promise.resolve(tx.revive(eids)),
      })
    ),
})

/** A bundle's component, for a test that wants one property out of it. */
export let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** Whether a bundle is the tombstone one `apply()` synthesizes. */
export let isDead = (b: Bundle): boolean => b[TOMBSTONE] != null
