import { COLUMNS, logicalVocab } from '@yaks/sql/core'
import { readingVocab } from './shape.ts'
import { Unpointed } from './error.ts'
import {
  cardinality,
  census,
  classified,
  installed,
  POPULATION,
  populationCount,
  populations,
} from './population.ts'
// Reads: a query in, whole entities out. This is the SELECT half of the
// adapter. The heavy lifting — turning a query into SQL — belongs to the
// sibling packages: @yaks/query parses the query text into an AST, @yaks/vocab
// describes the vocabulary, and @yaks/sql compiles the two into a statement
// that selects the matching entities' ids. This file runs that statement, then
// gathers each matched entity's components into a bundle.
//
// `rows()` is the raw form: it returns the compiled statement's rows verbatim,
// which is what aggregate and projection queries (a count, a tally, a field
// list) want. `read()` is the whole-entity form built on it: it takes the ids
// `rows()` returns and reads back every component each entity has.
// `screened()` is the statement alone, for a search beside the graph to run.

import { unraised } from './raise.ts'
import { installed as received } from './meta.ts'
import { field } from '@yaks/sql/query'
import { type And, parse, paths } from '@yaks/query/core'
import type { Prop, Vocab } from '@yaks/vocab'
import {
  absentDerived,
  among,
  and,
  as,
  type Backings,
  type BindOpts,
  col,
  compile,
  cross,
  type Cte,
  type Derived,
  derivedOf,
  type Driver,
  each,
  eidAt,
  eidOf,
  eq,
  exists,
  type Expr,
  fn,
  from,
  idOf,
  type Join,
  join,
  left,
  lit,
  oneOf,
  op,
  or,
  pinned,
  type Query as Sub,
  type Raw,
  render,
  revision,
  type Row,
  screen,
  type Select,
  select,
  type Selection,
  setOf,
  type Source,
  sourceScreen,
  storedOnly,
  sub,
  table,
  tagged,
  tagIn,
  type Tags,
  val,
  visibleBacked,
  visibleDerived,
} from '@yaks/sql/query'
import type { Bundle, Comp } from './bundle.ts'
import { sha256 } from '@yaks/graph/sha256'
import { tombstoned } from '@yaks/graph/bundle'
import { catalog, described as learn, descriptor } from './catalog.ts'
import { unit } from './unit.ts'
import { foundSpines } from './memo.ts'
import { decoded, jsonOut, projected } from './jsonb.ts'
import { tables } from './layout.ts'

// A query, as text or as an already-built AST. Text is parsed; an AST passes
// through, so a caller may hand-build one with @yaks/query's builders.
export type Query = string | And

export let ast = (q: Query): And => typeof q == 'string' ? parse(q) : q

// The raw compiled rows for a query — a membership query returns `{ eid }` per
// match, an aggregate returns its value/count shape, and a `.fields`
// projection's columns come back as a component read would return them. The
// values are bound as parameters.
export let rows = (
  driver: Driver,
  vocab: Vocab,
  query: Query,
  opts: BindOpts = {},
): Row[] => {
  let ask = () => {
    let parsed = ast(query)
    // A store's counted populations are of the living.
    let shape =
      opts.graves || opts.archetypes?.pending || !vocab.comp('archetype')
        ? undefined
        : cardinality(parsed, vocab, opts)
    if (
      shape && (!opts.archetypes || opts.archetypes({}) != undefined) &&
      classified(driver)
    ) {
      if (shape.tally || shape.archetype || opts.visibility?.entity) {
        let buckets = populations(driver)?.filter((b) => {
          let row = { entity: { eid: b.value, archetype: b.value } }
          return shape.visible(b.tables) &&
            (!shape.archetype || shape.archetype(row))
        })
        if (buckets) {
          return shape.tally
            ? buckets.map(({ value, n }) => ({ value, n }))
            : [{
              value: '',
              n: buckets.reduce((n, b) =>
                n + (!shape.comp || shape.comp == 'entity' ||
                    b.tables.includes(shape.comp)
                  ? b.n
                  : 0), 0),
            }]
        }
      } else {
        let n = populationCount(driver, shape.comp, shape.presence)
        if (n != undefined) return [{ value: '', n }]
      }
    }
    let population =
      !opts.graves && !opts.archetypes?.pending && parsed.clauses.length == 1 &&
        parsed.clauses[0].kind == 'tally' &&
        parsed.clauses[0].path.join('.') == 'entity.archetype' &&
        installed(driver) && classified(driver)
        ? POPULATION
        : undefined
    let compiled = compile(
      parsed,
      readingVocab(driver, vocab),
      catalogued(driver, vocab, {
        ...opts,
        population,
        census: census(driver),
      }),
    )
    // An answer proved without the engine (@yaks/sql `compile`) stands on a
    // file that was installed: one that never was is refused by the engine,
    // as a read of tables it does not hold.
    let proved = compiled.answer && (!driver.file || received(driver) != null)
      ? compiled.answer
      : undefined
    return (proved ?? driver.query(compiled)).map((r) =>
      projected(vocab, r, parsed)
    )
  }
  // The catalog and entity statement must see the same commit. Otherwise a
  // concurrent writer could introduce a new matching set between the two. A
  // read unit is one snapshot without the write lock, so a long query never
  // makes a writer on another connection wait (./unit.ts).
  return unit(driver, ask, 'read')
}

// A compile's options over this file: the caller's, and the file's archetype
// catalog where the vocabulary keeps one, so every presence and kind test is
// a lookup on the archetype index.
let catalogued = (driver: Driver, vocab: Vocab, opts: BindOpts): BindOpts => ({
  ...opts,
  archetypes: opts.archetypes ?? catalog(driver),
  // Where the vocabulary declares none, the descriptors every file keeps
  // (./ddl.ts) are the store's bookkeeping, and no entity of its graph.
  ...vocab.comp('archetype') ? {} : { bookkeeping: KEPT },
  stable: opts.stable ?? driver.stable,
  length: opts.length ?? driver.length,
})
let KEPT = ['archetype']

/**
 * The entities a query admits, as a statement selecting their integer ids as
 * `id` (@yaks/sql `screen`), compiled as this file's reads are: what a search
 * run beside the graph is narrowed by. It names the archetypes that match now,
 * so run it before anything else writes.
 */
export let screened = (
  driver: Driver,
  vocab: Vocab,
  query: Query,
  opts: BindOpts = {},
): Selection | null =>
  screen(
    ast(query),
    readingVocab(driver, vocab),
    catalogued(driver, vocab, opts),
  )

// The properties a gather reads: the stored ones, plus any computed property
// the caller registered an expression for. A computed property has no row to
// read, so without a registration there is nothing to select — but with one it
// is a column like any other, and leaving it out of the bundle while the filter
// resolves it would make `.task.status=open` select rows whose `status` the
// result does not carry.
let read1 = (v: Vocab, comp: string, derived: Derived): Prop[] =>
  v.props(comp).map((p) => v.prop(comp, p)!)
    .filter((c) =>
      (!c.computed || derived[`${comp}.${c.prop}`]) &&
      derived[`${comp}.${c.prop}`]?.whole !== false
    )

// The projected read for one component: each scalar straight off the row, each
// reference joined back to its target's eid, each JSON value as its JSON text
// (./jsonb.ts, parsed by `decoded` once the row is back), keyed by the owner
// eid. A component with no properties reads a bare presence flag.
//
// A property whose read differs from its storage is read through its registered
// expression instead — the same `derived` registry @yaks/sql consults when it
// compiles a query (see @yaks/sql/derived.ts). That is what keeps the two
// readers agreeing: a value the filter resolves one way cannot come back
// gathered another. It is also where a content-addressed property is
// resolved — @yaks/blob registers one override per body property, and the
// gather returns the text rather than the address the row holds.
//
// So the component table is aliased by its own name here, exactly as the binder
// joins it, and an override's `deps` are left-joined the same way: a registered
// expression is written once and reads the same in both places.
//
// A reference to a computed component's entity (the journal's `_change.tx`)
// reads as that entity's eid, written out from the id it holds: such an
// entity has no row in the entity table to join (@yaks/sql `Backing`).
//
// Read `named`, a reference reads as the id it holds instead, listed in
// `refs`: a set read names every id it found in one statement afterwards
// (`naming`), rather than joining the entity table once per row for an eid
// that most rows share.
//
// A reference to a backed entity reads the tag its eid ends with from the
// statement's binding (@yaks/sql `tagIn`), listed in `tagged`: the statement
// binds those (`tagging`), so one projection serves every store.
type Projection = {
  sel: Expr[]
  joins: Join[]
  refs?: string[]
  tagged?: string[]
}
let projection = (
  v: Vocab,
  comp: string,
  derived: Derived,
  backed: Backings,
  tags: Tags,
  named = false,
): Projection => {
  let own = (prop: string) => col(prop, comp)
  let sel: Expr[] = []
  let joins: Join[] = []
  let refs: string[] = []
  let reading = new Set<string>()
  let deps = new Set<string>()
  for (let c of read1(v, comp, derived)) {
    let over = derived[`${comp}.${c.prop}`]
    let tag = c.ref && backed[c.ref] && tags[c.ref] ? c.ref : undefined
    if (over) {
      for (let d of over.deps ?? []) deps.add(d)
      let value = !c.computed && storedOnly(over, v)
        ? over.text!(own(field(c.prop)))
        : over.expr(own('entity'))
      sel.push(as(value, c.prop))
    } else if (tag) {
      reading.add(tag)
      sel.push(as(eidAt(tagIn(tag), own(field(c.prop))), c.prop))
    } else if (c.category == 'ref' && named) {
      refs.push(c.prop)
      sel.push(as(own(field(c.prop)), c.prop))
    } else if (c.category == 'ref') {
      let a = `r_${c.prop.replaceAll(/[^A-Za-z0-9]/g, '_')}`
      joins.push(left(table('entity', a), eq(col('id', a), own(field(c.prop)))))
      sel.push(as(col('eid', a), c.prop))
    } else if (c.scalar == 'jsonb') {
      sel.push(as(jsonOut(own(field(c.prop))), c.prop))
    } else {
      sel.push(as(own(field(c.prop)), c.prop))
    }
  }
  for (let d of deps) {
    if (d == comp) continue
    joins.push(left(table(d), eq(col('entity', d), own('entity'))))
  }
  return {
    sel,
    joins,
    ...refs.length ? { refs } : {},
    ...reading.size ? { tagged: [...reading] } : {},
  }
}

// The `with` a statement reading `p` binds its tags in.
let tagging = (p: Projection, tags: Tags = {}): Cte[] =>
  p.tagged ? tagged(tags, p.tagged) : []

// What `key` holds in `m`, made on first ask.
let at = <K, V>(
  m: { get(k: K): V | undefined; set(k: K, v: V): unknown },
  key: K,
  make: () => V,
): V => {
  let v = m.get(key)
  if (v === undefined) m.set(key, v = make())
  return v
}

// A read's trees, kept per vocabulary and registries while they live. A store
// asks the same few reads thousands of times a session, and @yaks/sql renders
// a tree it has seen once, so only the part holding the ids is written again.
// The registries are built once per store and never changed.
let NONE = {}
let kept = new WeakMap<
  object,
  WeakMap<object, WeakMap<object, Map<string, Projection>>>
>()
// The registry the reads of `comps` are kept under: `derived`, or one shared by
// every caller where no property of theirs is derived. Each reader's scope makes
// a registry of its own (@yaks/sql `visibleDerived`), and a component read
// straight off its row reads the same under them all.
let registry = (
  v: Vocab,
  comps: string[],
  derived: Derived = NONE,
): Derived => {
  let all = derivedOf(v, derived)
  return comps.some((c) => v.props(c).some((p) => all[`${c}.${p}`]))
    ? derived
    : NONE
}
// A status a vocabulary's ladder computes is read like any registered one
// (@yaks/sql `derivedOf`).
// The tags are each store's own, so only which components carry one keys it.
let project = (
  v: Vocab,
  comp: string,
  derived: Derived = NONE,
  backed: Backings = NONE,
  tags: Tags = NONE,
  named = false,
): Projection => {
  let all = derivedOf(v, registry(v, [comp], derived))
  return at(
    at(
      at(at(kept, v, () => new WeakMap()), all, () => new WeakMap()),
      backed,
      () => new Map(),
    ),
    `${named} ${comp} ${Object.keys(tags)}`,
    () => projection(v, comp, all, backed, tags, named),
  )
}

// The eids of the entities these ids are, in one statement: what a set read
// asks once for every reference its rows hold. An id no entity has stays
// unnamed, as a reference whose target is gone reads.
let naming = (driver: Driver, ids: Iterable<unknown>): Map<number, string> => {
  let asked = [
    ...new Set([...ids].flatMap((id) => id == null ? [] : [Number(id)])),
  ]
  if (!asked.length) return new Map()
  return new Map(
    driver.query(select({
      cols: [col('id', 'e'), col('eid', 'e')],
      ...owning(asked, table('entity', 'e'), col('id', 'e')),
    })).map((r) => [Number(r.id), String(r.eid)]),
  )
}
// A row's references, named.
let named = (
  value: Row,
  refs: string[] | undefined,
  names: Map<number, string>,
): Row => {
  if (!refs) return value
  let out = { ...value }
  for (let prop of refs) {
    out[prop] = out[prop] == null ? null : names.get(Number(out[prop])) ?? null
  }
  return out
}

/**
 * The rows of `comp` that table `name` holds where `where` matches, each read
 * as a whole read reads its component (references as eids, JSON parsed,
 * booleans as booleans), by its owner's id. The table stands where the
 * component's would, aliased by its name: its table of versions
 * (./history.ts) does, so any version reads as the live row it was.
 */
export let valuesOf = (
  ...[driver, vocab, comp, name, where, opts]: Reading
): [number, Comp][] =>
  versionsIn(driver, vocab, comp, name, where, opts)
    .map(([id, value]) => [id, value])

type Reading = [
  driver: Driver,
  vocab: Vocab,
  comp: string,
  name: string,
  where: Expr,
  opts?: BindOpts,
]

/** The same rows, each with the table's columns named in `also` beside its
 * value, and only those holding `text` in a property where it is given. */
export let versionsIn = (
  ...[driver, vocab, comp, name, where, opts = {}, { also = [], text } = {}]: [
    ...Required<Reading>,
    { also?: string[]; text?: string }?,
  ] | Reading
): [number, Comp, Row][] => {
  let p = project(vocab, comp, opts.derived, opts.backed, opts.tags, true)
  // A JSON property holds the text as JSON writes it.
  let holds = text == null ? [] : [or(
    ...p.sel.flatMap((e) => {
      if (e.t != 'as' && e.t != 'col' || p.refs?.includes(e.name)) return []
      let said = vocab.prop(comp, e.name)?.scalar == 'jsonb'
        ? JSON.stringify(text).slice(1, -1)
        : text
      let from = e.t == 'as' ? e.e : e
      return [op('>', fn('instr', from, val(said)), lit(0))]
    }),
    lit(false),
  )]
  // Read the stored address beside the resolved text to distinguish a
  // missing value from text the store can no longer supply.
  let addresses = vocab.props(comp).filter((prop) => {
    let over = opts.derived?.[`${comp}.${prop}`]
    return over?.text && (opts.kept ||
      !vocab.prop(comp, prop)?.computed && storedOnly(over, vocab))
  })
  let rows = driver.query(select({
    with: tagging(p, opts.tags),
    cols: [
      as(col('entity', comp), '@id'),
      ...also.map((c) => as(col(c, comp), `@${c}`)),
      ...addresses.map((prop) => as(col(field(prop), comp), `#${prop}`)),
      ...p.sel,
    ],
    from: table(name, comp),
    joins: p.joins,
    where: and(where, ...holds),
  }))
  let names = naming(
    driver,
    rows.flatMap((r) => p.refs?.map((x) => r[x]) ?? []),
  )
  return rows.map(({ '@id': id, ...row }) => {
    let beside: Row = {}
    for (let c of also) {
      beside[c] = row[`@${c}`]
      delete row[`@${c}`]
    }
    for (let prop of addresses) {
      let address = row[`#${prop}`]
      delete row[`#${prop}`]
      if (address == null || row[prop] != null) continue
      row[prop] = opts.kept?.(String(address)) ?? null
      if (row[prop] == null) beside.incomplete = true
    }
    return [
      Number(id),
      decoded(vocab, comp, named(row, p.refs, names)) as Comp,
      beside,
    ]
  })
}

/** Whole components keyed by identity, for reads that select one version. */
export let rowsOf = (...args: Parameters<typeof valuesOf>): Map<number, Comp> =>
  new Map(valuesOf(...args))

// One component's read, whatever names its owners: `lead` is what is selected
// before the component's own columns, `owner` the condition on `o`, the
// owner's spine row.
let selectComp = (
  v: Vocab,
  comp: string,
  derived: Derived,
  lead: Expr[],
  owner: Expr,
): Select => {
  let { sel, joins } = project(v, comp, derived)
  return select({
    cols: [...lead, ...(sel.length ? sel : [as(lit(1), 'present')])],
    from: table(comp),
    joins: [
      join(table('entity', 'o'), eq(col('id', 'o'), col('entity', comp))),
      ...joins,
    ],
    where: owner,
  })
}

/**
 * The SELECT that reads one component of one entity, named by its eid.
 * Exported because gathering a bundle is every SQLite-shaped adapter's job,
 * and they must all read a property the same way: @yaks/d1 sends these
 * statements as one batch instead of one at a time, and nothing else differs.
 */
// Remote adapters already explicitly plan their component projections. Keep
// their established gather contract; SQLite's own get/read uses the opted-out
// projection above. An adapter can opt in through the property registry.
let complete = new WeakMap<Derived, Derived>()
let completeDerived = (derived: Derived): Derived =>
  at(complete, derived, () => ({
    ...derived,
    ...Object.fromEntries(
      Object.entries(derived).filter(([, d]) => d.whole === false).map((
        [p, d],
      ) => [p, { ...d, whole: true }]),
    ),
  }))

export let compSql = (
  v: Vocab,
  comp: string,
  eid: string,
  derived: Derived = {},
): Select =>
  selectComp(
    v,
    comp,
    completeDerived(derived),
    [],
    eq(col('eid', 'o'), val(eid)),
  )

/**
 * The column a set-shaped read keys its rows by. Not a component prop — a prop
 * is an identifier, so nothing in a vocabulary can collide with it.
 */
export let OWNER = '@eid'

/**
 * The same read widened from one entity to a set: every entity `owners` names,
 * each row carrying its owner's eid under {@link OWNER}. `owners` is a query
 * selecting one `eid` column.
 *
 * This is what makes a whole read one round trip over a remote database
 * (@yaks/d1 `wholeSql`): the hits are named by the query that found them
 * instead of by eids a first trip had to go and fetch.
 */
export let setSql = (
  v: Vocab,
  comp: string,
  owners: Sub,
  derived: Derived = {},
): Select =>
  selectComp(
    v,
    comp,
    completeDerived(derived),
    [as(col('eid', 'o'), OWNER)],
    among(col('eid', 'o'), owners),
  )

/**
 * An entity's tombstone, or null: the grave of the entity whose id `id` reads.
 * A subquery on the tombstone's key rather than a join, so it is answered by
 * that key whatever the planner's statistics remember: told a store's graves
 * were few, SQLite would rather scan every one of them for each entity it reads
 * than seek the one it needs.
 */
export let grave = (id: Expr): Expr =>
  sub(select({
    cols: [col('entity', 't')],
    from: table('tombstone', 't'),
    where: eq(col('entity', 't'), id),
  }))

/**
 * The spine rows of the entities `which` names, as `e`: each one's id, eid,
 * number and grave, and its archetype's eid and table set where the
 * vocabulary declares archetypes. What every whole read starts from. Left
 * `kind`-only, it carries the archetype as the id the entity points at
 * (`@kind`), which every file this package installs keeps, for a reader that
 * knows the descriptors already (`kinded`).
 */
/** A spine row's number and the letter of its series, as an `entity` row
 * carries them: nothing where it has no number, and no prefix on a row
 * numbered before series had letters. */
export let numberOf = (
  row: Row,
): { num?: number; prefix?: string } =>
  row.num == null ? {} : {
    num: Number(row.num),
    ...row.prefix == null ? {} : { prefix: String(row.prefix) },
  }

/** Decode the identity a spine row exposes in this vocabulary. The storage
 * layout keeps a number and archetype even where the vocabulary omits them. */
export let spineIdentity = (vocab: Vocab): (row: Row) => Bundle['entity'] => {
  let numbered = !!vocab.prop('entity', 'num')
  let typed = !!vocab.comp('archetype')
  return (row) => ({
    eid: String(row.eid),
    ...(numbered ? numberOf(row) : {}),
    ...(!typed || row.archetype == null
      ? {}
      : { archetype: String(row.archetype) }),
  })
}

export let spine = (vocab: Vocab, which: Expr, kind = false): Select => {
  let typed = !!vocab.comp('archetype')
  return select({
    cols: [
      col('id', 'e'),
      col('eid', 'e'),
      col('num', 'e'),
      col('prefix', 'e'),
      as(grave(col('id', 'e')), 'dead'),
      ...(kind ? [as(col('archetype', 'e'), '@kind')] : !typed ? [] : [
        as(col('eid', 'a'), 'archetype'),
        as(col('tables', 'shape'), '@tables'),
      ]),
    ],
    from: table('entity', 'e'),
    joins: [
      ...(typed && !kind
        ? [
          left(table('entity', 'a'), eq(col('id', 'a'), col('archetype', 'e'))),
          left(
            table('archetype', 'shape'),
            eq(col('entity', 'shape'), col('archetype', 'e')),
          ),
        ]
        : []),
    ],
    where: which,
  })
}

// The rows of `src` whose `key` is one of `ids`, driven from the requested
// set. SQLite estimates json_each at a fixed cardinality, so an IN subquery
// can choose a table scan when statistics remember a small component (even
// after its history grows); CROSS JOIN keeps the owners outside the indexed
// spine/component probes. One owner is an equality on the key instead, which
// reads no list.
let owning = (
  ids: readonly (string | number)[],
  src: Source,
  key: Expr,
): { from: Source; joins: Join[]; where: Expr } =>
  ids.length == 1 ? { from: src, joins: [], where: eq(key, val(ids[0])) } : {
    from: from(each(ids), '@owners'),
    joins: [cross(src)],
    where: eq(key, col('value', '@owners')),
  }
let namedSpine = (vocab: Vocab, eids: string[]): Select => {
  let { from, joins, where } = owning(
    eids,
    table('entity', 'e'),
    col('eid', 'e'),
  )
  let base = spine(vocab, where, true)
  return select({ ...base, from, joins: [...joins, ...base.joins!] })
}

// An archetype's eid and tables never change once its row stands, and a store
// holds a few dozen, so a read keeps them per connection rather than joining
// both into every entity it reads. A new descriptor, a deleted entity or a
// rollback starts the keeping over (@yaks/sql `revision`).
let kinds = new WeakMap<Driver, { at: number; held: Map<number, Row> }>()

/**
 * Descriptors a patch wrote since revision `from`, as its entity's id, eid and
 * table set, where nothing else moved one: what this connection keeps of the
 * catalog (./catalog.ts) and of the archetypes its reads name takes them in
 * rather than reading every descriptor again.
 */
export let described = (
  driver: Driver,
  from: number,
  rows: readonly { id: number; eid: string; tables: string }[],
): void => {
  let cache = kinds.get(driver)
  if (cache?.at == from) {
    for (let r of rows) cache.held.set(r.id, { ...r })
    cache.at = revision(driver, 'descriptors')
  }
  learn(driver, from, rows)
}
let kinded = (driver: Driver, rows: Row[]): Row[] => {
  let at = revision(driver, 'descriptors')
  let cache = kinds.get(driver)
  if (cache?.at != at) kinds.set(driver, cache = { at, held: new Map() })
  let { held } = cache
  let missing = [
    ...new Set(
      rows.flatMap((r) =>
        r['@kind'] == null || held.has(Number(r['@kind']))
          ? []
          : [Number(r['@kind'])]
      ),
    ),
  ]
  if (missing.length) {
    let { from, joins, where } = owning(
      missing,
      table('entity', 'e'),
      col('id', 'e'),
    )
    let found = driver.query(select({
      cols: [col('id', 'e'), col('eid', 'e'), col('tables', 'a')],
      from,
      joins: [
        ...joins,
        left(table('archetype', 'a'), eq(col('entity', 'a'), col('id', 'e'))),
      ],
      where,
    }))
    for (let row of found) held.set(Number(row.id), row)
  }
  for (let row of rows) {
    let kind = row['@kind'] == null ? undefined : held.get(Number(row['@kind']))
    row.archetype = kind?.eid ?? null
    row['@tables'] = kind?.tables ?? null
  }
  return rows
}

// A previous table set is only a guess about which read to prepare. The read
// always fetches the current spine, descriptor and component values together;
// a descriptor that names another table sends it through the ordinary gather.
let shapes = new WeakMap<
  Driver,
  WeakMap<Vocab, Map<string, readonly string[]>>
>()
let stored = new WeakMap<Vocab, Set<string>>()
let readable = (vocab: Vocab) => at(stored, vocab, () => new Set(tables(vocab)))
// A joined read rendered for one entity and for many, each with the place of
// the bind that names them, which holds `ANY` until a read names its own.
let ANY = '\0'
type Named = { statement: Raw; at: number }
// `tagged` names the components whose tags the statements bind first. `apart`
// names those the statement leaves to their own ({@link apartGet}).
type Joined = {
  one: Named
  many: Named
  names: string[]
  props: string[][]
  tagged: string[]
  apart: string[]
}
let joined = new WeakMap<
  Vocab,
  WeakMap<object, WeakMap<object, Map<string, Joined | null>>>
>()
let bounded = <K, V>(cache: Map<K, V>, key: K, value: V, limit: number) => {
  if (cache.size >= limit && !cache.has(key)) {
    cache.delete(cache.keys().next().value!)
  }
  cache.set(key, value)
  return value
}

// Whether `comp` is read by a statement of its own (@yaks/sql
// `DerivedProp.apart`).
let isApart = (vocab: Vocab, comp: string, derived?: Derived): boolean => {
  let all = derivedOf(vocab, derived)
  return vocab.props(comp).some((prop) => all[`${comp}.${prop}`]?.apart)
}

let aparts = new WeakMap<Projection, Named & { tagged: string[] }>()

// The rows `comp` holds for these owners, under their id as `@id`. One text for
// any set of components and any number of owners, so a connection compiles its
// long expression once. The owners are a list even where there is one: with
// `= ?` against the row the expression reads, SQLite took as long to step the
// statement every time as to compile it.
let apartGet = (
  driver: Driver,
  vocab: Vocab,
  comp: string,
  opts: BindOpts,
  ids: number[],
): Row[] => {
  let reading = readingVocab(driver, vocab)
  let p = project(reading, comp, opts.derived, opts.backed, opts.tags)
  let plan = aparts.get(p)
  if (!plan) {
    let any = [ANY, ANY]
    let owners = owning(any, table(comp), col('entity', comp))
    let names = p.tagged ?? []
    let statement = render(
      {
        ...select({
          cols: [as(col('entity', comp), '@id'), ...p.sel],
          ...owners,
          joins: [...owners.joins, ...p.joins],
        }),
        with: tagged(Object.fromEntries(names.map((c) => [c, ''])), names),
      },
      undefined,
      undefined,
      reading,
    )
    let at = statement.params.indexOf(JSON.stringify(any))
    aparts.set(p, plan = { statement, at, tagged: names })
  }
  let params = [...plan.statement.params]
  plan.tagged.forEach((c, i) => params[i] = opts.tags![c])
  params[plan.at] = JSON.stringify(ids)
  return driver.query({ ...plan.statement, params })
}

// Each facet's references and derived dependencies have their own scope.
// Inline joins retain indexed owner probes; a LEFT JOIN over a subquery with
// its own joins would make SQLite materialize that facet's entire table.
let scoped = (
  p: Projection,
  name: string,
  prefix: string,
): Projection | null => {
  let aliases = new Map([[name, prefix]])
  for (let j of p.joins) {
    if (j.src.t != 'table') return null
    let alias = j.src.as ?? j.src.name
    aliases.set(alias, `${prefix}:${alias}`)
  }
  let raw = false
  let rename = (node: unknown): unknown => {
    if (!node || typeof node != 'object') return node
    if (Array.isArray(node)) return node.map(rename)
    let value = node as Record<string, unknown>
    // Bound/literal values are data, not SQL trees. A lowered fragment cannot
    // have its identifiers renamed, so it retains the ordinary gather.
    if (value.t == 'val' || value.t == 'lit') return node
    if (value.t == 'raw') {
      // A compiler-proven closed relation has no outer aliases to rename.
      // Other fragments might refer to this row, even inside FROM subqueries.
      if (!value.closed) raw = true
      return node
    }
    if (value.t == 'col') {
      return { ...value, of: aliases.get(String(value.of)) ?? value.of }
    }
    if (value.t == 'table') {
      return {
        ...value,
        as: aliases.get(String(value.as ?? value.name)) ?? value.as,
      }
    }
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, rename(v)]),
    )
  }
  let out = rename(p) as Projection
  return raw ? null : out
}

let joinedPlan = (
  vocab: Vocab,
  names: string[],
  opts: BindOpts,
): Joined | null => {
  let cache = at(
    at(
      at(joined, vocab, () => new WeakMap()),
      registry(vocab, names, opts.derived),
      () => new WeakMap(),
    ),
    opts.backed ?? NONE,
    () => new Map(),
  )
  let key = JSON.stringify([names, Object.keys(opts.tags ?? {})])
  if (cache.has(key)) return cache.get(key)!
  let base = namedSpine(vocab, [ANY, ANY])
  let columns = [...base.cols!]
  let props: string[][] = []
  let reading = new Set<string>()
  let width = columns.length
  let apart: string[] = []
  for (let [i, name] of names.entries()) {
    if (isApart(vocab, name, opts.derived)) {
      apart.push(name)
      props.push([])
      continue
    }
    let alias = `@g${i}`
    let p = scoped(
      project(vocab, name, opts.derived, opts.backed, opts.tags),
      name,
      alias,
    )
    // A row is packed as JSON, which holds no bytes: a component with a
    // binary property keeps the set-shaped gather.
    let bytes = vocab.props(name).some((prop) =>
      vocab.prop(name, prop)?.scalar == 'binary'
    )
    if (!p || bytes) return bounded(cache, key, null, 128)
    p.tagged?.forEach((c) => reading.add(c))
    let fields = p.sel.map((e) => {
      if (e.t != 'as' && e.t != 'col') {
        throw Error('a projected property needs a name')
      }
      return e.name
    })
    props.push(fields)
    width += fields.length + 1
    // The outer read and every nested projection fit workerd's column and
    // SQLite's joined-table limits. Wide entities keep the set-shaped gather.
    if (width > COLUMNS || p.joins.length + 1 > 60) {
      return bounded(cache, key, null, 128)
    }
    // Read every value in one primary-key lookup. A scalar lookup pins the
    // plan even for one-row statistics; packing the row avoids billing that
    // same lookup again for each property. Concatenation drops JSON's subtype
    // so every adapter returns the same text for this internal projection.
    columns.push(as(
      sub(select({
        cols: [op(
          '||',
          fn(
            'json_array',
            col('entity', alias),
            ...p.sel.map((e) => e.t == 'as' ? e.e : e),
          ),
          lit(''),
        )],
        from: table(name, alias),
        joins: p.joins,
        where: eq(col('entity', alias), col('id', 'e')),
      })),
      `@${i}`,
    ))
  }
  // Bound first, each store's own tags are the statement's first parameters.
  let tags = [...reading]
  let blank = Object.fromEntries(tags.map((c) => [c, '']))
  let named = (eids: string[]): Named => {
    let spine = namedSpine(vocab, eids)
    let statement = render(
      select({ ...spine, with: tagged(blank, tags), cols: columns }),
      undefined,
      undefined,
      vocab,
    )
    let bind = eids.length == 1 ? eids[0] : JSON.stringify(eids)
    return { statement, at: statement.params.indexOf(bind) }
  }
  let one = named([ANY]), many = named([ANY, ANY])
  if (
    [one, many].some(({ statement }) =>
      statement.sql.length > 90_000 || statement.params.length > 100
    )
  ) return bounded(cache, key, null, 128)
  let plan = { one, many, names, props, tagged: tags, apart }
  return bounded(cache, key, plan, 128)
}

let joinedGet = (
  driver: Driver,
  vocab: Vocab,
  eids: string[],
  opts: BindOpts,
  names: string[],
  wanted?: string[],
  unsettled?: Unsettled,
): Bundle[] | { spine: Row[] } | undefined => {
  let plan = joinedPlan(readingVocab(driver, vocab), names, opts)
  if (!plan) return
  let { statement, at } = eids.length == 1 ? plan.one : plan.many
  let params = [...statement.params]
  plan.tagged.forEach((c, i) => params[i] = opts.tags![c])
  params[at] = eids.length == 1 ? eids[0] : JSON.stringify(eids)
  let identify = spineIdentity(vocab)
  let covered = new Set(names)
  let rows: Row[] | undefined
  let entities: {
    row: Row
    entity: Bundle['entity']
    current?: readonly string[]
  }[]
  let apart: Map<string, Map<number, Row>>
  try {
    // A read of named components asks the tables it names: only a store
    // that shows archetypes needs the descriptors for it.
    rows = driver.query({ ...statement, params })
    foundSpines(driver, eids, rows)
    if (!wanted || vocab.comp('archetype')) rows = kinded(driver, rows)
    entities = rows.map((row) => {
      let entity = identify(row)
      let current = row['@tables'] == null || unsettled?.wrote(entity.eid)
        ? undefined
        : descriptor(driver, String(row['@tables'])).tables
      return { row, entity, current }
    })
    if (
      wanted == null &&
      entities.some(({ row, current }) =>
        row.dead == null &&
        (!current ||
          current.some((c) => readable(vocab).has(c) && !covered.has(c)))
      )
    ) return { spine: rows }
    // Asked only for the entities that may wear it.
    apart = new Map(plan.apart.map((name) => {
      let ids = entities.flatMap(({ row, current }) =>
        row.dead == null && (!current || current.includes(name))
          ? [Number(row.id)]
          : []
      )
      let held = ids.length ? apartGet(driver, vocab, name, opts, ids) : []
      return [
        name,
        new Map(held.map(({ '@id': id, ...value }) => [Number(id), value])),
      ]
    }))
  } catch (err) {
    // Packing a component as JSON can exceed SQLite's length limit where the
    // values it holds do not: escaping doubles every quote. Gather the same
    // components a column at a time instead.
    if (
      !rows && err instanceof Error &&
      /^string or blob too big(?:: SQLITE_TOOBIG)?$/i.test(err.message)
    ) return
    // A raw schema edit can remove a table from the previous shape. Read the
    // current descriptor before deciding which remaining tables to gather.
    if (err instanceof Error && /no such (table|column):/i.test(err.message)) {
      return
    }
    throw err
  }
  let found = new Map<string, Bundle>()
  for (let { row, entity, current } of entities) {
    let bundle: Bundle = row.dead == null ? { entity } : tombstoned(entity)
    found.set(entity.eid, bundle)
    if (row.dead != null) continue
    for (let [i, name] of names.entries()) {
      if (current && !current.includes(name)) continue
      let value = apart.get(name)?.get(Number(row.id))
      if (!value) {
        if (row[`@${i}`] == null) continue
        let values = JSON.parse(String(row[`@${i}`])) as unknown[]
        value = Object.fromEntries(
          plan.props[i].map((prop, j) => [prop, values[j + 1]]),
        )
      }
      bundle[name] = decoded(vocab, name, value) as Comp
    }
  }
  backedGet(
    driver,
    vocab,
    eids.filter((eid) => !found.has(eid)),
    opts,
    wanted,
  )
    .forEach((b) => found.set(b.entity.eid, b))
  return eids.flatMap((eid) => found.get(eid) ?? [])
}

/**
 * Identity, not search: these entities as they stand. A tombstoned one comes
 * back carrying `tombstone` (it is still an identity, just a deleted one); an
 * eid no entity has is simply absent. Each carries the components `comps`
 * names, and no other table is read; left out, it carries every one. This is
 * the read `apply()` uses for its precondition guard, where a query would be
 * the wrong question.
 *
 * Each entity is read from the tables its archetype names, and no table is
 * asked whether it holds one. `unsettled` speaks for the entities whose
 * pointer does not say what they hold ({@link Unsettled}); an entity it cannot
 * speak for either is a failure, and the read throws {@link Unpointed}.
 */
export type ReadCache = {
  fetch: (eids: string[], comps?: string[]) => Bundle[]
  /** the eids a scope admits, and where `graves` asks, the deleted it sees
   * (@yaks/sql `ghostly`), which only `run`'s statement judges */
  permit: (
    eids: string[],
    components: string[],
    run: () => Row[],
    graves?: boolean,
  ) => Row[]
}

/**
 * Who says what an entity holds where its stored pointer does not: the
 * store's open transaction, which wrote rows the pointer has not been moved
 * for yet (./archetype.ts `ledger`), or a connection reading another time than
 * the pointer speaks of (./mode.ts).
 */
export type Unsettled = {
  /** Whether `eid`'s pointer is behind what the entity holds. */
  wrote: (eid: string) => boolean
  /** The tables each of these entities holds among `names`, by its id, given
   * the ones its pointer names (null where it names none). One it cannot
   * speak for is left out. */
  held: (
    rows: { eid: string; id: number; pointed: readonly string[] | null }[],
    names: readonly string[],
  ) => Map<number, readonly string[]>
}

export { Unpointed } from './error.ts'

/** The eids, of `eids`, whose entities a scope's `screen` admits. Each
 * requested row is tested against the screen by its id, so the statement reads
 * the rows asked about and never lists everything the scope sees: `id in
 * (screen)` builds that list on every call, at the cost of a scan. */
export let ownerVisible = (id: Expr, screen: Raw | null): Expr =>
  screen
    ? exists(select({
      cols: [lit(1)],
      from: from(screen, '__allowed'),
      where: eq(col('id', '__allowed'), id),
    }))
    : lit(true)

export let admitted = (eids: string[], screen: Raw | null): Select =>
  select({
    cols: [col('eid', '__requested')],
    from: table('entity', '__requested'),
    where: and(
      oneOf(col('eid', '__requested'), eids),
      ownerVisible(col('id', '__requested'), screen),
    ),
  })

// `answered`: the eids are what a query under `opts.visibility` answered, in
// this same snapshot, so the scope has admitted each one already. Their
// aspects and the entities they reference are still put to it.
export let get = (
  driver: Driver,
  vocab: Vocab,
  eids: string[],
  opts: BindOpts = {},
  comps?: string[],
  unsettled?: Unsettled,
  cache?: ReadCache,
  answered = false,
): Bundle[] => {
  if (!eids.length) return []
  // The tables this read may touch: every component's, or the named ones',
  // less any the file does not hold yet, which no entity can wear: those a
  // reader was told of, else the ones no write has raised (./raise.ts). A
  // caller's own read overrides read those as worn by nobody too.
  let absent = opts.absent ?? unraised(driver, vocab)
  if (absent.length) {
    opts = {
      ...opts,
      derived: absentDerived(vocab, derivedOf(vocab, opts.derived), absent),
    }
  }
  if (opts.visibility) {
    let { visibility, ...plain } = opts
    // A backed entity has no entity row: it is seen when its backing, as the
    // scope sees it, holds its row, whatever components are asked about.
    let tags = Object.values(plain.tags ?? {})
    let tagged = (eid: string) => tags.some((tag) => idOf(tag, eid) != null)
    let seen = (ids: string[]) =>
      backedGet(
        driver,
        vocab,
        ids,
        { ...plain, backed: visibleBacked(vocab, opts) },
        [],
      ).map((b) => b.entity.eid)
    // A getter's eids are physical identities. Query addressing may interpret
    // a human id such as history-1 as number 1, which cannot decide ownership.
    // A deleted entity the scope sees (@yaks/sql `ghostly`) is admitted: it
    // is gotten as its tombstone, as without a scope, and a reference names
    // it, as a query's reference operand does (./mod.ts `resolved`).
    let permitted = (all: string[], components: string[] = []): Set<string> => {
      let backed = tags.length ? all.filter(tagged) : []
      let ids = backed.length ? all.filter((eid) => !tagged(eid)) : all
      let out = new Set(seen(backed))
      if (!ids.length) return out
      if (
        !visibility.entity &&
        !components.some((name) => visibility.components?.[name])
      ) {
        for (let eid of ids) out.add(eid)
        return out
      }
      let run = () =>
        driver.query(
          admitted(
            ids,
            sourceScreen(
              readingVocab(driver, vocab),
              { ...opts, graves: true },
              components,
            ),
          ),
        )
      for (
        let r of cache ? cache.permit(ids, components, run, true) : run()
      ) {
        out.add(String(r.eid))
      }
      return out
    }
    // The payload cache answers first, so only what is there is put to the
    // scope: an id no entity has (most an address asks about, @yaks/alias)
    // costs no screen.
    let held = cache?.fetch(eids, comps)
    let allowed = answered
      ? new Set(eids)
      : permitted(held ? held.map((b) => b.entity.eid) : eids)
    let ids = eids.filter((eid) => allowed.has(eid))
    let scoped = () => ({ ...plain, derived: visibleDerived(vocab, opts) })
    let found = held
      ? held.filter((b) => allowed.has(b.entity.eid))
      : get(driver, vocab, ids, scoped(), comps, unsettled)
    if (cache) {
      // The payload cache holds authoritative rows. Every derived component
      // is read again through scoped sources before the payload is exposed.
      let names = new Set(
        Object.entries(derivedOf(vocab, opts.derived)).filter(([, d]) =>
          !storedOnly(d, vocab)
        ).map(([p]) => p.split('.')[0]),
      )
      let dynamic = [...names].filter((name) => found.some((b) => b[name]))
      if (dynamic.length) {
        let current = new Map(
          get(driver, vocab, ids, scoped(), dynamic, unsettled).map((
            b,
          ) => [b.entity.eid, b]),
        )
        found = found.map((b) => {
          let out = { ...b }
          for (let name of dynamic) delete out[name]
          return { ...out, ...current.get(b.entity.eid) }
        })
      }
    }
    let described = found.some((b) => b.entity.archetype)
    // A component the file holds no table for is worn by nobody, so it hides
    // nothing and no statement names its table.
    let aspects = Object.keys(visibility.components ?? {})
      .filter((name) => !setOf(absent).has(name))
      .filter((name) => described || found.some((b) => b[name]))
      .map((name) => [name, permitted(eids, [name])] as const)
    let hidden = new Set<string>()
    if (described) {
      for (let [name, owners] of aspects) {
        let wearing = comps && !comps.includes(name)
          ? driver.query(select({
            cols: [col('eid', '__requested')],
            from: table('entity', '__requested'),
            joins: [
              join(
                table(name, '__aspect'),
                eq(col('entity', '__aspect'), col('id', '__requested')),
              ),
            ],
            where: oneOf(col('eid', '__requested'), eids),
          }))
            .map((r) => String(r.eid))
          : found.filter((b) => !!b[name]).map((b) => b.entity.eid)
        for (let eid of wearing) {
          if (!owners.has(eid)) hidden.add(eid)
        }
      }
    }
    let targets = new Set<string>()
    for (let b of found) {
      for (let [name, value] of Object.entries(b)) {
        if (name == 'entity' || !value || typeof value != 'object') continue
        for (let prop of vocab.props(name)) {
          let v = (value as Comp)[prop]
          if (
            vocab.prop(name, prop)?.category == 'ref' && typeof v == 'string'
          ) targets.add(v)
        }
      }
    }
    let references = visibility.entity && targets.size
      ? permitted([...targets])
      : targets
    return found.map((b) => {
      let out: Bundle = { ...b, entity: { ...b.entity } }
      if (hidden.has(b.entity.eid)) delete out.entity.archetype
      for (let [name, owners] of aspects) {
        if (!owners.has(b.entity.eid)) delete out[name]
      }
      for (let [name, value] of Object.entries(out)) {
        if (name == 'entity' || !value || typeof value != 'object') continue
        let component = value as Comp
        for (let prop of vocab.props(name)) {
          if (
            vocab.prop(name, prop)?.category == 'ref' &&
            typeof component[prop] == 'string' &&
            !references.has(component[prop] as string)
          ) {
            component = { ...component, [prop]: null }
          }
        }
        out[name] = component
      }
      return out
    })
  }
  let pending = eids.filter((eid) => unsettled?.wrote(eid))
  let names =
    (comps
      ? [...new Set(comps)].filter((c) => readable(vocab).has(c))
      : tables(vocab)).filter((c) => !setOf(absent).has(c))
  let remembered = at(
    at(shapes, driver, () => new WeakMap()),
    logicalVocab(vocab),
    () => new Map(),
  )
  let initial: Row[] | undefined
  // Small, repeated identity reads benefit from one statement. Large gathers
  // still read each worn table once for all its owners, rather than joining
  // the union of every different entity's facets.
  if (
    eids.length && eids.length <= 32 && !comps && !pending.length &&
    eids.every((eid) => remembered.has(eid))
  ) {
    let descriptors = eids.filter((eid) => {
      let names = remembered.get(eid)!
      return names.length == 1 && names[0] == 'archetype'
    })
    if (descriptors.length && descriptors.length < eids.length) {
      let owners = eids.filter((eid) => !descriptors.includes(eid))
      let a = joinedGet(
        driver,
        vocab,
        descriptors,
        opts,
        ['archetype'],
        undefined,
        unsettled,
      )
      let names = [
        ...new Set(owners.flatMap((eid) => [...remembered.get(eid)!])),
      ].sort()
      let b = joinedGet(
        driver,
        vocab,
        owners,
        opts,
        names,
        undefined,
        unsettled,
      )
      if (Array.isArray(a) && Array.isArray(b)) {
        let at = new Map([...a, ...b].map((row) => [row.entity.eid, row]))
        return eids.flatMap((eid) => at.get(eid) ?? [])
      }
    }
  }
  if (eids.length && eids.length <= 32) {
    let guess = comps
      ? names
      : eids.every((eid) => remembered.has(eid))
      ? [...new Set(eids.flatMap((eid) => [...remembered.get(eid)!]))].sort()
      : undefined
    if (guess) {
      let rows = joinedGet(driver, vocab, eids, opts, guess, comps, unsettled)
      if (Array.isArray(rows)) return rows
      initial = rows?.spine
    }
  }
  let asked = new Set(names)
  let found = new Map<string, Bundle>()
  let identify = spineIdentity(vocab)
  let typed = !!vocab.comp('archetype')
  // Bound parameter count and SQL-cache size; gather a component per set,
  // never every component per entity (a 1,000-entry transcript is otherwise
  // tens of thousands of queries). A set of owners is a collection (@yaks/sql
  // `each`), written the way the host reads one cheapest.
  // Materialize the selected ids once: re-running a window subquery
  // for each component could select different owners under a concurrent writer.
  // Keep caller order and duplicate semantics.
  // Entities nothing says the tables of, across every part of the read.
  let lost: string[] = []
  for (let i = 0; i < eids.length; i += 4096) {
    let ids = eids.slice(i, i + 4096)
    let byId = new Map<number, Bundle>()
    let groups = new Map<string, { tables: readonly string[]; ids: number[] }>()
    let grouped = (key: string, tables: readonly string[], id: number) => {
      let group = groups.get(key)
      if (!group) groups.set(key, group = { tables, ids: [] })
      group.ids.push(id)
    }
    // The entities whose pointer does not say what they hold.
    let open: { eid: string; id: number; pointed: readonly string[] | null }[] =
      []
    let spines = initial ?? driver.query(namedSpine(vocab, ids))
    if (!initial) foundSpines(driver, ids, spines)
    // A projection onto one private facet already knows its table. Wider
    // projections use the stored shapes even when readers cannot see them.
    if (!initial && (typed || !comps || names.length > 1)) {
      kinded(driver, spines)
    }
    for (let row of spines) {
      let entity = identify(row)
      let { eid } = entity
      let bundle = row.dead == null ? { entity } : tombstoned(entity)
      found.set(eid, bundle)
      byId.set(Number(row.id), bundle)
      if (row.dead != null) {
        bounded(remembered, eid, [], 2048)
        continue
      }
      // What an entity holds is what its archetype names. No table is asked.
      let pointed = row['@tables'] == null
        ? null
        : descriptor(driver, String(row['@tables'])).tables
      if (!pointed || unsettled?.wrote(eid)) {
        open.push({ eid, id: Number(row.id), pointed })
        continue
      }
      bounded(
        remembered,
        eid,
        pointed.filter((c) => names.includes(c)),
        2048,
      )
      // Grouped by the set's names, as an entity nothing points for is: a
      // set described in two forms (identities, and labels from before) is
      // read once.
      grouped(JSON.stringify(pointed), pointed, Number(row.id))
    }
    if (open.length) {
      // The one that knows better says (`unsettled`). A read of named
      // components asks the tables it names, which is its own question; a
      // whole read of an entity nothing speaks for has no table to ask.
      let held = unsettled?.held(open, names)
      for (let { eid, id } of open) {
        let tables = held?.get(id) ?? (comps ? names : undefined)
        if (tables) grouped(JSON.stringify(tables), tables, id)
        else lost.push(eid)
      }
      if (lost.length) continue
    }
    let compOwners = new Map<string, number[]>()
    // Group once per table set, then read each present table once across all
    // its owner groups.
    for (let { tables, ids } of groups.values()) {
      for (let comp of tables) {
        if (!asked.has(comp)) continue
        let held = compOwners.get(comp)
        if (held) held.push(...ids)
        else compOwners.set(comp, [...ids])
      }
    }
    // The spine pass already resolved every owner's storage id. Do not join
    // it again for each component just to recover the eid we already hold;
    // the references every component's rows hold are named once, together.
    let read: [Bundle, string, Row, string[] | undefined][] = []
    let gathered = (comp: string, ids: number[]) => {
      if (isApart(vocab, comp, opts.derived)) {
        return { rows: apartGet(driver, vocab, comp, opts, ids) }
      }
      let p = project(
        vocab,
        comp,
        opts.derived,
        opts.backed,
        opts.tags,
        true,
      )
      let owners = owning(ids, table(comp), col('entity', comp))
      let rows = driver.query(select({
        with: tagging(p, opts.tags),
        cols: [as(col('entity', comp), '@id'), ...p.sel],
        ...owners,
        joins: [...owners.joins, ...p.joins],
      }))
      return { rows, refs: p.refs }
    }
    for (let [comp, ids] of compOwners) {
      let { rows, refs } = gathered(comp, ids)
      for (let row of rows) {
        let { '@id': owner, ...value } = row
        let b = byId.get(Number(owner))!
        if ('tombstone' in b) continue
        read.push([b, comp, value, refs])
      }
    }
    let refNames = naming(
      driver,
      read.flatMap(([, , value, refs]) => refs?.map((p) => value[p]) ?? []),
    )
    for (let [b, comp, value, refs] of read) {
      b[comp] = decoded(vocab, comp, named(value, refs, refNames)) as Comp
    }
  }
  if (lost.length) throw new Unpointed(lost)
  backedGet(driver, vocab, eids.filter((e) => !found.has(e)), opts, comps)
    .forEach((b) => found.set(b.entity.eid, b))
  for (let eid of eids) {
    if (!found.has(eid)) bounded(remembered, eid, [], 2048)
  }
  return eids.flatMap((eid) => found.has(eid) ? [found.get(eid)!] : [])
}

// The entities a computed component's rows hold, among eids the entity table
// does not: each backing's own, read back out of the eid and gathered from its
// rows (@yaks/sql `Backing`). An eid no backing's tag names is left out, as an
// unknown one is; one whose row is gone is absent too.
let backedGet = (
  driver: Driver,
  vocab: Vocab,
  eids: string[],
  opts: BindOpts,
  comps?: string[],
): Bundle[] =>
  Object.entries(opts.backed ?? {}).flatMap(([comp, b]) => {
    let tag = opts.tags?.[comp]
    let ids = tag
      ? eids.map((e) => idOf(tag, e)).filter((id) => id != null)
      : []
    if (!tag || !ids.length) return []
    let asked = !comps || comps.includes(comp)
    let p: Projection = asked
      ? project(vocab, comp, opts.derived, opts.backed, opts.tags)
      : { sel: [], joins: [] }
    let rows = driver.query(select({
      with: tagging(p, opts.tags),
      cols: [as(col('entity', comp), '@id'), ...p.sel],
      from: from(b.rows, comp),
      joins: p.joins,
      where: oneOf(col('entity', comp), ids),
    }))
    let filled = asked && rows.length && opts.versions
      ? b.fill?.(
        rows.map((r) => Number(r['@id'])),
        (s) => driver.query(s),
        opts.versions,
      )
      : undefined
    return rows.map(({ '@id': id, ...value }): Bundle => ({
      entity: { eid: eidOf(tag, Number(id)) },
      ...asked
        ? {
          [comp]: {
            ...decoded(vocab, comp, value),
            ...filled?.get(Number(id)),
          } as Comp,
        }
        : {},
    }))
  })

/** The tag a computed component's eids end with in a store: the store's epoch
 * and the component, hashed (@yaks/sql `eidOf`) — so a record's eid names it
 * in this store and no other. */
export let tagOf = (epoch: string, comp: string): string =>
  sha256(`${epoch}|${comp}`).slice(0, 32)

// The matched entities, with only `comps` when named. A membership query
// returns entities; an aggregate query wants `rows()` instead.
// An explicit property query opts into a derived value omitted by a whole
// gather. Registries keep their identity so the projection caches still hit.
let explicit = new WeakMap<Derived, Map<string, Derived>>()
let requestedDerived = (
  query: And,
  vocab: Vocab,
  derived: Derived,
): Derived => {
  let all = derivedOf(vocab, derived)
  let wanted = new Set(paths(query).filter((p) => all[p]?.whole === false))
  if (!wanted.size) return derived
  let key = [...wanted].sort().join(',')
  let cache = at(explicit, derived, () => new Map())
  return at(cache, key, () => ({
    ...derived,
    ...Object.fromEntries(
      [...wanted].map((p) => [p, { ...all[p], whole: true }]),
    ),
  }))
}

export let read = (
  driver: Driver,
  vocab: Vocab,
  query: Query,
  opts: BindOpts = {},
  comps?: string[],
  ask: (query: And) => Row[] = (q) => rows(driver, vocab, q, opts),
  fetch?: (eids: string[], comps?: string[], answered?: boolean) => Bundle[],
  unsettled?: Unsettled,
): Bundle[] => {
  let parsed = ast(query)
  let eids = ask(parsed).filter((r) => r.eid != null).map((r) => String(r.eid))
  if (!eids.length) return []
  let derived = opts.derived ?? NONE
  // What the filter pinned it computed once already: the rows are filled in
  // with that value (@yaks/sql `pinned`).
  let asked = pinned(parsed, vocab, requestedDerived(parsed, vocab, derived))
  // A query asking for no derived value a whole read leaves out, and pinning
  // none, reads its entities as the store's own get does, through `fetch`
  // where one is given. Either way, the entities are the query's own answer,
  // which its scope admitted.
  return fetch && asked == derived ? fetch(eids, comps, true) : get(
    driver,
    vocab,
    eids,
    { ...opts, derived: asked },
    comps,
    unsettled,
    undefined,
    true,
  )
}
