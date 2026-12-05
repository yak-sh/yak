// The package's public functions: a query in, the bundles it selects (or the
// rows it answers) out.
//
// Compiling a query produces four things — a test every bundle must pass, the
// sets a match has to lie inside, an ordering, and a window — and this file is
// where they meet. The test is built once, in ./clause.ts, so a query that
// cannot be answered exactly is rejected here, at compile time, rather than
// halfway through an array of bundles.
//
// A query compiles once, the way a regular expression does. @yaks/query hands
// back the same tree for the same text, and the compiled form is kept against
// that tree (and the vocabulary, and the computed rules), so a page asking the
// same question every frame parses and plans it once. A query whose answer
// depends on the moment it is asked (`.due<today`) is the exception: it is
// compiled for its moment, every time.
//
// What a run reads is its source's to say. An array is scanned; a store that
// keeps its entities apart by component or by value (an {@link Index} with
// `wearing` or `keyed`) is read through the smallest set the query says its
// matches lie inside, and every candidate is still tested, so the index decides
// only how much is read.
//
// Results come back in the order the query asks for: `.order=field` sorts by
// that property (a leading `-` descending), the entity number breaks ties, and
// a `.limit`/`.after` window pages within that order — `.after` naming the
// entity to continue past, wherever it sits in the sequence. A window with no
// `.order` is newest-first by entity number, the way a database answers the
// same directives. With neither, the order is the source's: an array's own, or
// whatever order a store's index yields.

import { fromBase64, toBase64 } from '@yaks/fp'
import {
  type After,
  type And,
  type Clause,
  directive,
  type Distinct,
  type Fields,
  type Limit,
  type Order,
  parse,
  type Query as Ast,
  type Tally,
} from '@yaks/query/core'
import { type Tag, tallied, Unsupported, whole } from '@yaks/sql/operands'
import { jsonValued, type Vocab } from '@yaks/vocab'
import {
  BY,
  chained,
  compile,
  type Ctx,
  type Need,
  type Test,
} from './clause.ts'
import {
  type Bundle,
  type Computed,
  type Eid,
  follow,
  type Index,
  index,
  live,
  reader,
} from './read.ts'

/** A query, as text (parsed by @yaks/query) or an already-built AST. */
export type Query = string | Ast

/** Options for one run: the moment a relative time phrase resolves against, and
 * the rules that read the vocabulary's computed properties. */
export type MatchOpts = {
  /** Canonical root candidates, without hiding their referenced entities. */
  eids?: readonly Eid[]
  /** Permission gates compare canonical eids without human-id addressing. */
  exactIds?: boolean
  /** the reference moment for time phrases (default: now) */
  now?: number
  /** Unordered windows use insertion order rather than entity numbers. */
  storageOrder?: boolean
  /** Accept any matching rows when no order or cursor is requested. */
  unordered?: boolean
  /** Select tombstoned entities too, each matched as an entity holding
   * nothing would be (@yaks/graph `ReadOpts.graves`). */
  graves?: boolean
  /** `comp.prop` → the value for one bundle, for a property the vocabulary
   * declares but never stores. The in-memory equivalent of @yaks/sql's
   * `derived` hook: an unregistered computed property is refused, as it is
   * there. */
  computed?: Computed
}

/** What a run reads: an array of bundles, or a store's {@link Index} of
 * them. */
export type Source = readonly Bundle[] | Index

/** A compiled query: the bundles of a source that it selects, in order. */
export type Select = (from: Source) => Bundle[]

/**
 * A compiled filter, applied to one bundle at a time. `among` is what answers
 * questions about other entities — a reference followed to its target, the
 * backlinks of an id, the children of a reverse hop — and defaults to the
 * bundle alone. A caller testing many bundles against one set passes it once,
 * as an {@link Index}. Ordering and windowing are not its job: a filter reports
 * whether one bundle matches, and nothing about where it ranks.
 */
export type Filter = (bundle: Bundle, among?: Source) => boolean

let ast = (q: Query): And => typeof q == 'string' ? parse(q) : q
let indexed = (from: Source): Index =>
  Array.isArray(from) ? index(from) : from as Index

// The directives a selection refuses: an aggregate is a row shape, not a
// selection of entities (rows() lifts it out first), and `.near` needs an
// index no bundle holds. Every other directive (@yaks/query
// `directive()`) sits in the clause list without filtering anything: a
// projection (`fields`, `*`) names which properties the result should carry and
// nothing about which bundles match, so it is carried along and never tested.
let DECLINED = new Set([
  'near',
  'count',
  'distinct',
  'tally',
])

let find = <T extends Clause>(cs: Clause[], kind: string): T | undefined =>
  cs.find((c) => c.kind == kind) as T | undefined

// SQL's ordering, in memory: an absent value first, then numbers, then text.
let rank = (v: unknown): number => v == null ? 0 : typeof v == 'number' ? 1 : 2
let compare = (a: unknown, b: unknown): number => {
  if (rank(a) != rank(b)) return rank(a) - rank(b)
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] != b[i]) return a[i] - b[i]
    }
    return a.length - b.length
  }
  if (rank(a) == 0) return 0
  if (rank(a) == 1) return (a as number) - (b as number)
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

// The compiled forms already built, per vocabulary, per computed-rule registry,
// per query tree, one for each function that compiles one. A form that read
// the reference moment while compiling keeps that moment beside it and is
// reused only for the same one.
type Kind = 'select' | 'filter' | 'rows'
type Kept = {
  at?: number
  physical?: boolean
  unordered?: boolean
  exact?: boolean
  eids?: string
  graves?: boolean
  made: unknown
}
let NONE: Computed = {}
let kept = new WeakMap<
  Vocab,
  WeakMap<Computed, WeakMap<And, Partial<Record<Kind, Kept>>>>
>()

// Build `make` once for this query, vocabulary and rule set, and hand back the
// same compiled form every later time — unless compiling it asked what time it
// is, in which case it is only the same form at the same moment.
let once = <T>(
  q: And,
  vocab: Vocab,
  opts: MatchOpts,
  kind: Kind,
  make: (ctx: Ctx) => T,
): T => {
  let computed = opts.computed ?? NONE
  let byRules = kept.get(vocab)
  if (!byRules) kept.set(vocab, byRules = new WeakMap())
  let byTree = byRules.get(computed)
  if (!byTree) byRules.set(computed, byTree = new WeakMap())
  let forms = byTree.get(q)
  if (!forms) byTree.set(q, forms = {})
  let hit = forms[kind]
  if (
    hit && hit.physical === opts.storageOrder && hit.exact === opts.exactIds &&
    hit.unordered === opts.unordered && hit.graves === opts.graves &&
    hit.eids === JSON.stringify(opts.eids) &&
    (hit.at === undefined || hit.at === opts.now)
  ) {
    return hit.made as T
  }
  let now = opts.now ?? Date.now()
  let timed = false
  let ctx: Ctx = {
    v: vocab,
    get now() {
      timed = true
      return now
    },
    computed: opts.computed ?? {},
    exactIds: opts.exactIds,
    storageOrder: opts.storageOrder,
    unordered: opts.unordered,
    eids: opts.eids,
    graves: opts.graves,
  }
  let made = make(ctx)
  forms[kind] = {
    at: timed ? opts.now ?? NaN : undefined,
    physical: opts.storageOrder,
    unordered: opts.unordered,
    exact: opts.exactIds,
    eids: JSON.stringify(opts.eids),
    graves: opts.graves,
    made,
  }
  return made
}

// One compile step, shared by matcher() and filter(): the query's clauses, the
// test its filter clauses build, and the sets a match lies inside. Every
// refusal happens here.
let compiled = (
  ctx: Ctx,
  q: And,
): { cs: Clause[]; test: Test; needs: Need[] } => {
  let cs = q.clauses
  for (let c of cs) {
    if (DECLINED.has(c.kind)) throw new Unsupported(`.${c.kind}`, '', BY)
  }
  let filters = cs.filter((c) => !directive(c))
  let { test, needs } = compile(ctx, { kind: 'and', clauses: filters })
  if (!ctx.eids) return { cs, test, needs }
  let eids = new Set(ctx.eids)
  return {
    cs,
    test: (b, among) => eids.has(b.entity.eid) && test(b, among),
    needs: [{ eids: [...eids] }],
  }
}

// A directive's path (order, fields, distinct, tally) resolved to the one
// property it names: on this entity, or on the one a chain of references from
// it reaches (`.fields=review.book.doc.title`), found among the rest the way a
// path predicate finds it.
type Field = { read: (b: Bundle, among: Index) => unknown; tag: Tag }
let field = (ctx: Ctx, path: string, projection = false): Field => {
  let hops = ctx.v.aim(path)
  let leaf = hops[hops.length - 1]
  if (!leaf.prop) {
    if (
      !projection || ctx.v.props(leaf.comp).length ||
      ctx.v.comp(leaf.comp)?.computed
    ) {
      throw whole(ctx.v, leaf.comp, BY, path)
    }
    if (hops.length == 1) {
      return { read: (b) => b[leaf.comp] ? 1 : 0, tag: 'number' }
    }
    // A marker an entity reached through references wears
    // (`.fields=member.space.featured`).
    chained(ctx.v, hops)
    let reach = follow(hops)
    return {
      read: (b, among) => reach(b, among)?.[leaf.comp] ? 1 : 0,
      tag: 'number',
    }
  }
  chained(ctx.v, hops)
  let read = reader(ctx.v, leaf.comp, leaf.prop, ctx.computed)
  if (!read) throw new Unsupported('a computed property here', path, BY)
  if (read.tag == 'jsonb' && !projection) {
    let at = `${leaf.comp}.${leaf.prop}`
    throw new Unsupported(
      'ordering by it',
      jsonValued(at),
      BY,
    )
  }
  if (hops.length == 1) return { read: read.read, tag: read.tag }
  let reach = follow(hops)
  return {
    read: (b, among) => {
      let t = reach(b, among)
      return t ? read.read(t, among) : null
    },
    tag: read.tag,
  }
}

// A projected value as storage's `rows()` answers it: a boolean, which reads
// as 0/1 to compare, as `true`/`false` (@yaks/sqlite `projected`).
let said = (f: Field) => (b: Bundle, among: Index): unknown => {
  let v = f.read(b, among)
  return f.tag == 'bool' && v != null ? !!v : v
}

// The sort a query asks for, or null to keep the order given. An explicit
// `.order` survives a window — a window sets how much of a sequence to return,
// never which sequence — and the entity number breaks its ties, so the order is
// total and a page cut here holds the rows a page cut in SQL holds.
// `.order[last]=` puts an absent value last either way, as SQL's `nulls last`;
// without it descending reverses the whole property order, absent first
// ascending. A window with no `.order` is that tiebreak alone: newest first.
let sorter = (
  ctx: Ctx,
  cs: Clause[],
  windowed: boolean,
): (
  among: Index,
) => ((a: Bundle, b: Bundle) => number) | null => {
  let order = find<Order>(cs, 'order')
  if (!order && (!windowed || ctx.unordered && !find<After>(cs, 'after'))) {
    return () => null
  }
  let desc = order?.value.startsWith('-') ?? false
  let last = !!order?.last
  let read = order && field(ctx, desc ? order.value.slice(1) : order.value).read
  return (among) => {
    let place = new Map(among.list.map((b, i) => [b.entity.eid, i]))
    let newest = (a: Bundle, b: Bundle) =>
      (ctx.storageOrder && !order
        ? 0
        : -compare(a.entity.num ?? null, b.entity.num ?? null)) ||
      (ctx.storageOrder && !order ? 1 : -1) *
        ((place.get(a.entity.eid) ?? 0) - (place.get(b.entity.eid) ?? 0))
    let by = read && ((a: Bundle, b: Bundle) => {
      let x = read(a, among), y = read(b, among)
      return last && (x == null || y == null)
        ? Number(x == null) - Number(y == null)
        : (desc ? -1 : 1) * compare(x, y)
    })
    return by ? (a, b) => by(a, b) || newest(a, b) : windowed ? newest : null
  }
}

// The bundles a run tests: the smallest of the sets the query's matches lie
// inside that the source can hand over, or all of them. An array hands over
// only what it holds, so it is scanned; an id list is looked up one by one.
let candidates = (needs: Need[], among: Index): Iterable<Bundle> => {
  let best: Iterable<Bundle> | undefined
  let size = Infinity
  // Several groups read as one, when together they are the smallest yet.
  let groups = (sets: ReadonlyMap<Eid, Bundle>[]) => {
    let total = sets.reduce((sum, s) => sum + s.size, 0)
    if (total >= size) return
    size = total
    best = sets.length == 1 ? sets[0].values() : sets.flatMap((s) => [
      ...s.values(),
    ])
  }
  for (let n of needs) {
    if ('eids' in n) {
      if (n.eids.length >= size) continue
      size = n.eids.length
      best = n.eids.flatMap((eid) => among.of(eid) ?? [])
    } else if ('keys' in n) {
      if (among.keyed) {
        groups(n.keys.map((k) => among.keyed!(n.comp, n.prop, k)))
      }
    } else if ('range' in n) {
      if (among.ranged) groups(among.ranged(n.comp, n.prop, ...n.range))
    } else if (among.wearing) {
      let set = among.wearing(n.comp)
      if (set.size >= size) continue
      size = set.size
      best = set.values()
    }
  }
  return best ?? among.list
}

/**
 * Compile a query into the selection it names: the bundles of a source that
 * match, ordered and windowed as the query asks. The source is all the data
 * the run can see — a reference, a backlink or a reverse hop is looked up in it
 * — and tombstoned entities are left out, the way a database leaves out rows it
 * has marked deleted.
 *
 * Throws {@link Unsupported} at compile time for anything this package cannot
 * answer exactly — see "Refused queries" in the README.
 * `matcher('.book.status=shelved&.book.price<20', vocab)(bundles)` is the
 * matching bundles.
 */
export let matcher = (
  query: Query,
  vocab: Vocab,
  opts: MatchOpts = {},
): Select =>
  once(ast(query), vocab, opts, 'select', (ctx) => selection(ctx, ast(query)))

// The selection a query names, compiled against one context — shared with
// rows(), whose selection is compiled in the same breath and so must read the
// same moment.
let selection = (ctx: Ctx, q: And): Select => {
  let { cs, test, needs } = compiled(ctx, q)
  let limit = find<Limit>(cs, 'limit')
  let after = find<After>(cs, 'after')
  let sorted = sorter(ctx, cs, !!(limit || after))
  return (from) => {
    let among = indexed(from)
    let sort = sorted(among)
    let out: Bundle[] = []
    for (let b of candidates(needs, among)) {
      if ((ctx.graves || live(b)) && test(b, among)) out.push(b)
      if (!sort && limit && out.length >= limit.n) break
    }
    if (sort) out.sort(sort)
    if (after && sort) {
      out = past(
        out,
        among.list,
        after,
        sort,
        !!ctx.storageOrder && !find<Order>(cs, 'order'),
      )
    }
    return limit ? out.slice(0, limit.n) : out
  }
}

// The `.after` cursor: the rows strictly past the anchor entity's own place in
// the order. The anchor is found by its entity number — one cursor form for
// every ordering — and it is looked up in the whole array rather than among the
// matches, because an anchor that no longer matches the query still names a
// place in the order. An anchor that is not in the array at all leaves the page
// whole, which is the first page. @yaks/sql compiles the same rule as a keyset
// predicate.
let past = (
  out: Bundle[],
  bundles: readonly Bundle[],
  after: After,
  sort: (a: Bundle, b: Bundle) => number,
  physical = false,
): Bundle[] => {
  let at = bundles.find((b) =>
    'n' in after ? b.entity.num == after.n : b.entity.eid == after.eid
  )
  return at ? out.filter((b) => sort(at, b) < 0) : physical ? [] : out
}

/** One row of {@link rows}: `{ eid }` with any projected values beside it, or
 * an aggregate's `{ value, n }`. */
export type Row = Record<string, unknown>

let AGGS = new Set(['count', 'distinct', 'tally'])
// What shapes a sequence. An aggregate is not one: it counts everything the
// filter selects, so a `.limit=20` board's tally still says how many match.
let SEQUENCE = new Set(['order', 'limit', 'after'])

/**
 * Compile a query into the rows @yaks/sql's `rows()` answers for it, over the
 * bundles in hand: one `{ eid }` per match, or an aggregate's rows. A
 * `.fields` projection puts each value it names beside the eid, keyed by its
 * path as written, through references too. `.count` is one
 * `{ value: '', n }`; `.tally=prop` is a `{ value, n }` per value and
 * `.distinct=prop` a `{ value }` per value, absent and empty values dropped
 * and sorted by value. As there, a number is counted as the number it is and a
 * text, enum or eid as its text, anything else is refused (@yaks/sql
 * `tallied`), and an aggregate ignores `.order`, `.limit` and `.after`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 *
 * let status = { type: 'string' }
 * let book = { type: 'string', ref: 'entity' }
 * let vocab = loadVocab([{
 *   $defs: {
 *     book: { component: true, properties: { status } },
 *     review: { component: true, properties: { book } },
 *   },
 * }])
 * let sold = (eid: string) => ({ entity: { eid }, book: { status: 'sold' } })
 * let r1 = { entity: { eid: 'r1' }, review: { book: 'b2' } }
 * let shop = [sold('b1'), sold('b2'), r1]
 * assertEquals(rows('.book&.tally=book.status', vocab)(shop), [
 *   { value: 'sold', n: 2 },
 * ])
 * assertEquals(rows('.review&.fields=review.book.book.status', vocab)(shop), [
 *   { eid: 'r1', 'review.book.book.status': 'sold' },
 * ])
 * ```
 */
export let rows = (
  query: Query,
  vocab: Vocab,
  opts: MatchOpts = {},
): (from: Source) => Row[] =>
  once(ast(query), vocab, opts, 'rows', (ctx) => {
    let cs = ast(query).clauses
    let agg = cs.find((c) => AGGS.has(c.kind))
    let select = selection(ctx, {
      kind: 'and',
      clauses: agg ? cs.filter((c) => c != agg && !SEQUENCE.has(c.kind)) : cs,
    })
    if (!agg) {
      let fields = (find<Fields>(cs, 'fields')?.fields ?? []).map((f) => {
        let at = f.path.join('.')
        return [at, said(field(ctx, at, true))] as const
      })
      return (bs: Source) => {
        let among = indexed(bs)
        return select(among).map((b) => {
          let row: Row = { eid: b.entity.eid }
          for (let [at, read] of fields) row[at] = read(b, among)
          return row
        })
      }
    }
    if (agg.kind == 'count') {
      return (bs: Source) => [{ value: '', n: select(bs).length }]
    }
    let path = (agg as Distinct | Tally).path.join('.')
    let f = field(ctx, path)
    let read = said(f), tag = f.tag
    let counted = tag == 'binary' ? 'binary' : tallied(tag)
    if (!counted) {
      throw new Unsupported('.distinct/.tally', `over a ${tag} property`, BY)
    }
    let key = (v: unknown) =>
      v == null
        ? null
        : counted == 'binary'
        ? toBase64(v as Uint8Array)
        : counted == 'number'
        ? v
        : String(v) || null
    return (bs: Source) => {
      let among = indexed(bs)
      let n = new Map<unknown, number>()
      for (let b of select(among)) {
        let k = key(read(b, among))
        if (k != null) n.set(k, (n.get(k) ?? 0) + 1)
      }
      let restored = (v: unknown) =>
        counted == 'binary' ? fromBase64(v as string) : v
      let values = [...n.keys()].sort((a, b) =>
        compare(restored(a), restored(b))
      )
      return agg.kind == 'tally'
        ? values.map((value) => ({ value: restored(value), n: n.get(value) }))
        : values.map((value) => ({ value: restored(value) }))
    }
  })

/**
 * Compile a query into its filter alone — does this one bundle match? — for a
 * caller that already keeps its own order, or that is re-testing the single
 * bundle that just changed rather than sweeping a whole array.
 *
 * The query's ordering and window are ignored (a window is a property of a
 * sequence, not of one bundle); everything else answers exactly as
 * {@link matcher} does.
 */
export let filter = (
  query: Query,
  vocab: Vocab,
  opts: MatchOpts = {},
): Filter =>
  once(ast(query), vocab, opts, 'filter', (ctx) => {
    let { test } = compiled(ctx, ast(query))
    return (bundle: Bundle, among: Source = [bundle]) =>
      (ctx.graves || live(bundle)) && test(bundle, indexed(among))
  })
