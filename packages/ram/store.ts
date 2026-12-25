import {
  preserving,
  type Trash,
  trashLimit,
  trashOrder,
  type TrashPage,
} from '@yaks/graph/trash'
// A graph in a Map. This is @yaks/graph's `Storage` with nothing underneath it
// — one record per entity, keyed by eid, held in a plain Map — so a graph can
// run in a page, in a worker, or in a test with no database to install, no
// driver to bind, and no promise to await.
//
// Reads go through @yaks/match: the same query string @yaks/sql compiles into a
// SQL statement is evaluated here as a predicate over the bundles the map
// holds. This file hands the matcher its rows the way a database hands a plan
// its tables: by id, by the component an entity wears, and by the value a
// property holds, so a query that names a component or asks for a value reads
// those entities and no others.
//
// Writes follow the patch rules every adapter implements — omitted properties
// untouched, a null property cleared, a null component dropped, a tombstoned
// entity taking no patch until `revive` brings it back under the identity it
// kept — and identity belongs to storage: `patch` creates a
// record for every eid the write touches or points at, numbers each new one in
// the order it was first touched, and returns what it created.
//
// A record is the bundle a read answers with, and it is never mutated in place:
// a patch builds the next one and puts it in the map, and a patch that changes
// nothing keeps the one it found. So a read copies nothing, and rolling back is
// cheap — an undo log of one reference per entity a transaction touched,
// replayed backwards, restores the map and its indexes exactly as they were
// without copying anything the write did not touch.
//
// The same log is how declared rules see a batch before it is written: the
// batch is patched in, the rules are asked (./rules.ts), and the log is
// rewound, so a rule reads the graph as the batch would leave it through the
// same indexes every read uses, and nothing it saw outlives the question.

import type {
  Binding,
  Bundle,
  Comp,
  Doom,
  Eid,
  Entity,
  Graves,
  Match,
  ReadOpts,
  Row,
} from '@yaks/graph'
import { isPromise, same } from '@yaks/fp'
import {
  comps,
  dead,
  reserved as metadata,
  TOMBSTONE,
  tombstoned,
} from '@yaks/graph/bundle'
import { only } from '@yaks/graph/read'
import {
  clash,
  type Pair,
  renumbering,
  type Series,
  seriesOf,
  stating,
} from '@yaks/graph/storage'
import {
  type Computed,
  type Index,
  index,
  keyOf,
  matcher,
  type Query,
  rows as answer,
  statusOf,
} from '@yaks/match'
import { parse, paths } from '@yaks/query/core'
import { extendsVocab, relabelsVocab, type Vocab } from '@yaks/vocab'
import { bindings } from './rules.ts'
import { records } from './records.ts'

export type { Query }

// What a rollback puts the numbering back to.
type Counted = { highs: Map<string, number> }

/** Passed to every read of a store: the moment relative time phrases in a query
 * (`.released=today`) resolve against. A per-call `opts` overrides it. */
export type RamOpts = {
  /** the reference moment for time phrases (default: the read's own `now`) */
  now?: number
  /** never assign a number, and take the `num` a patch states unchecked.
   * This is what a store mirroring another graph needs — a client applying the
   * bundles a server returned is being told the identity, not choosing it. An
   * entity it has not been told a number for has none: a number it guessed
   * could be another entity's. Off by default: a store that mirrors nothing
   * owns its own numbering, and gives a stated number only where no other
   * entity holds it. Such a store also keeps the computed values it is sent,
   * as the graph it mirrors derived them. */
  adopt?: boolean
  /** Give new entities a human-readable number. Opt-IN, with the same option
   * name @yaks/sqlite uses: left out, an entity has its eid and nothing else.
   * A table of letters (component → letter), or `true` for the prefixes the
   * vocabulary declares, numbers each entity in the series of the components
   * it is given, once, on the write that first gives it one. */
  number?: boolean | Series
  /** `comp.prop` → the value for one bundle, for each property the vocabulary
   * declares computed and never stores: what `.task.status=open` is answered
   * with here, the way @yaks/sql answers it with a `derived` expression. A
   * package that declares one ships the rule (@yaks/task `compute`). Left out,
   * a query on a computed property is refused, naming it. */
  computed?: Computed
}

/**
 * A transaction over the map: @yaks/graph's `Tx`, implemented synchronously.
 * The store commits when the body returns and rolls back when it throws, so a
 * rejected write leaves the map exactly as it found it.
 */
export type Tx = {
  /** a query → whole bundles, or only `comps` when named */
  read: (query: Query, opts?: ReadOpts, comps?: string[]) => Bundle[]
  /** lookup by id, not search: these entities as they stand, carrying the
   * components `comps` names or every one. A deleted one carries `tombstone`;
   * an unknown one is simply absent. */
  get: (eids: Eid[], comps?: string[], opts?: ReadOpts) => Bundle[]
  /** what declared rules are evaluated through: every match run against this
   * graph with `bundles` folded in, as though it had been written, and nothing
   * of it left behind */
  bindings: (matches: Match[], bundles: Bundle[]) => Binding[][]
  /** The deletion closure and references to clear, from the stored index. */
  doom: (eids: Eid[]) => Doom | null
  /** apply these patches → the entities they created, each with its `num` */
  patch: (bundles: Bundle[]) => Entity[]
  /** Evict live payloads, not identities. A later patch keeps the same number.
   * A tombstone stays; eviction is never deletion. */
  evict: (eids: Eid[]) => void
  /** remove these entities: their components go, their identity is tombstoned */
  remove: (entities: Entity[]) => void
  /** erase these entities, a writer's own bookkeeping: components and
   * identity go, with no tombstone */
  discard: (entities: Entity[]) => void
  /** Erase identities the graph has checked as empty and unreferenced. */
  prune: (eids: Eid[]) => void
  /** bring these tombstoned entities back, with their identity and no
   * components */
  revive: (eids: Eid[]) => void
}

/**
 * A bound store: @yaks/graph's `Storage`, implemented synchronously. It has
 * the same five members a database adapter has, so it satisfies `Storage`
 * wherever one is wanted — and a caller using a `Store` directly never awaits
 * a row.
 */
export type Store = {
  /** Destructive transactions retained for recovery. */
  trash: (eids?: Eid[], page?: TrashPage) => Trash[]
  /** Purge one retained transaction after a person explicitly chooses it. */
  purgeTrash: (id: string | string[]) => void

  /** Adopt an additive vocabulary without replacing rows or their indexes. */
  extend: (next: Vocab) => boolean
  /** Read a renamed vocabulary over the same records. */
  reload: (next: Vocab) => boolean
  /** Whether a value this store reads for the property means its entity
   * wears the component. */
  worn: (comp: string, prop: string) => boolean
  /** nothing to create — installing a map is a no-op */
  install: () => void
  /** a query → its entities, with `comps` only where named */
  read: (query: Query, opts?: ReadOpts, comps?: string[]) => Bundle[]
  /** a query → one raw `{ eid }` row per match, or an aggregate's rows */
  rows: (query: Query, opts?: ReadOpts) => Row[]
  /** these entities as they stand, carrying the components `comps` names or
   * every one */
  get: (eids: Eid[], comps?: string[], opts?: ReadOpts) => Bundle[]
  /** one entity's stored record itself, never a copy: what a caller reads
   * many times a frame, such as large binary values. The record is immutable,
   * so the same object answers until a write replaces it, and nothing in it,
   * bytes included, may be changed. It carries no computed values. */
  peek: (eid: Eid) => Bundle | undefined
  /** tombstones laid before `before` that nothing refers to, oldest first,
   * resuming at `after` */
  buried: (
    before: string,
    page: { after?: string; limit: number; referenced?: boolean },
  ) => Graves
  /** run `body` in a transaction: commit on return, roll back on throw */
  tx: <R>(body: (tx: Tx) => R) => R
}

// A deleted entity keeps its identity and a tombstone, and nothing else, until
// `revive` brings it back.
let buried = (b: Bundle | undefined): boolean => b?.[TOMBSTONE] != null
let NONE: ReadonlyMap<Eid, Bundle> = new Map()
let file = <K>(
  byKey: Map<K, Map<Eid, Bundle>>,
  key: K,
  eid: Eid,
  b: Bundle,
) => {
  let at = byKey.get(key)
  if (!at) byKey.set(key, at = new Map())
  at.set(eid, b)
}
let unfile = <K>(byKey: Map<K, Map<Eid, Bundle>>, key: K, eid: Eid) => {
  let at = byKey.get(key)
  if (at?.delete(eid) && !at.size) byKey.delete(key)
}
// The band a value files under in a number index: the whole number at or below
// it, read the way a number comparison reads it (@yaks/match), so every value a
// range selects is in one of the bands the range spans.
let bandOf = (v: unknown): number | undefined => {
  if (v == null) return undefined
  let n = Math.floor(Number(v))
  return Number.isNaN(n) ? undefined : n
}
// One property of a record, or undefined.
let valueOf = (b: Bundle | undefined, comp: string, prop: string): unknown =>
  (b?.[comp] as Comp | undefined)?.[prop]

// A vocabulary snapshot never changes: resolve its status-bearing components once,
// rather than inspect every component of every row each time it is gathered.
let ladders = new WeakMap<Vocab, string[]>()
let statusesOf = (vocab: Vocab): string[] => {
  let held = ladders.get(vocab)
  if (!held) {
    ladders.set(
      vocab,
      held = vocab.all.filter((n) => vocab.comp(n)?.ladder),
    )
  }
  return held
}
let binariesOf = (vocab: Vocab) =>
  vocab.all.flatMap((comp) => {
    let props = vocab.props(comp).filter((p) =>
      vocab.prop(comp, p)?.scalar == 'binary'
    )
    return props.length ? [{ comp, props }] : []
  })
let uniqueIn = (vocab: Vocab) =>
  vocab.all.some((name) => vocab.indexes(name).some((i) => i.unique))

/**
 * A store over a Map of bundles, bound to a vocabulary once. It is the storage
 * a client graph and a fast test run on:
 *
 * ```ts
 * import { graph } from '@yaks/graph'
 * import { loadVocab } from '@yaks/vocab'
 * import { docDoc } from '@yaks/doc'
 * import { ram } from '@yaks/ram'
 *
 * let vocab = loadVocab([docDoc])
 * let g = graph({ storage: ram(vocab), vocab })
 * g.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
 * g.read('.kind=doc')
 * ```
 */
export let ram = (vocab: Vocab, base: RamOpts = {}): Store => {
  let rows = records(() => vocab)
  // Compact identity reservations survive payload eviction. They are not query rows.
  let cold = new Map<Eid, Entity>()
  // What a query reads instead of every row: the entities wearing each
  // component, and — for each property a query has asked for by value — the
  // entities by the key their value files under (@yaks/match `keyOf`), or for
  // each number a query has asked for a range of, by band (`bandOf`).
  let worn = new Map<string, Map<Eid, Bundle>>()
  let filed = new Map<
    string,
    [string, string, Map<string, Map<Eid, Bundle>>]
  >()
  let banded = new Map<
    string,
    [string, string, Map<number, Map<Eid, Bundle>>]
  >()
  // The same declared uniqueness that SQLite enforces on its indexes, each
  // component's taken from the vocabulary when a row first wears it. A
  // transaction's rollback travels through `put`, restoring these as well.
  type Unique = {
    comp: string
    index: ReturnType<Vocab['indexes']>[number]
    held: Map<string, Eid>
  }
  let uniques = new Map<string, Unique[]>()
  let uniqueOf = (comp: string): Unique[] => {
    let key = vocab.stored(comp)
    let got = uniques.get(key)
    if (!got) {
      uniques.set(
        key,
        got = !vocab.comp(comp) ? [] : vocab.indexes(comp)
          .filter((i) => i.unique)
          .map((index) => ({ comp, index, held: new Map() })),
      )
    }
    return got
  }
  let hasUnique = uniqueIn(vocab)
  // The name each component is filed under, resolved once per vocabulary
  // rather than for every component of every row written.
  let filing = new Map<string, string>()
  let storedAs = (comp: string): string => {
    let key = filing.get(comp)
    if (key === undefined) filing.set(comp, key = vocab.stored(comp))
    return key
  }
  let uniqueKey = (
    b: Bundle | undefined,
    comp: string,
    props: string[],
    present: string[] = [],
  ): string | undefined => {
    if (!b?.[comp] || present.some((p) => valueOf(b, comp, p) == null)) {
      return undefined
    }
    let values = props.map((p) => keyOf(valueOf(b, comp, p)))
    return values.some((v) => v === undefined)
      ? undefined
      : JSON.stringify(values)
  }
  // Each series' last number, by letter.
  let highs = new Map<string, number>()
  // The entities each number was given to, any letter, a tombstone's and an
  // evicted payload's included. Never pruned: an entry is checked against the
  // entity's own pair when asked (`holders`), so one given away since says
  // nothing.
  let given = new Map<number, Set<Eid>>()
  let pairOf = (eid: Eid): Pair | null | undefined => {
    let e = rows.get(eid)?.entity ?? cold.get(eid)
    return !e ? undefined : e.num == null ? null : {
      num: e.num,
      prefix: e.prefix ?? null,
    }
  }
  let holders = (num: number): ({ eid: Eid } & Pair)[] =>
    [...given.get(num) ?? []].flatMap((eid) => {
      let pair = pairOf(eid)
      return pair?.num === num ? [{ eid, ...pair }] : []
    })
  // When each tombstone was laid, keyed by the record itself, so a rollback
  // that puts an earlier record back takes the time with it.
  let laid = new WeakMap<Bundle, string>()
  // The undo log: for each entity a transaction is about to change, the record
  // it held first. Replayed backwards, it is the rollback.
  let log: [Eid, Bundle | undefined, Entity | undefined][] = []
  let trash = new Map<string, Trash>()
  let trashLog: [string, Trash | undefined][] = []
  let depth = 0
  let save = (eid: Eid) => log.push([eid, rows.get(eid), cold.get(eid)])
  // Back to where the log stood at `mark`, and the numbering with it.
  let rewind = (mark: number, minted: Counted) => {
    while (log.length > mark) {
      let [eid, rec, identity] = log.pop()!
      if (identity) cold.set(eid, identity)
      else cold.delete(eid)
      put(eid, rec)
    }
    highs = minted.highs
  }
  let counted = (): Counted => ({ highs: new Map(highs) })

  // One entity's record replaced, or dropped, and every index moved with it.
  // Every write goes through here, a rollback's included, so an index never
  // disagrees with the rows.
  let put = (eid: Eid, b: Bundle | undefined) => {
    let was = rows.get(eid)
    let checks: Unique[] = []
    // Components are immutable; their unique keys stay held by the same eid
    // when another component changes. Row-bearing indexes still move below.
    if (hasUnique) {
      for (let comp in was) {
        if (was[comp] !== b?.[comp]) checks.push(...uniqueOf(comp))
      }
      for (let comp in b) {
        if (!was || !(comp in was)) checks.push(...uniqueOf(comp))
      }
    }
    for (let { comp, index, held } of checks) {
      let key = uniqueKey(b, comp, index.props, index.present)
      if (key !== undefined && held.has(key) && held.get(key) != eid) {
        throw new Error(
          `unique constraint failed: ${comp}.${index.props.join(', ')}`,
        )
      }
    }
    if (b) {
      let at = buried(b) ? laid.get(b) : undefined
      b = rows.set(eid, b)
      if (at != null) laid.set(b, at)
    } else rows.delete(eid)
    let num = b?.entity.num
    if (num != null) given.set(num, (given.get(num) ?? new Set()).add(eid))
    for (let { comp, index, held } of checks) {
      let from = uniqueKey(was, comp, index.props, index.present)
      let to = uniqueKey(b, comp, index.props, index.present)
      if (from !== undefined && from != to) held.delete(from)
      if (to !== undefined) held.set(to, eid)
    }
    if (was) {
      for (let name in was) {
        if (name != 'entity' && !(b && name in b)) {
          worn.get(storedAs(name))?.delete(eid)
        }
      }
    }
    if (b) {
      for (let name in b) {
        if (name == 'entity') continue
        let key = storedAs(name)
        let at = worn.get(key)
        if (!at) worn.set(key, at = new Map())
        at.set(eid, b)
      }
    }
    for (let [comp, prop, byKey] of filed.values()) {
      let x = was?.[comp], y = b?.[comp]
      if (!x && !y) continue
      let to = keyOf(valueOf(b, comp, prop))
      let from = x === y ? to : keyOf(valueOf(was, comp, prop))
      if (from !== undefined && from !== to) unfile(byKey, from, eid)
      if (to !== undefined) file(byKey, to, eid, b!)
    }
    for (let [comp, prop, byBand] of banded.values()) {
      let x = was?.[comp], y = b?.[comp]
      if (!x && !y) continue
      let to = bandOf(valueOf(b, comp, prop))
      let from = x === y ? to : bandOf(valueOf(was, comp, prop))
      if (from !== undefined && from !== to) unfile(byBand, from, eid)
      if (to !== undefined) file(byBand, to, eid, b!)
    }
  }

  let holdersOf = (comp: string) => worn.get(storedAs(comp)) ?? NONE
  let keyFor = (comp: string, prop: string) =>
    `${vocab.stored(comp)}.${vocab.stored(comp, prop)}`

  // The keyed index over one property: filed from the component index the
  // first time a query asks for it, and kept by `put` from then on.
  let keys = (comp: string, prop: string): Map<string, Map<Eid, Bundle>> => {
    let at = keyFor(comp, prop)
    let held = filed.get(at)
    if (held) return held[2]
    let byKey = new Map<string, Map<Eid, Bundle>>()
    filed.set(at, [comp, prop, byKey])
    for (let [eid, b] of holdersOf(comp)) {
      let key = keyOf(valueOf(b, comp, prop))
      if (key !== undefined) file(byKey, key, eid, b)
    }
    return byKey
  }

  // The number index over one property, filed the same way the first time a
  // query asks for a range of it.
  let bands = (comp: string, prop: string): Map<number, Map<Eid, Bundle>> => {
    let at = keyFor(comp, prop)
    let held = banded.get(at)
    if (held) return held[2]
    let byBand = new Map<number, Map<Eid, Bundle>>()
    banded.set(at, [comp, prop, byBand])
    for (let [eid, b] of holdersOf(comp)) {
      let band = bandOf(valueOf(b, comp, prop))
      if (band !== undefined) file(byBand, band, eid, b)
    }
    return byBand
  }

  // The bands a range spans: counted off one by one when there are fewer of
  // them than bands filed, else picked out of the ones filed.
  let ranged = (comp: string, prop: string, lo: number, hi: number) => {
    let byBand = bands(comp, prop)
    let a = Math.floor(lo)
    let z = Math.floor(hi)
    let out: ReadonlyMap<Eid, Bundle>[] = []
    if (z - a < byBand.size) {
      for (let k = a; k <= z; k++) {
        let at = byBand.get(k)
        if (at) out.push(at)
      }
    } else {
      for (let [k, at] of byBand) if (k >= a && k <= z) out.push(at)
    }
    return out
  }

  // What one read sees: every row, by id, by component and by value, and what
  // a batch under evaluation removed. A fresh view per read, so what a run
  // keeps against it (a walk's closure) never outlives the rows it was worked
  // out from.
  let view = (gone?: Index['gone']): Index => {
    let list: Bundle[] | undefined
    return {
      get list() {
        return list ??= [...rows.values()]
      },
      of: (eid) => rows.get(eid),
      wearing: holdersOf,
      keyed: (comp, prop, key) => keys(comp, prop).get(key) ?? NONE,
      ranged,
      gone,
    }
  }

  // Resolve storage policy once per component, not on every moving cell.
  // Existing components keep their policy when the vocabulary grows.
  let cells = new Map<string, { refs: Set<string>; kept: Set<string> }>()
  let cellsOf = (comp: string) => {
    let held = cells.get(comp)
    if (!held) {
      let refs = new Set<string>()
      let kept = new Set<string>()
      for (let name of vocab.props(comp)) {
        let prop = vocab.prop(comp, name)!
        if (prop.category == 'ref') refs.add(name)
        if (!prop.computed || base.adopt) kept.add(name)
      }
      cells.set(comp, held = { refs, kept })
    }
    return held
  }
  let isRef = (comp: string, prop: string) => cellsOf(comp).refs.has(prop)

  // The properties of a patch this vocabulary stores. A component whose patch
  // names none is still a component: its presence is the fact. A store that
  // mirrors another graph keeps the computed values that graph sent, since it
  // holds no rule to derive them.
  // Bytes cross the storage boundary by value, just as a database BLOB does.
  // Keep the ordinary immutable-bundle path allocation-free.
  let binary = binariesOf(vocab)
  let detached = (b: Bundle): Bundle => {
    let out = b
    for (let { comp, props } of binary) {
      let held = b[comp] as Comp | undefined
      if (!held) continue
      for (let prop of props) {
        let value = held[prop]
        if (value instanceof Uint8Array) {
          if (out === b) out = { ...b }
          if (out[comp] === held) out[comp] = { ...held }
          ;(out[comp] as Comp)[prop] = value.slice()
        }
      }
    }
    return out
  }

  // Reads carry the computed values a server would send, without storing
  // them. Compute against the whole index before cutting requested components.
  let statuses = statusesOf(vocab)
  let derived = Object.entries(base.computed ?? {}).map(([path, read]) =>
    [...path.split('.'), read] as [string, string, Computed[string]]
  )
  // One the vocabulary leaves out of a whole component (`whole: false`) is
  // worked out only for a query that names it, as a database leaves it out.
  let costly = new Set(
    derived.filter(([c, p]) => vocab.def(c)?.properties?.[p]?.whole === false)
      .map(([c, p]) => `${c}.${p}`),
  )
  let computed = (
    b: Bundle,
    among: Index,
    names?: string[],
    asked?: Set<string>,
  ): Bundle => {
    let out = b
    for (let name of statuses) {
      if (names && !names.includes(name)) continue
      let value = b[name] as Comp | undefined
      if (!value) continue
      out = { ...out, [name]: { ...value, status: statusOf(vocab, name, b) } }
    }
    for (let [name, prop, read] of derived) {
      if (names && !names.includes(name)) continue
      if (!b[name]) continue
      let path = `${name}.${prop}`
      if (costly.has(path) && !asked?.has(path)) continue
      let value = read(b, among)
      let comp = { ...out[name] as Comp }
      if (value == null) delete comp[prop]
      else comp[prop] = value
      out = { ...out, [name]: comp }
    }
    return out
  }

  // Remove hidden relations before the matcher can inspect a value or follow
  // a reference. Every index for this read is built from this visible dataset.
  // A deleted entity is judged by its history (@yaks/sql `ghostly`), and
  // this store keeps none, so no scope sees it here.
  let visible = (opts: ReadOpts): Index | Bundle[] => {
    let scope = opts.visibility
    if (!scope) return view()
    let source = view()
    let screen = { now: opts.now ?? base.now, exactIds: true }
    let allowed = scope.entity
      ? matcher(scope.entity, vocab, screen)(source)
      : source.list
    let components = Object.entries(scope.components ?? {}).map(([name, q]) =>
      [
        name,
        new Set(matcher(q, vocab, screen)(source).map((b) => b.entity.eid)),
      ] as const
    )
    let present = new Set(allowed.map((b) => b.entity.eid))
    return index(allowed.map((b) => {
      let out = { ...b }
      for (let [name, owners] of components) {
        if (!owners.has(b.entity.eid)) delete out[name]
      }
      for (let [name, value] of comps(out)) {
        if (!value) continue
        for (let prop of vocab.props(name)) {
          if (
            isRef(name, prop) && typeof value[prop] == 'string' &&
            !present.has(value[prop] as string)
          ) {
            let comp = { ...out[name] as Comp }
            delete comp[prop]
            out[name] = comp
          }
        }
      }
      // Archetype metadata describes stored components, not this caller's view.
      let { archetype: _, ...entity } = b.entity as Entity
      out.entity = entity
      return out
    }))
  }

  let read = (
    query: Query,
    opts: ReadOpts = {},
    comps?: string[],
  ): Bundle[] => {
    let among = visible(opts) as Index
    let found = matcher(query, vocab, {
      now: opts.now ?? base.now,
      storageOrder: opts.storageOrder,
      unordered: opts.unordered,
      eids: opts.eids,
      graves: opts.graves,
      computed: base.computed,
    })(among)
    let asked = costly.size
      ? new Set(paths(typeof query == 'string' ? parse(query) : query))
      : undefined
    let gathered = statuses.length || derived.length
      ? found.map((b) => computed(b, among, comps, asked))
      : found
    return (comps ? gathered.map(only(new Set(comps))) : gathered).map(detached)
  }

  // The raw-rows path: one `{ eid }` per match, or an aggregate's rows in the
  // shape @yaks/sql returns, so a caller reads the same shape from either
  // storage.
  let raw = (query: Query, opts: ReadOpts = {}): Row[] =>
    answer(query, vocab, {
      now: opts.now ?? base.now,
      storageOrder: opts.storageOrder,
      unordered: opts.unordered,
      eids: opts.eids,
      graves: opts.graves,
      computed: base.computed,
    })(visible(opts)).map((row) => {
      if (!Object.values(row).some((v) => v instanceof Uint8Array)) return row
      return Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          value instanceof Uint8Array ? value.slice() : value,
        ]),
      )
    })

  // The series an entity is numbered in, where this store numbers by series
  // (@yaks/id `seriesOf`).
  let series = base.number
    ? seriesOf(vocab, base.number === true ? undefined : base.number)
    : undefined
  // The next number in a series, past the last it gave, stepping over one an
  // entity holds in it.
  let nextIn = (prefix: string): number => {
    let n = (highs.get(prefix) ?? 0) + 1
    while (holders(n).some((h) => clash(h, { prefix, num: n }))) n++
    highs.set(prefix, n)
    return n
  }
  // The number an identity gets when no bundle states one: the next this
  // store has to give, in the series its components pick where it numbers by
  // series, or none in a store mirroring another graph, which waits to be
  // told.
  let numbered = (held: string[]): Partial<Pair> => {
    if (base.adopt || !series) return {}
    let prefix = series(held)
    return prefix ? { num: nextIn(prefix), prefix } : {}
  }

  let patch = (bundles: Bundle[]): Entity[] => {
    let born: Entity[] = []
    // New identities need no component indexes until their payload is ready.
    let reserved = new Map<Eid, Bundle>()
    let keep = (eid: Eid, b: Bundle) =>
      reserved.has(eid) ? reserved.set(eid, b) : put(eid, b)
    // The pair each bundle states for its entity: one to take, or `null` for
    // none. A mirror is told it, whatever its vocabulary says; any other store
    // takes one where its vocabulary declares numbers (@yaks/id), and checks
    // it first, against every pair its entities hold.
    let stated = new Map<Eid, Pair | null>()
    let told = base.adopt || !!vocab.prop('entity', 'num')
    for (let b of told ? bundles : []) {
      if (buried(rows.get(b.entity.eid))) continue
      let pair = stating(b.entity, pairOf(b.entity.eid))
      if (pair !== undefined) stated.set(b.entity.eid, pair)
    }
    if (!base.adopt && stated.size) {
      let held = new Map<number, ({ eid: Eid } & Pair)[]>()
      for (let pair of stated.values()) {
        if (pair) held.set(pair.num, holders(pair.num))
      }
      renumbering(stated, pairOf, held)
    }
    // A stated pair, as an identity carries it; the next number this store
    // gives stays past every one it holds.
    let take = (eid: Eid): Partial<Pair> => {
      let pair = stated.get(eid)
      if (pair == null) return {}
      if (pair.prefix) {
        highs.set(pair.prefix, Math.max(highs.get(pair.prefix) ?? 0, pair.num))
      }
      return pair.prefix ? pair : { num: pair.num }
    }
    let unnumbered = ({ num: _, prefix: __, ...entity }: Entity): Entity =>
      entity
    // Only a numbered store needs to plan which components determine the
    // series of a new identity. Reference-only identities wait for a bundle.
    let giving = new Map<Eid, string[]>()
    if (series && !base.adopt) {
      for (let b of bundles) {
        for (let name in b) {
          if (metadata(name) || b[name] == null) continue
          let eid = b.entity.eid
          let held = giving.get(eid)
          if (held) held.push(name)
          else giving.set(eid, [name])
        }
      }
    }
    // An eid a reference only names gets a record to hold the pointer and no
    // number, until a bundle of its own arrives (@yaks/sqlite `patch`): one
    // giving it a component, or one stating its number.
    // Create a record for every eid this write touches or points at, so that a
    // reference may name a target created by the same write, in any order.
    let birth = (eid: Eid) => {
      let rec = reserved.get(eid) ?? rows.get(eid)
      let told = stated.has(eid)
      if (rec) {
        let was = pairOf(eid) ?? null
        let now = stated.get(eid) ?? null
        if (
          told &&
          (was?.num !== now?.num || (was?.prefix ?? null) !== now?.prefix)
        ) {
          // A pair stated for an entity holding another: changed, or cleared
          // by `null`.
          save(eid)
          let entity = { ...unnumbered(rec.entity), ...take(eid) }
          keep(eid, { ...rec, entity })
        } else if (
          // A record numbered nothing so far is numbered when a bundle of its
          // own gives the first component in its series.
          !told && !base.adopt && giving.has(eid) && !!series &&
          !buried(rec) && rec.entity.num == null &&
          !!series(giving.get(eid) ?? [])
        ) {
          let entity = {
            ...rec.entity,
            ...numbered([
              ...comps(rec).map(([name]) => name),
              ...giving.get(eid) ?? [],
            ]),
          }
          if (entity.num == null) return
          save(eid)
          keep(eid, { ...rec, entity })
          born.push(entity)
        }
        return
      }
      save(eid)
      let identity = cold.get(eid)
      cold.delete(eid)
      let entity = identity
        ? told ? { ...unnumbered(identity), ...take(eid) } : identity
        : {
          eid,
          ...told
            ? take(eid)
            : giving.has(eid)
            ? numbered(giving.get(eid) ?? [])
            : {},
        }
      reserved.set(eid, { entity })
      if (!identity) born.push(entity)
    }
    for (let b of bundles) {
      if (buried(rows.get(b.entity.eid))) continue
      birth(b.entity.eid)
      for (let [name, comp] of comps(b)) {
        for (let prop in comp) {
          let val = comp[prop]
          if (val != null && isRef(name, prop)) birth(String(val))
        }
      }
    }
    for (let b of bundles) {
      let eid = b.entity.eid
      let rec = reserved.get(eid) ?? rows.get(eid)
      let was = rec
      let patches = comps(b)
      let archetype = b.entity.archetype
      if (
        rec && archetype !== undefined && archetype !== rec.entity.archetype
      ) {
        let entity = { ...rec.entity, archetype }
        rec = { ...rec, entity }
      }
      if (!rec) continue
      let held = buried(rec) ? rec : merged(rec, patches)
      if (reserved.delete(eid)) {
        put(eid, held)
        continue
      }
      if (held == was) continue
      save(eid)
      put(eid, held)
    }
    for (let [eid, rec] of reserved) put(eid, rec)
    return born
  }

  // A component with a patch of scalars over it, or the very one held where
  // the patch says nothing new. Every moving cell of a game's frame comes
  // through here, so clearing and copying bytes are left to `folded`.
  let spread = (was: Comp | undefined, now: Comp): Comp =>
    !was
      ? now
      : Object.keys(now).every((p) =>
          Object.hasOwn(was, p) && same(was[p], now[p])
        )
      ? was
      : { ...was, ...now }

  // The same for a patch that clears a property or holds an object. Bytes
  // retain the storage boundary's by-value ownership.
  let folded = (name: string, was: Comp | undefined, now: Comp): Comp => {
    let next: Comp = { ...was }
    let moved = !was
    for (let p in now) {
      let value = now[p]
      let has = Object.hasOwn(next, p)
      if (value == null ? !has : has && same(next[p], value)) continue
      moved = true
      if (value == null) delete next[p]
      else {
        next[p] = value instanceof Uint8Array &&
            vocab.prop(name, p)?.scalar == 'binary'
          ? value.slice()
          : value
      }
    }
    return moved ? next : was!
  }

  // The record a patch leaves. A null component drops the row; anything else
  // merges in, so an omitted property keeps what it held and a null one clears
  // it. A patch that changes nothing leaves the very record it found: an
  // unchanged write is no write.
  let merged = (rec: Bundle, patches: [string, Comp | null][]): Bundle => {
    let held = rec
    let own = () => held == rec ? held = { ...rec } : held
    for (let [name, comp] of patches) {
      let was = held[name] as Comp | undefined
      if (comp == null) {
        if (was !== undefined) delete own()[name]
        continue
      }
      let kept = cellsOf(name).kept
      let now: Comp = {}
      let scalars = true
      for (let p in comp) {
        if (!kept.has(p)) continue
        let value = now[p] = comp[p]
        if (value == null || typeof value == 'object') scalars = false
      }
      let next = scalars ? spread(was, now) : folded(name, was, now)
      if (next !== was) own()[name] = next
    }
    return held
  }

  // The records themselves. A record is never mutated once stored, so the one a
  // read hands back is safe to keep, and costs no copy; a record cut to the
  // named components is a copy only when it carries others.
  let get = (eids: Eid[], names?: string[], opts: ReadOpts = {}): Bundle[] => {
    let cut = only(names ? new Set(names) : null)
    let out: Bundle[] = []
    // Plain committed gets need neither a matcher view nor its closures.
    let among = opts.visibility || statuses.length || derived.length
      ? visible(opts) as Index
      : undefined
    let scoped = opts.visibility
      ? new Map(among!.list.map((b) => [b.entity.eid, b as Bundle]))
      : rows
    for (let eid of eids) {
      let rec = scoped.get(eid)
      if (rec) {
        out.push(detached(cut(among ? computed(rec, among, names) : rec)))
      }
    }
    return out
  }

  // The batch folded in, the matches asked, the log rewound. What the batch
  // took a component off is its own list, since a removed component leaves
  // nothing in a row to ask about; one written again later in the batch is
  // not gone. A deleted entity is removed, and matches nothing.
  let ask = (matches: Match[], bundles: Bundle[]): Binding[][] => {
    if (!matches.length) return []
    let mark = log.length
    let minted = counted()
    try {
      tx.remove(bundles.filter(dead).map((b) => b.entity))
      patch(bundles.filter((b) => !dead(b)))
      let gone = new Map<string, Set<Eid>>()
      for (let b of bundles) {
        for (let [name, c] of comps(b)) {
          let at = gone.get(name) ?? new Set()
          if (c == null) gone.set(name, at.add(b.entity.eid))
          else at.delete(b.entity.eid)
        }
      }
      let anchor = bundles.length
        ? new Set(bundles.map((b) => b.entity.eid))
        : undefined
      return bindings(
        matches,
        view((comp) => gone.get(comp)),
        anchor,
        vocab,
        { now: base.now, computed: base.computed },
      )
    } finally {
      rewind(mark, minted)
    }
  }

  // Resolve deletion through the same reference indexes queries use.
  let doom = (eids: Eid[]): Doom | null => {
    let cascade = vocab.deaths('cascade')
    let soft = [...vocab.deaths('release'), ...vocab.deaths('detach')]
    if ([...cascade, ...soft].some(([c, p]) => base.computed?.[`${c}.${p}`])) {
      return null
    }
    let owners = (targets: Eid[], props: [string, string][]): Bundle[] => {
      let found = new Map<Eid, Bundle>()
      for (let [comp, prop] of props) {
        if (!worn.has(vocab.stored(comp))) continue
        let held = keys(comp, prop)
        for (let target of targets) {
          for (let [eid, b] of held.get(keyOf(target)!) ?? NONE) {
            found.set(eid, b)
          }
        }
      }
      return [...found.values()].sort((a, b) =>
        (a.entity.num ?? 0) - (b.entity.num ?? 0)
      )
    }
    let gone = eids.map((eid) => ({ eid, depth: 0 }))
    let dead = new Set(eids)
    let front = eids
    for (let depth = 1; front.length; depth++) {
      let next: Eid[] = []
      for (let b of owners(front, cascade)) {
        let eid = b.entity.eid
        if (dead.has(eid)) continue
        dead.add(eid)
        gone.push({ eid, depth })
        next.push(eid)
      }
      front = next
    }
    let targets = [...dead]
    let loose: Doom['loose'] = []
    for (let b of owners(targets, soft)) {
      let eid = b.entity.eid
      if (dead.has(eid)) continue
      for (let [comp, prop] of soft) {
        let target = valueOf(b, comp, prop)
        if (target != null && dead.has(String(target))) {
          loose.push({ eid, comp, prop })
        }
      }
    }
    return { gone, loose }
  }

  let tx: Tx = {
    read,
    doom,
    get,
    bindings: ask,
    patch,
    evict: (eids) => {
      for (let eid of eids) {
        let rec = rows.get(eid)
        if (!rec || buried(rec)) continue
        save(eid)
        let { num, prefix } = rec.entity
        cold.set(eid, { eid, num, ...prefix == null ? {} : { prefix } })
        put(eid, undefined)
      }
    },
    remove: (entities) => {
      for (let { eid } of entities) {
        let entity = rows.get(eid)?.entity ?? cold.get(eid)
        if (!entity) continue
        save(eid)
        cold.delete(eid)
        let grave = tombstoned(entity)
        laid.set(grave, new Date().toISOString())
        put(eid, grave)
      }
    },
    discard: (entities) => {
      for (let { eid } of entities) {
        save(eid)
        cold.delete(eid)
        put(eid, undefined)
      }
    },
    prune: (eids) => {
      let retained = new Set(
        [...trash.values()].flatMap((r) => r.bundles.map((b) => b.entity.eid)),
      )
      for (let eid of eids) {
        if (retained.has(eid)) continue
        save(eid)
        cold.delete(eid)
        put(eid, undefined)
      }
    },
    revive: (eids) => {
      for (let eid of eids) {
        let rec = rows.get(eid)
        if (!rec || !buried(rec)) continue
        save(eid)
        put(eid, { entity: rec.entity })
      }
    },
  }

  // Tombstones laid before `before` that no stored reference names, oldest
  // first. The cursor is the last grave's time and eid, which still marks
  // the place once that grave is pruned.
  let graves = (
    before: string,
    page: { after?: string; limit: number; referenced?: boolean },
  ): Graves => {
    let refs = vocab.refProps().filter(([c, p]) => !vocab.prop(c, p)?.computed)
    let named = (eid: Eid) =>
      [...trash.values()].some((r) =>
        r.bundles.some((b) => b.entity.eid == eid)
      ) ||
      refs.some(([c, p]) =>
        worn.has(vocab.stored(c)) && !!keys(c, p).get(keyOf(eid)!)?.size
      )
    let mark = (at: string, eid: Eid) => JSON.stringify([at, eid])
    let found = [...rows].flatMap(([eid, b]) => {
      let at = laid.get(b)
      return at != null && at < before ? [mark(at, eid)] : []
    }).sort().filter((m) => page.after == null || m > page.after)
    let seen = found.slice(0, page.limit)
    let eids = seen.map((m) => JSON.parse(m)[1] as Eid).filter((e) =>
      page.referenced || !named(e)
    )
    return seen.length < page.limit ? { eids } : { eids, next: seen.at(-1) }
  }

  return {
    extend: (next) => {
      if (next === vocab) return true
      if (depth || !extendsVocab(vocab, next)) return false
      for (let name of next.all) {
        if (vocab.comp(name)) continue
        cells.delete(name)
        uniques.delete(next.stored(name))
      }
      vocab = next
      filing.clear()
      hasUnique = uniqueIn(vocab)
      binary = binariesOf(vocab)
      statuses = statusesOf(vocab)
      return true
    },
    reload: (next) => {
      if (next === vocab) return true
      if (depth || !relabelsVocab(vocab, next)) return false
      let before = [...rows].map(([eid, b]) => [eid, laid.get(b)] as const)
      let was = vocab
      vocab = next
      filing.clear()
      hasUnique = uniqueIn(vocab)
      binary = binariesOf(vocab)
      statuses = statusesOf(vocab)
      rows.relabel(was)
      for (let index of [worn, filed, banded, uniques, cells]) index.clear()
      for (let [eid, at] of before) {
        let row = rows.get(eid)!
        if (at != null) laid.set(row, at)
        rows.delete(eid)
        put(eid, row)
      }
      return true
    },
    // A computed override may read another component, even when its named
    // component is absent, so only a stored property's value says it is worn.
    worn: (comp, prop) =>
      !!vocab.prop(comp, prop) && !vocab.prop(comp, prop)?.computed &&
      !base.computed?.[`${comp}.${prop}`],
    install: () => {},
    read,
    rows: raw,
    get,
    peek: (eid) => rows.get(eid),
    buried: graves,
    purgeTrash: (id) => {
      for (let [key, entry] of trash) {
        let bundles = typeof id == 'string'
          ? key == id ? [] : entry.bundles
          : entry.bundles.filter((b) => !id.includes(b.entity.eid))
        if (bundles.length == entry.bundles.length) continue
        if (depth) trashLog.push([key, entry])
        if (bundles.length) trash.set(key, { ...entry, bundles })
        else trash.delete(key)
      }
    },
    trash: (eids, page = {}) => {
      let cursor = page.before ??
        (page.after ? trash.get(page.after) : undefined)
      if (page.after && !cursor) return []
      return structuredClone(
        [...trash.values()].filter((r) =>
          (!eids || r.bundles.some((b) => eids.includes(b.entity.eid))) &&
          (!page.id || r.id == page.id) &&
          (!cursor || trashOrder(r, cursor) > 0)
        ).sort(trashOrder).slice(0, trashLimit(page)),
      )
    },
    tx: (body) => {
      // A nested transaction is a savepoint: it rolls back to where it opened,
      // and its entries stay in the log for the outer one to undo in its turn.
      let trashMark = trashLog.length
      let mark = log.length
      let minted = counted()
      depth++
      let undo = (e: unknown): never => {
        while (trashLog.length > trashMark) {
          let [id, entry] = trashLog.pop()!
          if (entry) trash.set(id, entry)
          else trash.delete(id)
        }
        rewind(mark, minted)
        depth--
        throw e
      }
      let done = <R>(out: R): R => {
        if (--depth == 0) log.length = trashLog.length = 0
        return out
      }
      try {
        let out = body(preserving(tx, vocab, (id, at, bundles) => {
          let before = trash.get(id)
          trashLog.push([id, before])
          trash.set(id, {
            id,
            at,
            bundles: [
              ...(before?.bundles ?? []).filter((b) =>
                !bundles.some((n) => n.entity.eid == b.entity.eid)
              ),
              ...bundles,
            ],
          })
        }))
        return (isPromise(out) ? out.then(done, undo) : done(out)) as typeof out
      } catch (e) {
        return undo(e)
      }
    },
  }
}
