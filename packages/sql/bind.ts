import { empty } from './empty.ts'
import { falsy } from './vacant.ts'
import { presence as simplePresence } from './presence.ts'
// The binding pass: an @yaks/query AST plus an @yaks/vocab schema, lowered to
// the relational representation. This is where an unrouted query becomes a
// statement over actual tables — every path routed through the vocabulary
// (`route`/`aim`), every value coerced according to its property's category,
// every directive turned into a projected column, a limit, or an ORDER BY.
//
// The binder is backend-independent: it asks the injected `Dialect` for every
// table name, join key and column expression, and combines them into a
// condition tree. Swap the dialect and the same AST binds against a different
// database.
//
// A clause this compiler cannot handle alone may still be compiled by another
// package: an `Extension` (./extend.ts) claims a clause kind and lowers it to a
// condition over the same representation. Extensions are consulted before the
// built-in compilation, and a directive an extension claims is no longer
// refused.
//
// Scope. The common query path is here and exact: predicates (every operator),
// any-of lists, ranges, time phrases, boolean composition, paths that
// dereference a reference property, reverse hops (`.reviews`, `.reviews>=5`,
// `.reviews.stars=5`), full-text terms, the `.kind` scope, presence and
// absence, ordering, `.limit`/`.after` windows (which page within a requested
// `.order`, by a keyset condition on the anchor entity's own place in it), the
// `.count`/`.distinct`/`.tally` aggregates, `.fields` projections, and the
// `.refs=` backlink union. A directive's path may cross references as a
// predicate's does (`.order=review.book.book.price`). A property the schema
// marks computed (`computed: true`) is read through the derived hook, or, if
// no expression was registered for it, declines — the binder never invents a
// value it cannot read.
//
// The walk (`.fork.from->S-7`) compiles here when its path is a reference
// property, or a chain of them (`.fork.from.entry.session->S-1`, one step across the
// composed relation) — one recursive CTE over that step (./walk.ts). A path
// naming a relation belongs to @yaks/edge: extensions are consulted first, and
// that package owns the edge table and the types an edge can have, neither of
// which is in this vocabulary.
//
// What is NOT here fails loudly, by throwing `Unsupported` rather than
// returning a silently wrong answer: a walk over neither a relation nor
// reference properties, and the `.near` nearest-neighbour search, which needs vectors this package does
// not hold — @yaks/embedding registers as an extension and compiles it,
// ordering included.

import type {
  After,
  And,
  Clause,
  Count,
  Distinct,
  Fields,
  Join as Joining,
  Joined,
  Limit,
  Or,
  Order,
  Pred,
  Range,
  Refs,
  Tally,
  Text,
  Value,
  Walk,
} from '@yaks/query/core'
import {
  absent,
  asHeld,
  BACKLINKS,
  bare,
  compares,
  directive,
  idFragments,
  instruction,
  listed,
  parse,
  present,
} from '@yaks/query/core'
import type { Assoc, Hop, Presence, Vocab } from '@yaks/vocab/runtime'
import {
  jsonValued,
  Unknown,
  unknownWord,
  valueless,
  wholeProps,
} from '@yaks/vocab/runtime'
import {
  among,
  and,
  as,
  type Bind,
  col,
  cond,
  count,
  type Cte,
  each,
  eq,
  exists,
  type Expr as Cond,
  FALSE,
  fn,
  type Frag,
  from,
  gt,
  isRaw,
  type Join,
  lit,
  lt,
  not,
  notNull,
  op,
  or,
  type Param,
  type Query,
  type Raw,
  raw,
  type Select,
  select,
  type Source,
  sources,
  star,
  type Stmt,
  sub,
  table,
  TRUE,
  truth,
  val,
  when,
} from './ast.ts'
import {
  inline as inlineIn,
  LENGTH,
  q,
  relationOf,
  render as renderIn,
  renderStable as stableIn,
  tableOf,
} from './render.ts'
import { ARMS, cut, unionAllWithin } from './compound.ts'
import { packed } from './wide.ts'

// Text written with the names `v` stores its words under (./render.ts).
let render = (n: Stmt | Cond, v: Vocab): Raw => renderIn(n, undefined, v)
let renderStable = (n: Stmt | Cond, v: Vocab): Raw => stableIn(n, undefined, v)
let inline = (e: Cond, v: Vocab): string => inlineIn(e, v)
import { alternatives } from './alternatives.ts'
import {
  type Dialect,
  field,
  indexName,
  readsStored,
  refEqAt,
  sqlite,
  stableSqlite,
  storedIn,
  type Tag,
  tagOf,
  tallied,
} from './sqlite.ts'
import {
  type Backing,
  type Backings,
  type Derived,
  derivedOf,
  type DerivedProp,
  eidAt,
  idOf,
  ladders,
  storedOnly,
  tagged,
  tagIn,
  type Tags,
} from './derived.ts'
import type { ArchivedText, Versions } from './statements.ts'
import {
  claimed,
  type Extension,
  type Found,
  type Lead,
  type Screen,
  type Selection,
  type Site,
} from './extend.ts'
import { type Identity, identity, literals } from './ident.ts'
import type { Parsed } from '@yaks/id'
import { groupBy } from '@yaks/fp'
import { walk as walked } from './walk.ts'
import { deadEnd, Unsupported, whole } from './unsupported.ts'
import { backedDialect, backingOf, computed, hasComputed } from './spine.ts'
import {
  absentDialect,
  declared,
  derivedAsking,
  type Schema,
  schemaOf,
} from './absent.ts'
import { type ArchetypeSet, entryIs } from './archetype.ts'

export type BindOpts = {
  /** Declared indices absent from this physical schema snapshot. */
  missingIndexes?: readonly string[]
  /** The components this read sees as a compound, which SQLite copies whole
   * wherever a join reads it: on a branch, each one keeping no versions
   * (@yaks/sqlite's history). A test of one row reads them by its key. */
  compounds?: readonly string[]
  /** Canonical root candidates; references and operands remain unrestricted. */
  eids?: readonly string[]
  /** How many rows a count reads before it stops and calls both sides many
   * (TALLIED), and how far a range's components are counted past that
   * (COMPARED). */
  caps?: { tallied: number; compared: number }
  /** Permission gates compare canonical eids without human-id addressing. */
  exactIds?: boolean
  /** Reference operands resolved and admitted against this read's snapshot. */
  references?: Record<string, number | null>
  /** Owner selections for the visible entity and component relations. */
  visibility?: {
    entity?: string | And
    components?: Record<string, string | And>
  }
  derived?: Derived
  /** Component tables the file does not hold yet, for a reader no writer has
   * caught up: each reads as an empty relation (./absent.ts). */
  absent?: readonly string[]
  /** What the lowering asks of the file, in place of `absent` and
   * `missingIndexes`: a caller that keeps statements by shape asks them as
   * they are asked of it (./kept.ts). */
  schema?: Schema
  /** Tables the file keeps that are no words of this vocabulary (a store's
   * archetype descriptors, where the vocabulary declares none): an entity
   * holding a row in one is the store's bookkeeping, and no query sees it. */
  bookkeeping?: readonly string[]
  /** the rows each computed component is read from (./derived.ts) */
  backed?: Backings
  /** what each backed component's eids end with in this store, which a
   * statement binds rather than spells (./derived.ts `tagIn`) */
  tags?: Tags
  /** the versions the store keeps, which a backing's rows are filled from */
  versions?: Versions
  /** the text an archive outside the database holds under an address
   * (./statements.ts `ArchivedText`), which no statement reads */
  kept?: ArchivedText
  extend?: Extension[]
  now?: number
  /** Unordered windows use physical owner order, not entity numbers. */
  storageOrder?: boolean
  /** Accept any matching rows when no order or cursor is requested. */
  unordered?: boolean
  /** Match the deleted too: a tombstoned entity holds no component, and is
   * matched as an entity holding nothing would be; under a visibility, those
   * it would have seen as they last were (`ghostly`). */
  graves?: boolean
  /** Matching against a current snapshot of this database file's archetypes,
   * done while the statement is being compiled. */
  archetypes?: ArchetypeSet
  /** Exact transaction-consistent stored populations, supplied by the adapter. */
  population?: string
  /** What the store counts of itself, for choosing between plans. */
  census?: Census
  /** Bind every list as one JSON array, for a host that keeps statements by
   * their text (@yaks/sql `Driver.stable`): the statement's text is then the
   * same whatever the list holds. */
  stable?: boolean
  /** How long a statement the engine reads (@yaks/sql `Driver.length`), the
   * strictest engine's (`LENGTH`) when left out. */
  length?: number
}

/** The tables a store keeps its counts in: `population(archetype, n)` and
 * `membership(component, archetype)`. */
export type Counts = { population: string; membership: string }

/** How many entities hold `comp`, from the stored archetype populations. */
let keptCount = (ctx: Ctx, comp: string): Select | undefined => {
  let kept = ctx.counts?.()
  if (!kept) return
  return select({
    cols: [fn('coalesce', fn('sum', col('n', 'p')), lit(0))],
    from: table(kept.membership, 'm'),
    joins: [{ how: 'cross', src: table(kept.population, 'p') }],
    where: and(
      entryIs(col('component', 'm'), ctx.v, comp),
      eq(col('archetype', 'p'), col('archetype', 'm')),
    ),
  })
}

let headcount = (ctx: Ctx, comp: string, stored: string): Select =>
  keptCount(ctx, comp) ?? select({ cols: [count()], from: raw(stored) })

// Look only far enough into the indexed range to know which source is smaller.
let widerThan = (
  ctx: Ctx,
  indexed: string,
  range: Cond,
  comp: string,
  stored: string,
): Cond =>
  exists(select({
    cols: [lit(1)],
    from: raw(indexed),
    where: range,
    limit: lit(1),
    offset: sub(headcount(ctx, comp, stored)),
  }))

/** What a store counts of itself, read only when a plan asks: how many
 * entities hold a component (`undefined` when the store keeps no count), the
 * entity table's largest id, and, for a store that keeps no count, whether a
 * component's table holds more than so many rows, which reads at most one
 * more than that; and whether any live entity holding a component has a number
 * (`undefined` when the store cannot tell). */
export type Census = {
  held: (comp: string) => number | undefined
  largest: () => number
  exceeds?: (comp: string, n: number) => boolean
  numbered?: Numbered
  /** Where the store keeps each archetype's count and which components each
   * archetype holds, for a statement to read how many entities hold a
   * component from a few counts rather than counting its table; `undefined`
   * when it keeps none. */
  counts?: () => Counts | undefined
}

/** `census` as a read over a file lacking the tables `absent` names sees
 * it: each holds no rows, so a plan never looks into a table that is not
 * there (./absent.ts).
 *
 * ```ts
 * import { filed } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 * let census = { held: () => undefined, largest: () => 9, exceeds: () => true }
 * let absent = (comp: string) => comp == 'ask'
 * equal(filed(census, absent)!.exceeds!('ask', 64), false)
 * equal(filed(census, absent)!.exceeds!('entry', 64), true)
 * equal(filed(census, absent)!.held('ask'), 0)
 * ```
 */
export let filed = (
  census: Census | undefined,
  absent: Schema['absent'],
): Census | undefined =>
  census && {
    ...census,
    held: (comp) => absent(comp) ? 0 : census.held(comp),
    exceeds: (comp, n) => !absent(comp) && !!census.exceeds?.(comp, n),
  }

/** Whether any entity holding `comp` has a number, as the store tells it:
 * `false` only where none does. */
export type Numbered = (comp: string) => boolean | undefined

/** Whether a page of `comp`'s owners in EID order, or in an indexed order
 * with no test beside it, is shorter walking the order's index than driving
 * through the owners, as `census` sizes the two roads. The walk reads about
 * page × entities / owners rows to fill its page, and the whole index for one
 * that never fills; the drive reads each owner and its entity, and sorts
 * them. The walk is shorter where the owners outnumber √(page × entities /
 * 2). A store that keeps no count answers that with its bounded look, which
 * reads at most so many owners: driven without one, the platform tracker's
 * newest request read and sorted all 750,705 of them. With neither, or for
 * no page, the drive: its owners bound it.
 *
 * ```ts
 * import { walks } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 * let census = (held?: number, stored = 0) => ({
 *   held: () => held,
 *   largest: () => 3.2e6,
 *   exceeds: (_: string, n: number) => stored > n,
 * })
 * equal(walks(census(19_000), 'session', 1), true)
 * equal(walks(census(2_000), 'bug', 100), false)
 * equal(walks(census(undefined, 750_705), 'request', 1), true)
 * equal(walks(census(undefined, 2_000), 'bug', 100), false)
 * equal(walks(census(undefined, 750_705), 'request'), false)
 * equal(walks({ held: () => undefined, largest: () => 3.2e6 }, 'session', 1), false)
 * ```
 */
export type Walks = (comp: string, page?: number) => boolean
export let walks = (
  census: Census | undefined,
  comp: string,
  page?: number,
): boolean => {
  let held = census?.held(comp)
  if (held != null) {
    return !!held && census!.largest() * (page ?? held) < 2 * held * held
  }
  if (page == null) return false
  let fewest = Math.floor(Math.sqrt(census!.largest() * page / 2))
  return census!.exceeds?.(comp, fewest) ?? false
}

/** Whether a page of `comp`'s owners in an indexed order, beside a test no
 * index answers, is read from the owners rather than by walking the order's
 * index, as `census` sizes the two roads. The owners' road reads at most
 * every owner. The walk reads page × entities / owners rows when every owner
 * passes the test, and the whole index when fewer than a page do, which no
 * count foretells. The owners are read where the most that road can lose to
 * the walk, owners² / (page × entities), is less than the most the walk can
 * lose to it, entities / owners: the box's 21,606 sessions, under a test that
 * leaves 35 of them, walked 3.5 million moments for 5.7 s. A component no
 * entity holds is read from its owners, who are none: the walk read the box's
 * 3.8 million moments for `.bug.status=open`, with no bug stored, for 3.6 s.
 * A store that keeps no count answers with its bounded look (`LOOK`): a
 * Durable Object's Operator walked 148,209 moments for its pending asks, with
 * none pending. Past the look, or with neither, the walk.
 *
 * ```ts
 * import { sorts } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 * let census = (held?: number, stored = 0) => ({
 *   held: () => held,
 *   largest: () => 1.4e7,
 *   exceeds: (_: string, n: number) => stored > n,
 * })
 * equal(sorts(census(21_606), 'session', 51), true)
 * equal(sorts(census(0), 'bug', 10), true)
 * equal(sorts(census(450_000), 'entry', 51), false)
 * equal(sorts(census(undefined, 3), 'provisional', 16), true)
 * equal(sorts(census(undefined, 21_606), 'session', 51), false)
 * equal(sorts({ held: () => undefined, largest: () => 1.4e7 }, 'session', 51), false)
 * ```
 */
export type Sorts = (comp: string, page: number) => boolean
export let sorts = (
  census: Census | undefined,
  comp: string,
  page: number,
): boolean => {
  let held = census?.held(comp)
  if (held != null) return held ** 3 < page * census!.largest() ** 2
  let most = Math.min(LOOK, Math.cbrt(page * census!.largest() ** 2))
  return census?.exceeds?.(comp, Math.floor(most)) === false
}

/** The most rows a bounded look reads where a store keeps no count: enough to
 * tell a component of a few owners from a crowded one, and never a scan. */
let LOOK = 4096

/** Whether more than `n` rows of `comp` are stored, as `census` tells it:
 * its count where it keeps one, else its bounded look; `undefined` when it
 * can tell neither.
 *
 * ```ts
 * import { crowded } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 * let census = (held?: number) => ({ held: () => held, largest: () => 3.2e6 })
 * equal(crowded(census(65), 'content', 64), true)
 * equal(crowded(census(3), 'content', 64), false)
 * equal(crowded(census(), 'content', 64), undefined)
 * equal(crowded({ ...census(), exceeds: () => true }, 'content', 64), true)
 * ```
 */
export type Crowded = (comp: string, n: number) => boolean | undefined
export let crowded = (
  census: Census | undefined,
  comp: string,
  n: number,
): boolean | undefined => {
  let held = census?.held(comp)
  return held != null ? held > n : census?.exceeds?.(comp, n)
}

/** Which of `comps` the fewest entities hold, as `census` counts them: the
 * component a conjunction of presences is driven from, so `.call&.tool_async`
 * reads the few background calls rather than every call. Where the store
 * keeps no count of one, bounded looks of 64 rows, then of 512, find one
 * held by fewer than another: `.ask&.provisional` reads the few asks still
 * pending rather than every ask. A look reads as many rows as it bounds, so
 * none tells apart components of thousands: a look of 4,096 cost 5,400 VM
 * steps for each of a transcript's components, more than driving from the
 * wrong one did. `undefined` when the looks cannot tell them apart.
 *
 * ```ts
 * import { rarest } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 * let n = { call: 498_620, tool_async: 45_890 } as Record<string, number>
 * let census = { held: (c: string) => n[c], largest: () => 6.9e6 }
 * equal(rarest(census, ['call', 'tool_async']), 'tool_async')
 * equal(rarest(census, ['call', 'entry']), undefined)
 * let stored = { ask: 30_000, provisional: 3, entry: 90_000 } as Record<string, number>
 * let looked = {
 *   held: () => undefined,
 *   largest: () => 1.5e5,
 *   exceeds: (c: string, n: number) => stored[c] > n,
 * }
 * equal(rarest(looked, ['ask', 'provisional']), 'provisional')
 * equal(rarest(looked, ['ask', 'entry']), undefined)
 * ```
 */
export type Rarest = (comps: string[]) => string | undefined
export let rarest = (
  census: Census | undefined,
  comps: string[],
): string | undefined => {
  let held = comps.map((c) => census?.held(c))
  if (held.every((n) => n != null)) {
    return comps[held.indexOf(Math.min(...held as number[]))]
  }
  for (let n of [64, 512]) {
    let under = comps.filter((c) => crowded(census, c, n) === false)
    if (under.length) return under.length < comps.length ? under[0] : undefined
  }
}

// The mutable state one call to `bind` threads through: the schema, the
// dialect, the derived-property registry, the registered extensions, the moment
// time phrases resolve against, and the growing set of component tables to left
// join. Everything else is a pure function of a clause.
type Ctx = {
  v: Vocab
  d: Dialect
  /** where the columns a caller asked to read beside the filter are handed
   * back, by path (`boundReads`) */
  fields?: Map<string, Field>
  derived: Derived
  /** the components the file holds no table for, as an extension is told
   * them (`Site.absent`) */
  absent?: readonly string[]
  /** what the lowering asks of the file (./absent.ts) */
  schema: Schema
  compounds?: readonly string[]
  backed: Backings
  tags: Tags
  /** the backed components whose tags the statement reads, which it binds
   * first in its `with` (./derived.ts `tagged`) */
  tagged: Set<string>
  ext: Extension[]
  now: number
  storageOrder?: boolean
  /** Accept any matching rows when no order or cursor is requested. */
  unordered?: boolean
  points?: Set<string>
  tables: Set<string>
  /** the components a projection reads through a reference, each joined
   * once beside the row's own tables (`reachedJoin`), by the id it lands on */
  reached?: Map<string, Link & { root: string }>
  /** the first disjunction's entity ids, and the condition that tests them;
   * `arms` reads the same owners one archetype each, in its index's order;
   * `keyed` ones are sought by key, a few a substring index found */
  candidates?: Frag & {
    test: Cond
    whole?: boolean
    arms?: Frag[]
    /** how `arms` combine: an OR's may name one owner twice */
    merge?: 'union'
    keyed?: boolean
    /** for a finished page, a few owners holding all of it (`fewOwners`) */
    within?: Frag
  }
  /** how long a statement the engine reads (`BindOpts.length`) */
  length: number
  shapeCandidates?: boolean
  numberedShapePage?: boolean
  /** A page in storage order (`storageOrder`): an OR's arms each read in
   * their owners' order, past the cursor (`after`), and merge (`union`). */
  ownerPage?: { after?: Frag }
  /** A page past a cursor over rows with no number, bounded on the owner's id
   * (`pastById`): a statement driven from a root bounds the root's key, which
   * its index holds in the page's order. */
  idPage?: boolean
  /** A mandatory equality's index reads in the statement's order, and the
   * statement keeps a page: that seek stops at the page (`seeksPage`). */
  paged?: boolean
  /** A mandatory finite root identity, known before presence is planned. */
  bounded?: boolean
  /** Which half of a default window this statement reads (`halved`): the
   * numbered walk the number's index in its order and probe each entity's
   * tests, the rest are driven from the component they test, newest first. */
  half?: 'numbered' | 'unnumbered'
  /** Which half of a page in an indexed property's order this statement
   * reads (`inOrder`): the rows holding a value, walked from `index` in that
   * order, or (`null`) the rest. */
  walk?: { comp: string; index: string } | null
  /** A mandatory stored value filter narrows the root rows (`narrowed`). */
  narrowed?: boolean
  /** The rows are what points at named entities (`backlinked`). */
  backlinked?: boolean
  /** the components every row the query admits holds (`wornBy`) */
  worn?: readonly string[]
  /** the absences the whole query asks of an entity a reference reaches,
   * `!deploy.app.trashed`, each as its hops: a seek through that reference
   * leaves those entities out where it finds them (`reaching`) */
  lacks?: Hop[][]
  /** A mandatory derived equality whose owners are few (`DerivedProp.few`):
   * its selection drives, and every other clause tests the owners it names. */
  few?: Pred
  screens?: Map<Extension, Screen>
  shared: Map<Query, { cte: Cte; source: Source }>
  identities: WeakMap<Pred, Cond>
  /** each substring test whose owners are too many to drive the read, as
   * written, with those owners, the text test alone, and the test beside it
   * that the text's component is there (`narrowing`) */
  narrows: WeakMap<Cond, { owners: Query; test: Cond; worn?: Cond }>
  present?: string
  owner?: string
  /** An owner probe needs a predicate, not global candidate selections. */
  correlated?: boolean
  /** A correlated statement one read asks of many rows, as a ranking's probe
   * is of every row holding its words: a list read once for all of them
   * spares each a look at its text. */
  sifting?: boolean
  /** A bounded alternative's seek finds its rows: a disjunction left in it
   * tests each of them (`limited`). */
  row?: boolean
  exactIds?: boolean
  eids?: BindOpts['eids']
  /** the identity test `eids` puts in the statement's WHERE, which a
   * statement they drive leaves out (`holding`): beside them and an ORDER
   * BY, it cost SQLite the square of their number
   * (../sqlite/candidates_cost_test.ts) */
  rooted?: Pred
  references?: BindOpts['references']
  visibility?: BindOpts['visibility']
  archetypes?: ArchetypeSet
  /** whether the statement keeps the deleted too (`BindOpts.graves`) */
  graves?: boolean
  /** where the store keeps its counts (`Census.counts`) */
  counts?: () => Counts | undefined
  /** whether a page of a component's owners walks the EID index (`walks`) */
  walks?: Walks
  /** whether a tested page in an indexed order sorts a component's owners
   * (`sorts`) */
  sorts?: Sorts
  /** whether more than so many rows of a component are stored (`crowded`) */
  crowded?: Crowded
  tallied: number
  compared: number
  /** whether any entity holding a component has a number (`Census`) */
  numbered?: Numbered
  /** which of several components the fewest entities hold (`rarest`) */
  rarest?: Rarest
  /** the computed component whose rows this query reads as its spine, when it
   * reads a backing's rather than the entity table */
  spine?: string
}

// The shape the archetypes of `owner` are chosen by. A grave wears the
// tombstone set alone, so a shape of absences alone names it, and a read of
// the statement's own rows by that shape walks every grave before its live
// test drops them: a page of 50 read 127,567 rows of a store holding 50,512
// graves. Those rows are never graves unless the read asks for them; a
// referent is tested as it is.
let living = (ctx: Ctx, p: Presence, owner = ctx.owner): Presence =>
  owner == null && !ctx.graves && !p.all?.length
    ? { ...p, none: [...p.none ?? [], 'tombstone'] }
    : p

// The longest archetype list a bounded selection binds. Past it, each of its
// few rows tests the components by key, a seek apiece.
let KEYED = 16

// The positive, local archetype sets a condition fully represents. Keep the
// ids before the dialect lowers them to a bound array or literal values.
let archetypeLists = new WeakMap<Cond, {
  ids: readonly number[]
  merged: boolean
}>()
let archetypeList = (
  ctx: Ctx,
  ids: readonly number[],
  merged = false,
): Cond => {
  let test = cond(
    ids.length ? ctx.d.among(ctx.d.archetype!(), [...ids]) : {
      sql: '0',
      params: [],
    },
  )
  archetypeLists.set(test, { ids, merged })
  return test
}

// Presence means the component row EXISTS, never that one of its columns is
// non-null. Matching an archetype needs no join to any of the component tables
// the test names.
let byArchetype = (
  ctx: Ctx,
  predicate: Presence,
  owner = ctx.owner,
  missing = false,
): Cond | null => {
  if (!ctx.archetypes || !ctx.d.archetype) return null
  // Bounded owner selections test their named components by key; a cold
  // catalog need not read unrelated descriptors for those predicates.
  let few = ctx.bounded || ctx.candidates
  if (few && !ctx.archetypes.held) return null
  let ids = ctx.archetypes(living(ctx, predicate, owner))
  if (!ids) return null
  // A list is read whole by every statement that binds it, so a few rows test
  // a long one by key instead: an app and its space, two rows, read the
  // directory's 1,154 archetype ids of apps and spaces (bug 73244693).
  // So do the rows a stored value narrows (`narrowed`): a space's apps out of
  // the trash, `.app.space=S&!trashed`, bound the directory's 700 archetypes
  // that wear no `trashed` to answer for its seven apps.
  //
  // Beside a backlink read an absence names the few archetypes it leaves out
  // instead: the rows may be 13 or 23,000, so neither the 2,200 it admits,
  // read whole, nor a probe of each component on each row is small (T-4077).
  let out = ctx.backlinked && !missing
    ? leftOut(ctx, living(ctx, predicate, owner))
    : undefined
  let outside = out != null && out.length < ids.length
  if (!outside && (few || ctx.narrowed) && ids.length > KEYED) return null
  let key = ctx.d.archetype(owner)
  // An absent leaf usually admits most shapes. Its positive complement names
  // the same complete catalog with fewer values, without changing the scoped
  // owner lookup or the missing-reference result.
  let positive = missing && !predicate.all?.length &&
      predicate.none?.length == 1
    ? ctx.archetypes({ all: predicate.none })
    : undefined
  let inverse = outside || positive != null && positive.length < ids.length
  if (owner == null && !missing && !inverse && !ctx.archetypes.pending) {
    return archetypeList(ctx, ids)
  }
  let chosen = outside ? out! : inverse ? positive ?? ids : ids
  let member = chosen.length
    ? ctx.d.among(key, [...chosen])
    : { sql: '0', params: [] }
  // Outside a list, `not` must tell false from null, which reads a bound
  // list's first entry again on every row (@yaks/sql `listed`): 21,000 rows
  // for a person's 23,000 referrers. `case` asks only whether it is a member,
  // and answers null for a row with no archetype, as `not` does.
  let set = !inverse
    ? member
    : missing || !chosen.length
    ? { sql: `not (${member.sql})`, params: member.params }
    : {
      sql: `case when ${member.sql} then 0 when ${key} is not null then 1 end`,
      params: member.params,
    }
  // A dereference that resolved to no entity has no components, so a test for
  // the absence of one succeeds. An ordinary owner — the row being selected, or
  // a child row — always exists. Coalescing the membership tests the referent
  // once; a separate null test repeats every lookup along the reference chain.
  let sql = missing
    ? ids.length ? `coalesce(${set.sql}, 1)` : `${key} is null`
    : set.sql
  let pending = ctx.archetypes.pending
  if (!pending) return cond({ sql, params: set.params })
  let identity = owner ?? ctx.d.ownerKey('entity')
  let excluded = ctx.d.among(identity, [...pending.ids])
  let matches = pending.matching(predicate)
  let included = matches.length
    ? ctx.d.among(identity, [...matches])
    : { sql: '0', params: [] }
  return cond({
    sql:
      `(((${sql}) and not coalesce(${excluded.sql}, 0)) or coalesce(${included.sql}, 0))`,
    params: [...set.params, ...excluded.params, ...included.params],
  })
}

// The entities wearing `comp`, read from its own table: what a presence test
// is without a catalog, and, negated, an absence test. Read that way, a sparse
// component is found from its rows whether or not the planner has statistics,
// where a LEFT JOIN tested for a row is planned without them as a walk of the
// whole entity table probing the component per row — and a Durable Object's
// SQLite has none. `where` narrows to the rows holding a property.
//
// The component a page walks (`inOrder`) is the row in hand: its owning set,
// built beside a backlink, read every one of the box's 3.5 million `created`
// rows through its visibility, 74 s for a page of one (T-148995).
let owned = (ctx: Ctx, comp: string, where?: string): Cond => {
  if (
    (ctx.correlated || ctx.present || ctx.walk?.comp == comp) && !ctx.owner
  ) {
    ctx.tables.add(comp)
    return cond({
      sql: `${ctx.d.ownerKey(comp)} is not null${
        where ? ` and (${where})` : ''
      }`,
      params: [],
    })
  }
  // A presence spine, an ordered walk, a stored value filter, known outer
  // identities or a disjunction's candidates already supply the owners.
  // Probe each owner's key instead of building its entire owning set first: a page's
  // `!references` beside its few links read all 36,600 `references` rows to
  // answer for three. `limit 1` keeps the probe where it is written: SQLite
  // turns a plain EXISTS into a join, which it may run after the joins that
  // read values. A text search's 4,700 candidates had every body read before
  // 1,300 of them were found to be comments: 14,480 pages, where probing
  // first read 6,097.
  return ctx.correlated || ctx.bounded || ctx.narrowed || ctx.present ||
      ctx.walk ||
      ctx.candidates || ctx.few || ctx.half == 'numbered'
    ? cond({
      sql: `exists (select 1 from ${ctx.d.table(comp)} where ${
        ctx.d.ownerKey(comp)
      } = ${ctx.owner ?? ctx.d.ownerKey('entity')}${
        where ? ` and (${where})` : ''
      } limit 1)`,
      params: [],
    })
    : cond({
      sql: `${ctx.owner ?? ctx.d.ownerKey('entity')} in (select ${
        ctx.d.ownerKey(comp)
      } from ${ctx.d.table(comp)}${where ? ` where ${where}` : ''})`,
      params: [],
    })
}

// Whether the selected row wears `comp`, probed by its own key (`owner`, the
// selected row's by default), for a driving set already chosen. Its owning set
// is never built: a scoped source (a visibility policy) can build one only by
// reading every row it holds.
let probed = (
  ctx: Ctx,
  comp: string,
  owner = ctx.d.ownerKey('entity'),
): Cond => owned({ ...ctx, correlated: true, owner }, comp)

// The two halves of the extension point. `claims` reports whether any
// registered extension handles a clause kind, so that a directive that would
// otherwise be refused is not; `extended` runs them in registration order, and
// the first non-null result wins.
let claims = (ctx: Ctx, kind: Clause['kind']): boolean =>
  ctx.ext.some((e) => e.compile[kind])

// `owner` names the row a contributed compiler is being asked about. It
// defaults to the selected row's integer id; a `.after` cursor passes the anchor
// row's id instead, so an extension that supplies an ORDER BY expression
// supplies the anchor's place in that order through the same hook — a ranking
// is a pure function of the owner, so paging into one needs no second API.
let site = (ctx: Ctx, owner = ctx.owner ?? ctx.d.ownerKey('entity')): Site => ({
  vocab: ctx.v,
  visibility: ctx.visibility,
  absent: ctx.absent,
  now: ctx.now,
  owner: raw(owner),
  join: (comp) => {
    ctx.tables.add(comp)
    return raw(ctx.d.ownerKey(comp))
  },
  share: (q) => share(ctx, q),
  from: (comp, as) => raw(`${source(ctx, comp)} as ${q(as)}`),
})

// The first `prefix` and a number that names nothing the texts, the
// vocabulary or a shared table already name: a fresh alias. The texts are
// searched for the candidate itself rather than read into every name they
// hold, which costs as much as the statement is long on every read. A name
// found inside a longer one is passed over too, so a few free names may be
// skipped and a taken one never reused.
let fresh = (
  ctx: Ctx,
  texts: string[],
  prefix: string,
  next = 0,
): string => {
  let names = new Set(ctx.v.all.map((name) => name.toLowerCase()))
  let text = [
    ...texts,
    ctx.d.spine,
    ...[...ctx.shared.values()].map((r) => r.cte.name),
  ].join('\n').toLowerCase()
  let name = prefix + next
  while (names.has(name.toLowerCase()) || text.includes(name.toLowerCase())) {
    name = prefix + ++next
  }
  return name
}

// Reuse bindings without asking each consumer to manage a CTE namespace.
// Referenced source identifiers include alternate dialect/overlay names;
// resolving an unused source could open its backing or visibility policy.
let share = (ctx: Ctx, query: Query, materialized = false): Source => {
  let found = ctx.shared.get(query)
  if (found) return found.source
  let rendered = render(query, ctx.v)
  let name = fresh(
    ctx,
    [rendered.sql],
    `__shared_${ctx.d.name.replace(/[^A-Za-z_0-9]/g, '_')}_`,
    ctx.shared.size,
  )
  let source = table(name)
  ctx.shared.set(query, {
    source,
    cte: { name, q: rendered, materialized },
  })
  return source
}

let extended = (ctx: Ctx, c: Clause): Cond | null => {
  for (let e of ctx.ext) {
    let out = e.compile[c.kind]?.(c, {
      ...site(ctx),
      ...!ctx.owner && !ctx.correlated && ctx.screens?.has(e)
        ? { screen: ctx.screens.get(e) }
        : {},
    })
    if (out) return out
  }
  return null
}

// Text for diagnostics and value-less route decisions. Predicate lowering keeps
// the AST: flattening a literal comma or range marker would change its meaning.
let flat = (val: Value | null): string => {
  if (val == null) return ''
  if (val.kind == 'scalar' || val.kind == 'time') return val.raw
  if (val.kind == 'list') return val.items.map(flat).join(',')
  let r = val as Range
  return `${flat(r.lo)}..${r.exclusiveEnd ? '.' : ''}${flat(r.hi)}`
}

// The operator name a lowering switches on: '' for equals (and, with an empty
// operand, for absence — the dialect's eq() handles both in one branch), '!'
// for not-equals, '~' for contains, the comparison operators unchanged,
// 'exists' for presence, and 'want' for a request to project a value rather
// than filter on one. This is the one place the @yaks/query operator set is
// translated.
let EXISTS = 'exists'
let opOf = (p: Pred): string =>
  p.op == '!'
    ? EXISTS
    : p.op == '?'
    ? 'want'
    : p.op == '='
    ? ''
    : p.op == '!='
    ? '!'
    : p.op == '~='
    ? '~'
    : p.op

// Whether a test on a property can hold only for an entity wearing its
// component: presence, a comparison, or an equality or containment with a
// value. A test for absence (`=` with nothing, or an empty scalar) and a
// not-equals hold without it; a list names its values, the empty one included
// (./ident.ts). Every read here is NULL for an entity without the component,
// which is what lets a caller narrow to the component's rows when this holds.
let needs = (op: string, value: Value | null): boolean =>
  op == EXISTS || ['<', '<=', '>', '>='].includes(op) ||
  ((op == '' || op == '~') && !blank(value))

let blank = (value: Value | null): boolean =>
  !value || (value.kind == 'scalar' || value.kind == 'time') && value.raw == ''

// Whether this query's entities can wear `comp`. The entity table's never wear
// a computed component, and a backed spine's wear their own and nothing else
// (./spine.ts): a clause about any other is answered outright rather than
// joined across two id spaces.
let worn = (ctx: Ctx, comp: string): boolean =>
  comp == 'entity' ||
  (ctx.spine ? comp == ctx.spine : !computed(ctx.v, comp))

// The answer to a test on a component the entity cannot wear: false where the
// test needs it, true where it holds without it.
let unworn = (op: string, value: Value | null, prop: string): Cond =>
  (prop ? needs(op, value) : op == '~' || op == EXISTS) ? FALSE : TRUE

// A qualified path names its component as much as its property:
// `.session.status` asks about sessions. Every read in this compiler returns
// NULL for an entity that does not have the component — that is what the LEFT
// JOIN means, and what the in-memory matcher reads off a bundle — and a derived
// read is the one that can forget this: `session.status` is computed from the
// session's entries, so an entity with none returned `empty`, and
// `.session.status=empty` selected every such entity in the graph (T-37730).
// The condition is written once, here, rather than copied into every registered
// expression. `present` is the SQL that holds when the entity has the
// component; `worn: false` marks the read that returns a value without it —
// `updated.at` falling back to `created.at`, because being created is the last
// time an untouched row changed.
// A registered expression, written into the binder's text around the SQL that
// names its owner.
let derive = (dc: DerivedProp, owner: string, v: Vocab): string =>
  inline(dc.expr(raw(owner)), v)

let guarded = (dc: DerivedProp, present: string, expr: string): string =>
  dc.worn === false ? expr : `(case when ${present} then ${expr} end)`

// One property's read expression, and the type a value is coerced to before it
// is compared with it. The derived hook is consulted first (for a computed
// property or a read override), then the dialect's own lowering. `owner` is the
// SQL naming this entity's integer id — what a derived expression is built on,
// and also the component table's own owner column, so the component is present
// exactly when that column is non-null. Returns null, declining, for a computed
// property with no registered expression.
export type Read = {
  expr: string
  tag: Tag
  textAffinity?: boolean
  deps?: string[]
} | null

// The type a property's value compares as, from the vocabulary and the
// derived registry alone. The entity table's columns compare as text, except
// a declared scalar such as `entity.num`, which compares as what it holds
// (`.entity.num>1200`).
let tagAt = (
  v: Vocab,
  derived: Derived,
  comp: string,
  prop: string,
): Tag => {
  let def = v.prop(comp, prop)
  return derived[`${comp}.${prop}`]?.tag ??
    (comp == 'entity'
      ? def?.category == 'scalar' ? tagOf(def) : 'text'
      : prop == 'eid'
      ? 'eid'
      : tagOf(def!))
}

// What an equality may find its owners through: a derived property, or a
// backed one (./derived.ts `Backing.select`).
type Selector = Pick<DerivedProp, 'tag' | 'select' | 'test' | 'worn'>

// A property of the backed spine finds the rows equal to some values through
// its backing's selector, whose ids are the spine's own.
let backedSelector = (
  ctx: Ctx,
  comp: string,
  prop: string,
): Selector | undefined => {
  let select = ctx.spine == comp ? ctx.backed[comp]?.select?.[prop] : undefined
  return select && { tag: tagAt(ctx.v, ctx.derived, comp, prop), select }
}

// The same direct property read serves a filter, a projection and a rule
// binding. The caller joins `deps` when the override needs other tables.
export let readAt = (
  v: Vocab,
  d: Dialect,
  derived: Derived,
  comp: string,
  prop: string,
  owner: string,
): Read => {
  let key = `${comp}.${prop}`
  let dc = derived[key]
  if (dc) {
    return {
      expr: guarded(dc, `${owner} is not null`, derive(dc, owner, v)),
      tag: dc.tag,
      deps: dc.deps,
    }
  }
  let def = v.prop(comp, prop)
  if (def?.computed) return null // computed, no expression to read it
  let expr = d.col(comp, prop, v)
  if (expr == null) return null
  return {
    expr,
    tag: tagAt(v, derived, comp, prop),
    // The spine's eid is stored as TEXT, just like a declared text column.
    // Casting it hides the unique index from prefix/range lookups.
    textAffinity: comp == 'entity' && prop == 'eid' ||
      def?.affinity == 'text' && def.category != 'ref',
  }
}

let readProp = (ctx: Ctx, comp: string, prop: string, owner: string): Read => {
  let read = readAt(ctx.v, ctx.d, ctx.derived, comp, prop, owner)
  for (let dep of read?.deps ?? []) ctx.tables.add(dep)
  return read
}

// JSON values can be read whole; comparisons and ordering have no scalar
// interpretation. Their presence is still a predicate.
let opaque = (tag: Tag, what: string, path: string): void => {
  if (tag != 'jsonb') return
  throw new Unsupported(
    what,
    jsonValued(path),
  )
}

// A scalar predicate over an already-resolved column expression, lowered branch
// by branch. Returns a fragment, or null when it cannot be expressed with
// exactly the semantics the JavaScript matcher has.
let lowerScalar = (
  ctx: Ctx,
  c: string,
  op: string,
  value: Value | null,
  tag: Tag,
  textAffinity = false,
): Frag | null => {
  let d = ctx.d
  if (op == EXISTS) return { sql: `${c} is not null`, params: [] }
  if (tag == 'binary' && op != '' && op != '!') return null
  value ??= { kind: 'scalar', raw: '' }
  if ((tag == 'time' || tag == 'number') && op != '~') {
    let t = d.time(c, op, value, ctx.now, tag)
    if (t) return t
  }
  if (op == '') return d.eq(c, value, tag, textAffinity)
  if (op == '!') return d.ne(c, value, tag, textAffinity)
  if (op == '~') return d.contains(c, flat(value))
  if (['<', '<=', '>', '>='].includes(op)) {
    let inner = d.cmp(c, op, flat(value), tag, textAffinity)
    return inner &&
      { sql: `(${c} is not null and ${inner.sql})`, params: inner.params }
  }
  return null
}

// A derived read is an expression, often a large one, where a stored read is a
// column: a test that names it twice (a list's null guard, a range's bounds)
// would have SQLite prepare and evaluate it twice. Read into a row of its own,
// it is written and evaluated once.
let once = (expr: string, lower: (c: string) => Frag | null): Frag | null => {
  let frag = lower(expr)
  if (!frag || frag.sql.indexOf(expr) == frag.sql.lastIndexOf(expr)) return frag
  let read = lower('"__once"."v"')
  return read && {
    sql: `(select ${read.sql} from (select ${expr} as "v") as "__once")`,
    params: read.params,
  }
}

// The entity table's identity columns as one set lookup, the list bound as one
// parameter however long it is (the dialect's `among`), with a second term for
// the numbers a `.entity.num=` or a human-readable id named, each with its
// letter where it was typed with one. An operand list that
// names nothing at all compiles to a constant false.
let inSet = (ctx: Ctx, set: Identity): Frag => {
  // A backed spine's eids are its ids written out, so naming one is reading
  // the id back; it has no numbers.
  if (ctx.spine) {
    let { tag } = backingOf(ctx.backed, ctx.tags, ctx.spine)
    let ids = set.eids.map((e) => idOf(tag, e)).filter((id) => id != null)
    return ids.length
      ? ctx.d.among(ctx.d.ownerKey('entity'), ids)
      : { sql: '0', params: [] }
  }
  // One eid is an equality on its unique index, which no plan reads past.
  let arm = (prop: string, vals: Bind[]): Frag => {
    let c = ctx.d.col('entity', prop, ctx.v)!
    return prop == 'eid' && vals.length == 1
      ? { sql: `${c} = ?`, params: vals }
      : ctx.d.among(c, vals)
  }
  // A bare number names whichever letter holds it; a lettered id names only
  // the entity holding that number in its own series, so it reads the
  // numbers asked with each letter alongside the letter.
  let byLetter = groupBy(set.numbered, (n: Parsed) => n.prefix)
  let lettered = [...byLetter].map(([prefix, ids]): Frag => {
    let nums = arm('num', [...new Set(ids.map((n) => n.num))])
    if (!prefix) return nums
    return {
      sql: `(${nums.sql} and ${ctx.d.col('entity', 'prefix', ctx.v)} = ?)`,
      params: [...nums.params, prefix],
    }
  })
  let arms = [...set.eids.length ? [arm('eid', set.eids)] : [], ...lettered]
  if (!arms.length) return { sql: '0', params: [] }
  return arms.length == 1 ? arms[0] : {
    sql: `(${arms.map((a) => a.sql).join(' or ')})`,
    params: arms.flatMap((a) => a.params),
  }
}

// A reference equal to any of these eids, compared as the integer ids the
// column stores. An ordinary entity's id is looked up once in the entity table;
// a backed entity's is read back out of its eid (./derived.ts), and an eid that
// is not one of its names nothing. `key` is the column as the statement names
// it, the joined table's own by default.
let refEq = (
  ctx: Ctx,
  comp: string,
  prop: string,
  eids: string[],
  key = ctx.d.refCol!(comp, prop),
): Frag => {
  let target = ctx.v.prop(comp, prop)?.ref
  if (
    (!target || !computed(ctx.v, target)) &&
    eids.every((eid) => Object.hasOwn(ctx.references ?? {}, eid))
  ) {
    if (eids.length == 1) {
      return { sql: `${key} = ?`, params: [ctx.references![eids[0]]] }
    }
    let ids = eids.map((eid) => ctx.references![eid]).filter((id) => id != null)
    return ids.length ? ctx.d.among(key, ids) : { sql: '0', params: [] }
  }
  if (!target || !computed(ctx.v, target)) return ctx.d.refEq(key, eids, false)
  let { tag } = backingOf(ctx.backed, ctx.tags, target)
  let ids = eids.map((e) => idOf(tag, e)).filter((id) => id != null)
  return ids.length ? ctx.d.among(key, ids) : { sql: '0', params: [] }
}

// A property's read value tested by the predicate's operator.
let compared = (ctx: Ctx, hop: Hop, op: string, p: Pred): Frag | null => {
  let read = readProp(ctx, hop.comp, hop.prop!, ctx.d.ownerKey(hop.comp))
  if (!read) {
    throw new Unsupported(
      'a computed property',
      `.${hop.comp}.${hop.prop} has no registered expression`,
    )
  }
  if (op != EXISTS) {
    opaque(read.tag, 'a filter on it', `${hop.comp}.${hop.prop}`)
  }
  let lower = (c: string) =>
    lowerScalar(ctx, c, op, p.value, read.tag, read.textAffinity)
  return ctx.derived[`${hop.comp}.${hop.prop}`]
    ? once(read.expr, lower)
    : lower(read.expr)
}

// A predicate one hop long: either a property of a component, or a presence
// test on the component itself (the leaf has no property name). `.task` and
// `.task~=` test for presence, `!task` for absence; a value compared with a
// component never reaches here (`clause`, `valueless`).
let single = (ctx: Ctx, hop: Hop, p: Pred): Cond => {
  let op = opOf(p)
  if (op == 'want') return TRUE // a request to project the value, not a filter
  if (!hop.prop) {
    // An in-memory matcher can test for a component the vocabulary never
    // declared; SQL cannot, because it needs that component's table. Nothing
    // else can compile this either, so it is a refusal rather than a decline:
    // the component name is simply not in this vocabulary. The error is the
    // vocabulary's own, so the CLI, the HTTP endpoint and the MCP server all
    // report it identically.
    if (!ctx.v.comp(hop.comp)) {
      throw new Unknown(hop.comp, unknownWord(ctx.v, hop.comp))
    }
    // Nor can it wear one the file holds no table for (./absent.ts).
    if (!worn(ctx, hop.comp) || ctx.schema.absent(hop.comp)) {
      return unworn(op, null, '')
    }
    let present = op == '~' || op == EXISTS
    if (present && hop.comp == ctx.present) return TRUE
    if (
      ctx.present && !ctx.archetypes?.held && hop.comp != 'entity' &&
      !computed(ctx.v, hop.comp)
    ) {
      // Kept where it is written, as `owned` keeps its probe.
      let hit = cond({
        sql: `exists (select 1 from ${ctx.d.table(hop.comp)} where ${
          ctx.d.ownerKey(hop.comp)
        } = ${ctx.d.ownerKey('entity')} limit 1)`,
        params: [],
      })
      return present ? hit : not(hit)
    }
    let shape = hop.comp == 'entity' ? null : byArchetype(
      ctx,
      present ? { all: [hop.comp] } : { none: [hop.comp] },
    )
    if (shape) return shape
    if (hop.comp != 'entity' && !computed(ctx.v, hop.comp)) {
      return present ? owned(ctx, hop.comp) : not(owned(ctx, hop.comp))
    }
    ctx.tables.add(hop.comp)
    let eid = ctx.d.col(hop.comp, 'eid', ctx.v)!
    return cond({ sql: `${eid} is ${present ? 'not ' : ''}null`, params: [] })
  }
  // A stored property's presence is a set of component owners, read first
  // (`owned`); it also leaves the outer row's order and tombstone check where
  // every query keeps them.
  if (
    !worn(ctx, hop.comp) ||
    ctx.schema.absent(hop.comp) &&
      ctx.derived[`${hop.comp}.${hop.prop}`]?.worn !== false
  ) return unworn(op, p.value, hop.prop)
  let stored = ctx.v.prop(hop.comp, hop.prop)
  // A stored value read through auxiliary tables alone (`storedOnly`: a body's
  // address resolved to its text, @yaks/blob) is present where the value it
  // stores is, so its presence reads the column and never the text it names:
  // `.context_output.body` read all 6,566 snapshots' text, 471 MB, past 10 s.
  let override = ctx.derived[`${hop.comp}.${hop.prop}`]
  if (
    op == EXISTS && hop.comp != 'entity' && stored && !stored.computed &&
    !(stored.category == 'ref' && ctx.visibility?.entity) &&
    !computed(ctx.v, hop.comp) && (!override || storedOnly(override, ctx.v))
  ) {
    let value = stored.category == 'ref' && ctx.d.refCol
      ? ctx.d.refCol(hop.comp, hop.prop)
      : ctx.d.col(hop.comp, hop.prop, ctx.v)
    if (value) return owned(ctx, hop.comp, `${value} is not null`)
  }
  if (hop.comp != 'entity') ctx.tables.add(hop.comp)
  // On the entity table, `=` names entities instead of comparing a column.
  if (hop.comp == 'entity' && op == '') {
    let set = identity(hop.prop, p.value, ctx.exactIds)
    if (set) {
      let test = cond(inSet(ctx, set))
      if (!ctx.owner && !ctx.correlated) ctx.identities.set(p, test)
      return test
    }
  }
  // A selector is an exact owner set, not a read expression. Bounded,
  // narrowed and correlated probes use an owner predicate or retain the keyed
  // expression; they never build a global candidate set for a few owners.
  let selected: Selector | undefined = ctx.derived[`${hop.comp}.${hop.prop}`] ??
    backedSelector(ctx, hop.comp, hop.prop)
  let keyed = !!(ctx.bounded || ctx.correlated || ctx.owner) ||
    !!ctx.few && ctx.few != p
  let point = keyed || ctx.narrowed
  // A range of eids is the owners the identity index finds between its ends,
  // which may drive the read: an id fragment's (@yaks/query `idFragment`)
  // beside a kind otherwise tested every owner of the kind.
  let span = p.value?.kind == 'range' &&
      p.value.lo.kind == 'scalar' && p.value.hi.kind == 'scalar'
    ? p.value
    : undefined
  if (
    span && !point && !ctx.row && !ctx.spine && !ctx.eids &&
    (!ctx.candidates || ctx.shapeCandidates) && !selected &&
    !stored?.computed && ctx.d.spine == '"entity"' &&
    hop.comp == 'entity' && hop.prop == 'eid' && op == '' &&
    ctx.d.col('entity', 'eid', ctx.v) == '"entity"."eid"' &&
    tagAt(ctx.v, ctx.derived, 'entity', 'eid') == 'text'
  ) {
    let ids = ctx.d.eidBetween?.(
      flat(span.lo),
      flat(span.hi),
      span.exclusiveEnd,
    )
    if (ids) return among(raw(ctx.d.ownerKey('entity')), ids)
  }
  let operands = op == '' ? literals(p.value) : undefined
  if ((point ? selected?.test : selected?.select) && operands?.length) {
    // Use the same typed equality lowering as the scalar expression.
    // Unsupported equality operands decline instead of changing their meaning.
    let typed = operands.map((operand) => {
      let lowered = lowerScalar(ctx, '__operand', '', {
        kind: 'scalar',
        raw: operand,
      }, selected.tag)
      if (!lowered || lowered.sql == '0') return undefined
      return lowered.params.length == 1 && lowered.sql.includes(' = ?')
        ? val(lowered.params[0])
        : undefined
    })
    if (typed.every((v): v is Cond => v != null)) {
      let set = point ? undefined : selected.select?.(typed)
      let hit = point
        ? selected.test?.(raw(ctx.d.ownerKey(hop.comp)), typed)
        : set
        ? among(raw(ctx.d.ownerKey('entity')), set)
        : undefined
      // Every row of a backed spine wears its component.
      if (hit) {
        return selected.worn === false || hop.comp == 'entity' ||
            hop.comp == ctx.spine
          ? hit
          : and(owned(ctx, hop.comp), hit)
      }
    }
  }
  let values = literals(p.value)
  let def = ctx.v.prop(hop.comp, hop.prop)
  // A reference equal to some eids compares the integer ids it stores
  // (`refEq`) and reads no value: the eid it names is never read, so its
  // expression is never built (under a scope, that read names the entities a
  // reference may land on, a relation of its own).
  let stores = def?.category == 'ref' && !def.computed &&
    !ctx.derived[`${hop.comp}.${hop.prop}`] && !!ctx.d.refCol
  let refs = op == '' && values?.length && stores
  // A reference is blank where it stores no id (`refPresent`), since an
  // entity a reference names keeps its row (@yaks/sqlite `write.ts`). Reading
  // the eid instead put a lookup into the test twice, each a cursor and a
  // subquery's depth: an app's session screen, asked inside a derived
  // property, passed both of workerd's limits (bug 8e1fd922).
  // An entity scope can hide an otherwise present reference target. Its
  // projected value, not its stored key, then decides presence or absence.
  let held = (op == '' || op == '!') && blank(p.value) && stores &&
    !ctx.visibility?.entity
  let frag = refs
    ? refEq(ctx, hop.comp, hop.prop, values!)
    : held
    ? ctx.d.refPresent(ctx.d.refCol!(hop.comp, hop.prop), op == '')
    : compared(ctx, hop, op, p)
  if (!frag) {
    throw new Unsupported('this predicate', `.${hop.comp}.${hop.prop} ${p.op}`)
  }
  // A test that needs a value can only hold for an entity that has the
  // component — every read here is NULL without it, derived reads included
  // (`guarded`) — and stating that lets the query planner drive from the
  // component's table instead of scanning the entity table through a LEFT JOIN:
  // `.board.query~=<id>` read every entity (243 ms) where the boards are 22
  // rows (4 ms). A reference equality is one of these tests too: without it,
  // each arm of a delete's reverse-reference read (@yaks/graph `pointing`)
  // scanned the entity table, 6.5 s for one delete of 20 entities where the
  // narrowed arms take 8 ms (T-38344). path() applies the same narrowing. A
  // test for absence (`=` with an empty operand) or a not-equals must still see
  // the rows without the component. The one read left out is the one that
  // returns a value for an entity without it (`worn: false`): `updated.at`
  // falls back to `created.at`.
  let needsComp = hop.comp != 'entity' &&
    ctx.derived[`${hop.comp}.${hop.prop}`]?.worn !== false &&
    needs(op, p.value)
  if (!needsComp) return cond(frag)
  // A substring test a substring index finds few owners for reads only
  // theirs: a needle nothing holds read the box's 2.2 GB of transcripts in
  // 5.6 s. The test still reads each, so the index only narrows, and each
  // owner's component is probed by its key, never read whole beside them.
  // Another stored filter can still admit the whole history (a date bound
  // among them). Only known owners skip the substring index's candidates.
  // A ranking's probe is asked of every row holding its words, so it asks the
  // index before it reads a text: `.content.body~=effort max` took 12 s on the
  // box, where 19,811 entries say "max" (bug e0e58d70). Beside a stored value
  // test (one session's entries) that test turns most rows away first, and
  // listing the index would cost more than the texts it spares.
  let sifts = ctx.sifting && !ctx.narrowed
  let found = keyed && !sifts ? undefined : grams(ctx, p)
  let owners = found?.owners
  if (owners && found?.few && !keyed) {
    return and(
      among(raw(ctx.d.ownerKey('entity')), owners),
      probed(ctx, hop.comp),
      cond(frag),
    )
  }
  // More owners than that read in the read's own order, which stops at its
  // page, but only theirs have their text read: a phrase of common words
  // ("explorations on the way") has its trigrams in 10,353 of the box's
  // 793,000 transcripts and its substring in 12, and testing every entry for
  // it read them all, past 10 s. Listing even 464,000 owners takes about
  // 0.1 s. `+` keeps them from driving the read, and one `case` tests them
  // before the text: SQLite tests a term holding a subquery after every
  // other, so as two terms the text would be tested first.
  let text = owners
    ? when(
      [[among(raw(`+${ctx.d.ownerKey('entity')}`), owners), cond(frag)]],
      lit(0),
    )
    : cond(frag)
  // A derived expression is opaque to SQLite's outer-join strength reduction.
  // Name its owning set explicitly; a CASE guard cannot make it seek that set.
  if (ctx.derived[`${hop.comp}.${hop.prop}`]) {
    let worn = owned(ctx, hop.comp)
    if (owners) ctx.narrows.set(text, { owners, test: cond(frag), worn })
    return and(worn, text)
  }
  let owner = ctx.d.col(hop.comp, 'eid', ctx.v)!
  if (owners) {
    let worn = cond({ sql: `${owner} is not null`, params: [] })
    ctx.narrows.set(text, { owners, test: cond(frag), worn })
    return and(worn, text)
  }
  return cond({
    sql: `(${owner} is not null and ${frag.sql})`,
    params: frag.params,
  })
}

// A path that dereferences references: a chain of one-to-one lookups through
// reference properties, ending in a leaf property tested against an operator
// and a value. Nested correlated scalar subqueries follow the chain without
// widening the set of candidate rows; an equality indexes can answer is read
// from the far end instead (`sought`). Every hop but the last must be a
// reference property.
//
// The bare table a correlated subquery reads, asked of the dialect: a dialect
// that renames a component's table or reads it from somewhere else (the CTEs
// @yaks/sqlite overlays a pending transaction with) is followed here too, not
// only at the top-level joins. It must be the bare table expression with no
// alias of its own, because `as "__p1"` follows it. Read from its stored
// relation, that relation lists only the columns in `reads`, where given.
let source = (ctx: Ctx, comp: string, reads?: string[]) => {
  let text = ctx.d.source?.(comp) ?? q(comp)
  return reads && text == relationOf(ctx.v, comp)
    ? relationOf(ctx.v, comp, '', '', (c) => reads.includes(c))
    : text
}

// A reference property's stored integer column, asked of the dialect — which is
// what lets a dialect that renames its tables (the per-pattern prefix a rule
// uses, @yaks/sqlite's `prefixed`) reach the same column under the name it gave
// it.
let refKey = (ctx: Ctx, comp: string, prop: string): string =>
  ctx.d.refCol?.(comp, prop) ?? `${q(comp)}.${q(prop)}`
let isRef = (v: Vocab, comp: string, prop: string) =>
  v.prop(comp, prop)?.category == 'ref'

// The spine a reference lands on: the computed component it names, whose
// entities are that backing's rows, or undefined for the entity table.
let lands = (v: Vocab, comp: string, prop: string): string | undefined => {
  let target = v.prop(comp, prop)?.ref
  return target && computed(v, target) ? target : undefined
}

// Whether an entity on the spine `at` can wear `comp` (`worn`, for a spine a
// path reached rather than the one the query selects from).
let wears = (v: Vocab, at: string | undefined, comp: string): boolean =>
  at ? comp == at : comp == 'entity' || !computed(v, comp)

// Whether every hop of a path lands where its entities can wear the next
// hop's component. Each hop lands on the spine its reference names
// (./spine.ts): an entity there cannot wear a component of the other, so a
// path that crosses reads nothing, and is answered as such.
let reachable = (ctx: Ctx, hops: Hop[]): boolean => {
  if (!worn(ctx, hops[0].comp)) return false
  if (
    hops.some((h) =>
      ctx.schema.absent(h.comp) &&
      ctx.derived[`${h.comp}.${h.prop}`]?.worn !== false
    )
  ) return false
  let at = lands(ctx.v, hops[0].comp, hops[0].prop)
  for (let h of hops.slice(1)) {
    if (h.comp && !wears(ctx.v, at, h.comp)) return false
    if (h.prop && isRef(ctx.v, h.comp, h.prop)) {
      at = lands(ctx.v, h.comp, h.prop)
    }
  }
  return true
}

// Refuses a path that has a hop before its leaf that is not a reference
// property, the one thing a path can follow.
let chained = (v: Vocab, hops: Hop[]): void => {
  hops.slice(0, -1).forEach((h, i) => {
    if (!isRef(v, h.comp, h.prop)) throw deadEnd(v, hops, i)
  })
}

// The integer id of the entity a path's leaf is read from: `start` is the id
// its first reference holds, and each hop between that and the leaf is one
// correlated lookup of the next reference.
let chain = (ctx: Ctx, hops: Hop[], start: string): string => {
  let target = start
  for (let i = 1; i < hops.length - 1; i++) {
    let h = hops[i]
    target =
      `(select "__p${i}".${q(h.prop)} from ${
        source(ctx, h.comp)
      } as "__p${i}"` +
      ` where "__p${i}"."entity" = ${target})`
  }
  return target
}

let availableIndex = (ctx: Ctx, comp: string, props: readonly string[]) => {
  let name = indexName(ctx.v, comp, props)
  return ctx.schema.unindexed(name) ? undefined : name
}

// The available index that leads with a property and covers every row.
let leading = (ctx: Ctx, comp: string, prop: string): string | undefined => {
  for (let { props, present } of ctx.v.indexes(comp)) {
    if (props[0] != prop || present) continue
    let name = availableIndex(ctx, comp, props)
    if (name) return name
  }
}

// From the child filter's matching referents, seek the owners of each
// forward reference in reverse order. Keep the dialect's screened or
// overlaid sources when they replace a physical table.
let backThrough = (ctx: Ctx, hops: Hop[], set: Query): Query =>
  hops.reduceRight((targets, { comp, prop }, i) => {
    let alias = `__back${i}`
    let table = source(ctx, comp)
    let index = table == relationOf(ctx.v, comp)
      ? leading(ctx, comp, prop)
      : undefined
    return select({
      cols: [as(col('entity', alias), 'id')],
      from: index
        ? { t: 'table', name: comp, as: alias, indexed: index }
        : raw(`${table} as ${q(alias)}`),
      where: among(col(field(prop), alias), targets),
    })
  }, set)

let localValues = (ctx: Ctx, comp: string, cs: Clause[]): Pred[] =>
  flattened(cs).filter((c): c is Pred =>
    c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
    c.path[0] == comp && !ctx.derived[c.path.join('.')]
  )

// A keyed reference equality compares the stored id, so even a probe with
// that equality alone can use an index over the populated keys.
let pointsAt = (ctx: Ctx, c: Pred): boolean =>
  !!ctx.d.refCol && opOf(c) == '' && !!literals(c.value)?.length &&
  keyed(ctx, { comp: c.path[0], prop: c.path[1] })

let holdsLeading = (present: string[] | undefined, prop: string) =>
  present?.length == 1 && present[0] == prop

// A partial index holds only the rows holding its `present` properties. It
// answers a reference equality on its leading one, which only a holder can
// meet, and any query that requires every one of them (`held`):
// `.knock.target=P&.knock.at&.order=-knock.at` seeks `knock(target, at)` over
// sent messages, where `knock(target)` read every message to P to sort them.
let covers = (
  present: string[] | undefined,
  prop: string,
  populated: boolean,
  held: (prop: string) => boolean = () => false,
) => !present || populated && holdsLeading(present, prop) || present.every(held)

// Whether a mandatory test of `comp` in `cs` needs a value of a property.
let required = (ctx: Ctx, comp: string, cs: Clause[]) => {
  let props = new Set(
    localValues(ctx, comp, cs).filter((c) => needs(opOf(c), c.value))
      .map((c) => c.path[1]),
  )
  return (prop: string) => props.has(prop)
}

// A compound seek consumes equalities before its first range. Indexes with
// the same leading property can therefore ask very different amounts of work.
let indexFor = (
  ctx: Ctx,
  comp: string,
  prop: string,
  cs: Clause[],
  populated = false,
) => {
  let predicates = localValues(ctx, comp, cs)
  let held = required(ctx, comp, cs)
  let order = find<Order>(cs, 'order')?.value.replace(/^-/, '')
  let score = (props: string[]) => {
    let eq = 0
    for (let p of props) {
      if (
        !predicates.some((c) =>
          c.path[1] == p && opOf(c) == '' &&
          (ctx.points?.has(c.path.join('.')) || literals(c.value)?.length &&
              tagAt(ctx.v, ctx.derived, comp, p) != 'time')
        )
      ) break
      eq++
    }
    let next = props[eq]
    let range = predicates.some((c) =>
      c.path[1] == next &&
      (['<', '<=', '>', '>='].includes(opOf(c)) ||
        c.value?.kind == 'range' || opOf(c) == '' &&
          (blank(c.value) ||
            tagAt(ctx.v, ctx.derived, comp, next) == 'time'))
    )
    return eq * 4 + Number(range) * 2 +
      Number(order == `${comp}.${next}`)
  }
  // The first of the best, each index scored once.
  let best: { name: string; n: number } | undefined
  for (let { props, present } of ctx.v.indexes(comp)) {
    if (props[0] != prop || !covers(present, prop, populated, held)) continue
    let name = availableIndex(ctx, comp, props)
    if (!name) continue
    let n = score(props)
    if (!best || n > best.n) best = { name, n }
  }
  return best
}

// The available index of only the rows holding `prop`, which a presence test
// of it seeks: none of the rows without it are read.
let holdersIndex = (ctx: Ctx, comp: string, prop: string) => {
  for (let { props, present } of ctx.v.indexes(comp)) {
    if (props[0] != prop || !holdsLeading(present, prop)) continue
    let name = availableIndex(ctx, comp, props)
    if (name) return { name, n: 1 }
  }
}

// Whether a driver seeks a reference's equality, one hop long.
let pointed = (ctx: Ctx, d: Root): boolean =>
  !!d.pred && opOf(d.pred) == '' &&
  ctx.v.prop(d.comp, d.pred.path[1])?.category == 'ref'

/** The most entities a path's leaf component may be worn by for a presence
 * at its far end to be read from them (`seekable`). */
let WORN = 1024

/** The most rows an equality's probe counts against a seek beside it
 * (`indexedRelation`): past it both are many, and the equality drives. */
let TALLIED = 4096

/** The most rows of a required component counted against a range past
 * `TALLIED` on both sides (`rangeFirst`): past it the window drives. */
let COMPARED = 1 << 15

/** The most owners a presence spine may hold for a seekable presence path
 * beside its shape to be a test of those owners rather than the drive
 * (`sifted`). */
let SIFTED = 1 << 17

// Whether a seekable presence path is a test of the shape's candidates: the
// set it seeks, read once from the reference's index, which each candidate's
// key is looked up in. Driven instead, each of the set's rows reads its
// owner's entity to test the shape. `.comment !notified .created.by.person`
// drove from the box's eight people's 8,519 `created` rows, reading 5,100
// pages to answer 112; testing 13,800 unsaid comments' keys read 539.
let sifted = (ctx: Ctx, hops: Hop[]): boolean =>
  !!ctx.shapeCandidates && !!ctx.present && !hops.at(-1)!.prop &&
  hops[0].comp != 'entity' && ctx.crowded?.(ctx.present, SIFTED) === false

// Whether a path's equality can be read from its far end, one index seek per
// hop: every hop a stored reference into the entity table, and the leaf a
// stored reference compared with eids (every stored reference is indexed), an
// indexed column compared with a value, or the presence of a component few
// entities wear. Those few are its table's rows: `.entry .created.by.person`
// seeks the box's eight people's 8,519 `created` rows by `created.by`, where
// testing each of its 2.1 million entries for whom it was created by read
// them all, 11 s on a cold page cache.
let seekable = (ctx: Ctx, hops: Hop[], p: Pred): boolean => {
  // A row already in hand (a correlated row, one of a few named owners, a row
  // a bounded seek found or a page walks) looks its path up by key. Read from
  // the far end, the path is every row its leaf admits: an app's
  // `.app.space.space` read the directory's 1,330 spaces to test one app.
  if (ctx.correlated || ctx.bounded || ctx.row || ctx.walk || ctx.few) {
    return false
  }
  let leaf = hops.at(-1)!
  // An unmasked archetype is a stored, indexed reference too. Seeking it
  // from the far end avoids screening every edge and its referent. Aspect
  // policies can mask that column, so keep their existing lookup path.
  let stored = (h: Hop) =>
    (h.comp != 'entity' ||
      h.prop == 'archetype' &&
        !Object.keys(ctx.visibility?.components ?? {}).length) &&
    !computed(ctx.v, h.comp) &&
    ctx.v.prop(h.comp, h.prop)?.computed === false &&
    !ctx.derived[`${h.comp}.${h.prop}`]
  let refs = hops.length > 1 && !!ctx.d.refCol &&
    hops.slice(0, -1).every((h) => stored(h) && !lands(ctx.v, h.comp, h.prop))
  if (!leaf.prop) {
    return refs && opOf(p) == EXISTS && leaf.comp != 'entity' &&
      !computed(ctx.v, leaf.comp) &&
      (ctx.d.scoped || readsStored(ctx.d, ctx.v, leaf.comp)) &&
      ctx.crowded?.(leaf.comp, WORN) === false
  }
  return refs && opOf(p) == '' && flat(p.value) != '' && stored(leaf) &&
    (isRef(ctx.v, leaf.comp, leaf.prop)
      ? !!literals(p.value)?.length
      : !!leading(ctx, leaf.comp, leaf.prop))
}

// A predicate's hops forward through the vocabulary, or none where it reads
// another way (a reverse association, `.kind`) or names nothing.
let aimed = (ctx: Ctx, c: Pred): Hop[] | undefined => {
  if (c.path[0] == 'kind' || ctx.v.assoc(c.path[0])) return
  try {
    return ctx.v.aim(c.path.join('.'), bare(c))
  } catch {
    return
  }
}

let pathSeek = (ctx: Ctx, pred: Pred): Hop[] | undefined => {
  if (pred.path.length <= 2 || pred.not || pred.where) return
  let hops = aimed(ctx, pred)
  if (hops && seekable(ctx, hops, pred) && !sifted(ctx, hops)) return hops
}

// A seekable path equality, read from its far end: the rows whose leaf holds
// the value, then, hop by hop back, the rows whose reference names one of
// those. Uncorrelated, it is one set, read once, that the root reference is
// found in through its own index, which can then drive the statement
// (`indexedRelation`). Read the other way, as `chain` does, the path is a
// lookup per row that no index can drive, and a broad clause beside it (an
// absence test's archetype list) reads every row it admits.
let sought = (ctx: Ctx, hops: Hop[], p: Pred): Cond => {
  let { set, owners } = reaching(ctx, hops, p)
  let [root] = hops
  if (sifted(ctx, hops)) return among(raw(ctx.d.ownerKey('entity')), owners)
  return and(
    cond(ctx.d.presence(root.comp)),
    among(raw(refKey(ctx, root.comp, root.prop)), set),
  )
}

// A seekable path read from its far end: `set`, the entities its root
// reference may name, and `owners`, the root's rows that name one of them.
let reaching = (ctx: Ctx, hops: Hop[], p: Pred) => {
  let at = (i: number) => `__s${i}`
  let key = (i: number) =>
    col(hops[i].comp == 'entity' ? 'id' : 'entity', at(i))
  let rows = (i: number, where: Cond): Query =>
    select({
      cols: [key(i)],
      from: raw(`${source(ctx, hops[i].comp)} as ${q(at(i))}`),
      where: and(where, ...lacking(ctx, hops, i, key(i))),
    })
  let n = hops.length - 1, leaf = hops[n]
  let set = leaf.prop ? rows(n, leafTest(ctx, leaf, p, at(n))) : rows(n, TRUE)
  for (let i = n - 1; i > 0; i--) {
    set = rows(i, among(col(field(hops[i].prop), at(i)), set))
  }
  return { set, owners: rows(0, among(col(field(hops[0].prop), at(0)), set)) }
}

// The absences the whole query asks of the entity a seek reaches at hop `i`,
// each tested on the row found there, so what it leaves out is never followed
// back: `.deploy.app.app.space=S !deploy.app.trashed` reads the releases of
// the space's live apps alone, where testing each release after reads every
// release of its trash too.
let lacking = (
  ctx: Ctx,
  hops: Hop[],
  i: number,
  owner: ReturnType<typeof col>,
): Cond[] =>
  i == 0 ? [] : (ctx.lacks ?? []).flatMap((lack) => {
    let comp = lack.at(-1)!.comp
    let led = lack.length == i + 1 && hops.slice(0, i).every((h, j) =>
      h.comp == lack[j].comp && h.prop == lack[j].prop
    )
    return led
      ? [not(exists(select({
        cols: [lit(1)],
        from: raw(`${source(ctx, comp, [])} as "__lack"`),
        where: eq(col('entity', '__lack'), owner),
      })))]
      : []
  })

// An absence of a stored component on an entity a reference reaches, as its
// hops (`Ctx.lacks`), or none.
let lackOf = (ctx: Ctx, c: Clause): Hop[] | undefined => {
  if (
    c.kind != 'pred' || c.not || c.where || c.path.length < 3 ||
    opOf(c) != '' || flat(c.value) != ''
  ) return
  let hops = aimed(ctx, c)
  let leaf = hops?.at(-1)
  if (
    !hops || !leaf || leaf.prop || leaf.comp == 'entity' ||
    computed(ctx.v, leaf.comp) || ctx.schema.absent(leaf.comp) ||
    !(ctx.d.scoped || readsStored(ctx.d, ctx.v, leaf.comp)) ||
    !hops.slice(0, -1).every((h) =>
      isRef(ctx.v, h.comp, h.prop) && !lands(ctx.v, h.comp, h.prop)
    )
  ) return
  return hops
}

// The test a seekable path's leaf row passes: its property holds the value.
let leafTest = (ctx: Ctx, leaf: Hop, p: Pred, alias: string): Cond => {
  let key = inline(col(field(leaf.prop), alias), ctx.v)
  let def = ctx.v.prop(leaf.comp, leaf.prop)!
  if (def.category != 'ref') {
    opaque(tagOf(def), 'a filter on it', `${leaf.comp}.${leaf.prop}`)
  }
  let test = def.category == 'ref'
    ? refEq(ctx, leaf.comp, leaf.prop, literals(p.value)!, key)
    : lowerScalar(ctx, key, '', p.value, tagOf(def), def.affinity == 'text')
  if (!test) {
    throw new Unsupported(
      'this path predicate',
      `.${leaf.comp}.${leaf.prop} ${p.op}`,
    )
  }
  return cond(test)
}

let path = (ctx: Ctx, hops: Hop[], p: Pred): Cond => {
  let op = opOf(p)
  if (op == 'want') return TRUE
  let root = hops[0]
  chained(ctx.v, hops)
  if (!reachable(ctx, hops)) return unworn(op, p.value, hops.at(-1)!.prop)
  let scalarRoot = ctx.shapeCandidates && ctx.present &&
    root.comp != 'entity' && !hops.at(-1)!.prop
  let seek = seekable(ctx, hops, p)
  // A seek that drives tests the root's own row (`sought`), so its table is
  // joined even where a scalar root's lookup would stand in for it.
  if (!scalarRoot || seek && !sifted(ctx, hops)) ctx.tables.add(root.comp)
  if (seek) return sought(ctx, hops, p)
  // A reference-presence path needs one value, not a LEFT JOIN over that
  // component's history when SQLite still has singleton statistics.
  let start = scalarRoot
    ? `(select ${refKey(ctx, root.comp, root.prop)} from ${
      joining(ctx, root.comp)
    } where ${ctx.d.ownerKey(root.comp)} = ${ctx.d.ownerKey('entity')} limit 1)`
    : refKey(ctx, root.comp, root.prop)
  let target = chain(ctx, hops, start)
  let leaf = hops[hops.length - 1]
  // A presence test on the leaf: does the entity the path reached have this
  // component? Found, it was reached from a row of the root's, the narrowing
  // a rooted path keeps below: without it the root's join is a LEFT JOIN that
  // SQLite cannot see through the lookup to drop, and it reads every entity.
  // A scalar root joins no table of its own; its lookup is the narrowing.
  if (!leaf.prop) {
    let present = op == '~' || op == EXISTS
    let rooted = (c: Cond) =>
      present && root.comp != 'entity' && !scalarRoot
        ? and(cond(ctx.d.presence(root.comp)), c)
        : c
    let shape = leaf.comp == 'entity' ? null : byArchetype(
      ctx,
      present ? { all: [leaf.comp] } : { none: [leaf.comp] },
      target,
      !present,
    )
    if (shape) return rooted(shape)
    let owner = leaf.comp == 'entity' ? `"__pl"."id"` : `"__pl"."entity"`
    let hit = `(select ${owner} from ${source(ctx, leaf.comp, [])} as "__pl"` +
      ` where ${owner} = ${target})`
    return rooted(
      cond({ sql: `${hit} is ${present ? 'not ' : ''}null`, params: [] }),
    )
  }
  // The leaf property, read from the entity the path reached. Derived reads
  // (status, updated.at) are built on `target` as their owner; a leaf that is
  // itself a reference property is projected to an eid; a plain property is a
  // correlated scalar read.
  let read = leafRead(ctx, leaf, target)
  if (!read) {
    throw new Unsupported('a computed path leaf', `.${leaf.comp}.${leaf.prop}`)
  }
  if (op != EXISTS) {
    opaque(read.tag, 'a filter on it', `${leaf.comp}.${leaf.prop}`)
  }
  let lower = (c: string) => lowerScalar(ctx, c, op, p.value, read.tag)
  let frag = ctx.derived[`${leaf.comp}.${leaf.prop}`]
    ? once(read.expr, lower)
    : lower(read.expr)
  if (!frag) {
    throw new Unsupported(
      'this path predicate',
      `.${leaf.comp}.${leaf.prop} ${p.op}`,
    )
  }
  // The narrowing a rooted path keeps: the row must have the component the path
  // starts from, which lets the query planner drive from that component's
  // table.
  return needs(op, p.value)
    ? cond({
      sql: `(${ctx.d.presence(root.comp).sql} and ${frag.sql})`,
      params: frag.params,
    })
    : cond(frag)
}

// A path leaf's read expression, correlated on the integer id the path
// reached.
let leafRead = (ctx: Ctx, leaf: Hop, target: string): Read => {
  let key = `${leaf.comp}.${leaf.prop}`
  let dc = ctx.derived[key]
  // The same condition, applied to the target: here the owner is another
  // entity's id, so having the component means a row of its own exists, not
  // that a joined column is non-null.
  if (dc) {
    let present = leaf.comp == 'entity' ? `${target} is not null` : `exists ` +
      `(select 1 from ${source(ctx, leaf.comp)} as "__pw"` +
      ` where "__pw"."entity" = ${target})`
    return {
      expr: guarded(dc, present, derive(dc, target, ctx.v)),
      tag: dc.tag,
    }
  }
  let def = ctx.v.prop(leaf.comp, leaf.prop)
  if (def?.computed) return null
  // The entity row's own reference (its archetype) holds an integer id, read
  // as the eid it names, like any other reference.
  if (leaf.comp == 'entity' && def?.category == 'ref') {
    return {
      expr: `(select "__pr"."eid" from ${source(ctx, 'entity')} as "__pl"` +
        ` join ${source(ctx, 'entity')} "__pr"` +
        ` on "__pr"."id" = "__pl".${
          q(leaf.prop)
        } where "__pl"."id" = ${target})`,
      tag: 'eid',
    }
  }
  if (leaf.comp == 'entity') {
    return {
      expr: `(select "__pl".${q(leaf.prop)} from ${
        source(ctx, 'entity')
      } as "__pl" where "__pl"."id" = ${target})`,
      tag: 'text',
    }
  }
  if (def?.category == 'ref' && lands(ctx.v, leaf.comp, leaf.prop)) {
    backingOf(ctx.backed, ctx.tags, def.ref!)
    ctx.tagged.add(def.ref!)
    let tag = tagIn(def.ref!)
    return {
      expr: `(select ${
        inline(eidAt(tag, col(leaf.prop, '__pl')), ctx.v)
      } from ${
        source(ctx, leaf.comp)
      } as "__pl" where "__pl"."entity" = ${target})`,
      tag: 'eid',
    }
  }
  if (def?.category == 'ref') {
    return {
      expr: `(select "__pr"."eid" from ${source(ctx, leaf.comp)} as "__pl"` +
        ` join ${source(ctx, 'entity')} "__pr" on "__pr"."id" = "__pl".${
          q(leaf.prop)
        }` +
        ` where "__pl"."entity" = ${target})`,
      tag: 'eid',
    }
  }
  return {
    expr:
      `(select "__pl".${q(leaf.prop)} from ${
        source(ctx, leaf.comp)
      } as "__pl"` +
      ` where "__pl"."entity" = ${target})`,
    tag: def ? tagOf(def) : 'text',
  }
}

// `.kind=K`: the entity has every component K is, and no kind that sorts
// before it has all of its own — the exact, index-searchable form of "K is the
// most specific kind the entity is". A plural is accepted (`.kind=tasks` reads
// as `.kind=task`).
let kindScope = (ctx: Ctx, value: string): Cond => {
  let kinds = ctx.v.kinds
  let k = kinds.includes(value)
    ? value
    : value.endsWith('s') && kinds.includes(value.slice(0, -1))
    ? value.slice(0, -1)
    : null
  if (!k) throw new Unsupported('.kind', `${value} names no kind`)
  let is = (kind: string) => ctx.v.kind(kind)!.is
  let mine = is(k)
  // What each earlier kind needs beyond K's own components is what K's
  // entities must lack. A computed component is never worn here, so a kind
  // needing one is absent without asking, and a backed spine's entities wear
  // their one component and no other. A rival needing nothing more is always
  // present, and one needing all another needs and more is absent with it.
  let rivals = kinds.slice(0, kinds.indexOf(k))
    .map((e) => is(e).filter((c) => !mine.includes(c)))
    .filter((rest) => rest.every((c) => worn(ctx, c)))
  if (!mine.every((c) => worn(ctx, c)) || rivals.some((r) => !r.length)) {
    return FALSE
  }
  if (ctx.spine) return rivals.length ? FALSE : TRUE
  rivals = rivals.filter((r) =>
    !rivals.some((o) =>
      o != r && o.length < r.length && o.every((c) => r.includes(c))
    )
  )
  let lone = rivals.filter((r) => r.length == 1).map(([c]) => c)
  let several = rivals.filter((r) => r.length > 1)
  // Each earlier kind is a set to be outside of. When the query already
  // has an owner or a driving component, probe the row without joining
  // every rival.
  let wears = (c: string) =>
    ctx.correlated || ctx.present ? probed(ctx, c) : owned(ctx, c)
  let shape = byArchetype(ctx, { all: mine, none: lone }) ??
    and(
      ...mine.map(wears),
      ...lone.map((c) => not(wears(c))),
    )
  return several.length
    ? and(
      shape,
      ...several.map((r) => not(and(...r.map(wears)))),
    )
    : shape
}

// The backlink union across every reference property: the entities that point
// at `value`, taken as the union of every reference property equal to it. It
// follows directly from the vocabulary's list of reference properties. Only the
// positive `.refs=X` compiles; presence and absence decline.
//
// A union of every reference column in a wide vocabulary is a compound SELECT
// with more terms than workerd allows (./compound.ts), so the columns are
// grouped by table and cut into unions of {@link ARMS} terms, and the groups
// nest in a union all of their own, no compound wider than ARMS. A vocabulary
// with no reference properties has no backlinks to find.
let refsUnion = (ctx: Ctx, r: Refs): Cond => {
  if (r.op != '=' || !r.value) {
    throw new Unsupported('.refs', BACKLINKS)
  }
  if (ctx.spine) throw new Unsupported('.refs', `over ${ctx.spine} entities`)
  let values = targets.get(r) ?? [r.value]
  // Whether the scope admits a target is asked beside the union, never in
  // it: its lookup in each arm is the identity's alone.
  let entity = source(ctx, 'entity')
  let scoped = !!ctx.d.unscoped && ctx.d.unscoped('entity') != entity
  let held = referrers(ctx, values, scoped && values.length > 1)
  if (!held) return FALSE
  let key = ctx.d.ownerKey('entity')
  // On an engine with workerd's limits the union is kept one relation, by a
  // limit SQLite does not flatten past. Flattened, each reference column's arm
  // took its own copy of everything joined beside it, a person's visibility
  // among them: 53,741 operations for the Operator's 336 columns, where workerd
  // prepares 25,000 and answers "out of memory" past them; kept apart, 4,346
  // (bug a20e1d96). The target's test is inside, so each arm still seeks.
  let apart = ctx.length <= LENGTH ? ' limit -1' : ''
  // The owners are a selection of their own (`selection`), so a backlink
  // beside a shape drives the read: tested on each of the shape's owners
  // instead, `.key .refs=X !alias` read 138,779 rows to return 3 (bug
  // 3ceb7cd3).
  let owners = among(
    raw(key),
    select({
      cols: [col('o', '__backlink')],
      from: from(raw(held.sql + apart, held.params), '__backlink'),
    }),
  )
  if (!scoped) return owners
  // One target is asked once whether it is admitted. Several are each asked
  // of the rows that point at them: an owner pointing at a target the scope
  // hides is not its backlink, though it points at another that it admits.
  if (values.length == 1) {
    return and(
      owners,
      cond({
        sql:
          `exists (select 1 from ${entity} as "__refs_seen" where "__refs_seen"."eid" = ?)`,
        params: [values[0]],
      }),
    )
  }
  let visible = renderStable(
    among(col('eid', '__refs_seen'), each(values)),
    ctx.v,
  )
  return cond({
    sql:
      `${key} in (select "o" from (${held.sql}${apart}) as "__held" where "t" in (select "id" from ${entity} as "__refs_seen" where ${visible.sql}))`,
    params: [...held.params, ...visible.params],
  })
}

// The targets of the `.refs=` alternatives of one OR, merged into one
// backlink union (`union`): every `.refs=` compiles to a union as wide as
// the vocabulary's reference columns, so a union per target made five of
// them in one statement longer than workerd reads (render.ts `LENGTH`, bug
// 55599897). Keyed by the clause standing in for them.
let targets = new WeakMap<Refs, string[]>()
let backlinks = (alts: Clause[]): Clause[] => {
  let refs = alts.filter((c): c is Refs =>
    c.kind == 'refs' && c.op == '=' && !!c.value
  )
  if (refs.length < 2) return alts
  let merged: Refs = { ...refs[0] }
  targets.set(merged, [...new Set(refs.map((r) => r.value))])
  return [merged, ...alts.filter((c) => !refs.includes(c as Refs))]
}

// A vocabulary's reference properties, less those of components the file
// holds no table for (./absent.ts), which no row can name: cut to what one
// compound SELECT may carry (compound.ts). An absent component's arm would
// read nothing and still cost the statement its operations, and a store that
// has written few of its components drew more than the 25,000 workerd then allowed (an
// "out of memory" refusal) for a visitor's `.refs=`. They are fixed for a
// vocabulary and what of it is absent, so they are cut once rather than on
// every backlink read.
type Arms = [string, string][][]
let refArms = new WeakMap<Vocab, { comps: string[]; less: Map<string, Arms> }>()
let refGroups = (v: Vocab, absent: Schema['absent']): Arms => {
  let held = refArms.get(v)
  if (!held) {
    refArms.set(
      v,
      held = {
        comps: [...new Set(v.refProps().map(([c]) => c))],
        less: new Map(),
      },
    )
  }
  let gone = held.comps.filter(absent)
  let key = gone.join(' ')
  let got = held.less.get(key)
  if (!got) {
    if (held.less.size >= 64) held.less.clear()
    let less = new Set(gone)
    got = cut(v.refProps().filter(([c]) => !less.has(c)), ARMS)
    held.less.set(key, got)
  }
  return got
}

/** The share of a reference column's rows a backlink read tells SQLite one
 * target holds (`referrers`), as a keyset's bound is told it (`seekFrom`). */
let RARE = 0.001

/** How many references to an entity make a backlink page walk the newest
 * entities rather than seek each referrer (`lower`). About where the two cost
 * the same on the box: 10,000 seeks, or the 138,000 entities a walk passes to
 * find a page of 200 so spread among 6.9 million. */
let MANY = 10_000

/** How many pages of a component's newest owners a tested page in an indexed
 * order reads before it reads them all (`inOrder`). */
let FEW = 4

/** The most newest entities a numbered component page reads as its prefix
 * (`lower`). The prefix holds four pages, so a page past a quarter of this
 * drives from its component instead: a listing of 20,000 read the directory's
 * 80,000 newest entities to find its 76 emails. */
let PREFIX = 1024

// The owners of the rows whose reference properties point at `value`, as one
// selection of ids, or none where the vocabulary has no reference property:
// a term for each reference column, each the column's owner and its value. An
// owner may come more than once, by two of its properties: `in` asks only
// whether it is there, so the terms are a union all, and none is sorted to
// drop a repeat.
//
// The union is asked once for the values that are the targets' ids, and
// SQLite pushes that test into every term, where it seeks the column's index.
// A host that resolved the targets (`BindOpts.references`) has their ids bound
// here. Without them the test looks them up, and each pushed copy looks them up
// again: a directory's 279 reference columns read its 5 targets 279 times over,
// about 2,500 rows a statement (T-4077).
//
// Each column is its own term, never one of a table's columns combined with
// OR, and the test is marked `likelihood` rare. Statistics describe a column's
// values on average: `created.by` names one actor on nearly every row, so
// SQLite judged a seek of it as costly as the table and scanned `created` and
// `updated` whole, about 15,000 directory rows for any target, even one no row
// names (T-4077). An OR of two columns scanned whenever either did,
// likelihood or not. A target is one value, which the average does not
// describe: its own rows are what a backlink read should cost. A term reads
// its table's owner and that one column (`table`'s `cols`), so a component
// stored under other names repeats no column it never reads.
//
// A row is read as joined to an owner the spine admits (the dialect's
// `joined`), with no scope of its own unless its component has one: the owner
// it names is tested against the selection's spine, which already says what
// is visible. Scoping each row as well read every referrer's visibility three
// times over, 30 s for a model with 557,859 referrers (T-132056). Whether the
// scope admits a target is asked beside the union (`refsUnion`); with
// `pairs`, each row names the target it points at beside its owner, for that
// question.
let referrers = (
  ctx: Ctx,
  values: string[],
  pairs = false,
): Frag | undefined => {
  let groups = refGroups(ctx.v, ctx.schema.absent)
  if (!groups[0].length) return
  let term = ([c, p]: [string, string]) =>
    `select ${ctx.d.ownerKey(c)} as "o", ${refKey(ctx, c, p)} as "t" from ${
      ctx.d.joined?.(c, [field(p)]) ?? ctx.d.table(c, [field(p)])
    }`
  let list = render(
    unionAllWithin(groups.map((group, i) =>
      select({
        cols: [star()],
        from: from(raw(group.map(term).join(' union all ')), `__refs${i}`),
      })
    )),
    ctx.v,
  )
  let test = pointedAt(ctx, values)
  return {
    sql: `select ${pairs ? '"o", "t"' : '"o"'} from (${list.sql}) as "__refs"` +
      ` where likelihood(${test.sql}, ${RARE})`,
    params: [...list.params, ...test.params],
  }
}

// What stands beside each copy of a backlink union in a page's statement: the
// reader's scope and the road's own joins, about 2,400 characters for a member
// reading an Operator's store.
let BESIDE = 3000

// Whether a statement holding `n` copies of a backlink union is one the engine
// reads. A page that chooses between walking and seeking writes the union for
// each road and each test of the choice: an Operator's 91 reference columns, in
// ten copies, made 195,969 characters, and workerd refused them (bug ca9835f3).
// Where they do not fit, the page seeks its referrers and sorts them, which
// writes the union once.
let copied = (ctx: Ctx, held: Frag, n: number): boolean =>
  n * (held.sql.length + BESIDE) <= ctx.length

// The targets of every `.refs=` in `cs`, however deep.
let pointing = (cs: Clause[]): string[] =>
  cs.flatMap((c) =>
    c.kind == 'and' || c.kind == 'or'
      ? pointing(c.clauses)
      : c.kind == 'refs' && c.op == '=' && c.value
      ? [c.value]
      : []
  )

// Whether a reference's value `"t"` is one of the targets `eids`: by their ids
// where the host resolved them, else by looking them up.
let pointedAt = (ctx: Ctx, eids: string[]): Frag => {
  if (eids.every((eid) => Object.hasOwn(ctx.references ?? {}, eid))) {
    let ids = eids.map((eid) => ctx.references![eid]).filter((id) => id != null)
    return ids.length == 1
      ? { sql: '"t" = ?', params: ids }
      : ids.length
      ? ctx.d.among('"t"', ids)
      : { sql: '0', params: [] }
  }
  let one = eids.length == 1
  let addressed = one
    ? render(eq(col('eid'), val(eids[0])), ctx.v)
    : renderStable(among(col('eid'), each(eids)), ctx.v)
  let entity = ctx.d.unscoped?.('entity') ?? source(ctx, 'entity')
  return {
    sql: `"t" ${
      one ? '=' : 'in'
    } (select "id" from ${entity} where ${addressed.sql})`,
    params: addressed.params,
  }
}

// Whether a read can be driven from a component's own table.
let spined = (ctx: Ctx, comp: string): boolean =>
  comp != 'entity' && !!ctx.v.comp(comp) && !computed(ctx.v, comp) &&
  (ctx.d.scoped || readsStored(ctx.d, ctx.v, comp))

// The component a test of its property requires, where no clause names one
// outright: `.session.operator=true` holds only for a session.
let subject = (ctx: Ctx, cs: Clause[], but: string): string | undefined =>
  flattened(cs).flatMap((c) =>
    c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
      c.path[0] != but && needs(opOf(c), c.value) && spined(ctx, c.path[0])
      ? [c.path[0]]
      : []
  )[0]

let presence = (ctx: Ctx, cs: Clause[]): string | undefined => {
  if (
    ctx.spine || ctx.eids || ctx.correlated || claims(ctx, 'pred') ||
    !ctx.d.owned ||
    flattened(cs).some((c) =>
      c.kind == 'pred' && c.path.join('.') == 'entity.eid' && !c.not
    )
  ) return
  let flat = flattened(cs)
  // Both presence and required stored values bound the owners. With counts,
  // walk the smallest such table when no narrower index drives the read.
  let local = [
    ...new Set(flat.flatMap((c) => requiredOwners(ctx, c))),
  ].filter((comp) => spined(ctx, comp))
  let smallest = local.length > 1 ? ctx.rarest?.(local) : undefined
  if (smallest) return smallest
  // A scalar test already implies its component. An additional required
  // component can be much smaller, especially inside an OR arm's scope.
  // Prefer it when the store cannot compare their populations.
  let extra = flat.filter((c) =>
    c.kind == 'pred' && c.path.length == 1 &&
    !flat.some((p) =>
      p.kind == 'pred' && p.path.length == 2 && p.path[0] == c.path[0] &&
      needs(opOf(p), p.value)
    )
  )
  let required = (cs: Clause[]) => [
    ...new Set(
      cs.flatMap((c) =>
        c.kind == 'pred' && !c.not && !c.where && c.path.length == 1 &&
          opOf(c) == EXISTS && spined(ctx, c.path[0])
          ? [c.path[0]]
          : []
      ),
    ),
  ]
  let comps = required(extra)
  if (!comps.length) comps = required(flat)
  if (comps.length) {
    return comps.length > 1 && ctx.rarest?.(comps) || comps[0]
  }
  // A walk that must arrive starts from a row of its root's: `.claim.session
  // .session` is the claims whose holder is a session, read from the claims,
  // and `.binding.app.app.space.members_space.member.person=P`, which turns
  // back through the seats, is read from the bindings. Joined from the entity
  // instead, the walk is a lookup per entity that no index can drive, and
  // without statistics SQLite reads every entity.
  for (let c of flat) {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length < 3 ||
      !needs(opOf(c), c.value)
    ) continue
    let root = ctx.v.turn(c.path) > 0
      ? { comp: c.path[0], prop: c.path[1] }
      : aimed(ctx, c)?.[0]
    if (root?.prop && spined(ctx, root.comp)) return root.comp
  }
  // A mandatory scalar value names its component too. Driving from its
  // owners keeps their physical order, so a page stops when it fills instead
  // of sorting the entire component through the joined entity's identity.
  return local[0]
}

// An OR compiles to a UNION of selections, never to a disjunction in the WHERE
// clause. SQLite can use indexes for an OR only when every branch is on the
// from table; a branch on a left-joined component (`.settled.at>=…`) turns the
// whole disjunction into a scan of the joined rows (5,301 sessions, 8 ms for
// one strip of the app on the live graph, T-37445). Each alternative compiled
// on its own is one indexed selection of entity ids, and the outer statement
// then seeks those ids. The joins are the tables touched so far, which after
// the alternatives are compiled is every table they name; an extra LEFT JOIN on
// the entity key is an index lookup, never a scan.
//
// Cut to {@link ARMS} terms and combined with OR, the same way inRefs above is:
// workerd refuses a sixth term (./compound.ts), and a seven-way or in the app
// is what forced this shape. Each group is still one indexed `in`, so the cut
// costs nothing that the scan it replaced did not.
// An OR tested on a row in hand whose alternatives read a compound C
// (`BindOpts.compounds`): each such alternative reads C by the row's key, as
// a row of C its test holds of, or as no row of C where its test holds of an
// entity that wears none (compiled with C absent). Left-joined instead, C is
// copied whole: a person's privacy screen on a branch, `!_privacy|…`, read
// every entity's privacy for each screened word, 128,282 rows for none
// (bug 7ea335f8), and an app reader's screen,
// `!session|.created.by=…|(!created.by&!created.via)`, read every creation
// stamp to find one representation, 146,144 rows for 3 (bug d659ede3). An
// alternative reading no compound keeps its joins. Undefined where one reads
// a compound beside anything else.
let byKey = (
  ctx: Ctx,
  arms: { where: Cond; joins: Link[]; branch: Ctx; x: Clause }[],
): Cond | undefined => {
  let compound = (j: Link) =>
    ctx.compounds?.find((c) => j.source == joining(ctx, c))
  if (!arms.some(({ joins }) => joins.some(compound))) return
  let keyed: Cond[] = []
  for (let { where, joins, branch, x } of arms) {
    let comp = joins.length == 1 ? compound(joins[0]) : undefined
    if (!comp) {
      if (joins.some(compound)) return
      for (let table of branch.tables) ctx.tables.add(table)
      keyed.push(where)
      continue
    }
    let [{ source, on, table }] = joins
    // Within a row of C, the alternatives nested in its test read that same
    // row, not C again by key: re-keyed, each level nested its own subquery
    // of C, and a person's privacy screen on a branch passed SQLite's depth
    // limit (bug 7aa0e708).
    let inside = {
      ...branch,
      tables: new Set<string>(),
      compounds: ctx.compounds?.filter((c) => c != comp),
    }
    let test = clause(inside, x)
    let held = joinsOf(inside)
    if (held.length == 1 && held[0].source == source) where = test
    let row = (test: Cond) =>
      exists(select({
        cols: [val(1)],
        from: table ?? raw(source),
        where: and(raw(on), test),
      }))
    let none = clause({
      ...branch,
      tables: new Set(),
      absent: [...ctx.absent ?? [], comp],
      schema: {
        ...ctx.schema,
        absent: (c) => c == comp || ctx.schema.absent(c),
      },
    }, x)
    keyed.push(or(row(where), and(none, not(row(TRUE)))))
  }
  return or(...keyed)
}

// Whether the clauses bound a property of `comp` by a range.
let ranges = (comp: string | undefined, cs: Clause[]): boolean =>
  !!comp &&
  flattened(cs).some((c) =>
    c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
    c.path[0] == comp && ['<', '<=', '>', '>='].includes(opOf(c))
  )

let union = (ctx: Ctx, alts: Clause[]): Cond => {
  let arms = backlinks(alts).flatMap((x) => {
    // NULL and empty text are distinct index points. Their boolean OR after
    // a compound equality prefix otherwise reads the whole prefix in SQLite.
    let empty = flattened([x]).find((c): c is Pred =>
      c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
      opOf(c) == '' && blank(c.value) && c.path[0] != 'entity' &&
      ctx.v.prop(c.path[0], c.path[1])?.affinity == 'text' &&
      !ctx.derived[c.path.join('.')]
    )
    let column = empty && ctx.d.col(empty.path[0], empty.path[1], ctx.v)
    // An arm that names its owners, or reaches them by a walk, holds a few
    // rows whatever the statement around it holds, and tests them by key.
    let arm: And = { kind: 'and', clauses: flattened([x]) }
    let bounded = ctx.bounded || owners(ctx, arm.clauses) != null ||
      named(ctx, arm)
    let narrow = ctx.narrowed || narrowed(ctx, arm.clauses)
    return (column ? ['null', 'empty'] : [null]).map((point) => {
      let branch = {
        ...ctx,
        tables: new Set<string>(),
        candidates: undefined,
        bounded,
        narrowed: narrow,
      }
      if (point) {
        branch.d = {
          ...ctx.d,
          eq: (c, v, tag, affinity) =>
            c == column && blank(v)
              ? {
                sql: `${c} ${point == 'null' ? 'is null' : "= ''"}`,
                params: [],
              }
              : ctx.d.eq(c, v, tag, affinity),
        }
      }
      let where = clause(branch, x)
      // The statement's spine is what every arm requires. Where that is the
      // component of a range carried into the arm, the range's own index
      // already reads its rows, and the arm keeps no road but the range:
      // `.created.at<…` beside `(.decision .decided | .design)` read every
      // creation stamp the box held, 2.8 s for 615 rows (T-7674). The arm's
      // own rarest component is then the other road, taken while it is
      // narrower than the range.
      branch.present = ranges(branch.present, [x])
        ? presence(branch, [x]) ?? branch.present
        : branch.present ?? presence(branch, [x])
      return { branch, where, joins: joinsOf(branch), x }
    })
  })
  // An arm that holds of every row decides the OR alone, and one that holds of
  // none adds nothing to it: neither reads the tables the other arms name. An
  // app reader's scope names `created.by` beside `!session`, which holds in a
  // store keeping no sessions, and on a branch, where those stamps are a
  // compound SQLite copies whole, the dead join read 480,060 rows for 1,115
  // (bugs 03848b85, 06af7e6a).
  if (arms.some(({ where }) => truth(where) === true)) return TRUE
  let branches = arms.filter(({ where }) => truth(where) !== false)
  if (!branches.length) return FALSE
  // A correlated row, one of a few named owners, a row a bounded seek found or
  // one a page walks (`inOrder`) is already in hand: its alternatives are tests
  // of that row, never selections of their own.
  if (ctx.correlated || ctx.bounded || ctx.row || ctx.walk || ctx.few) {
    let keyed = byKey(ctx, branches)
    if (keyed) return keyed
    for (let { branch } of branches) {
      for (let table of branch.tables) ctx.tables.add(table)
    }
    return or(...branches.map((b) => b.where))
  }
  // An arm holding an owner selection of its own (a reverse hop's children, a
  // hit list) is sparse by construction. Tested row by row across a scan of
  // the spine it is not: `(.published&.app)|(.space&.apps.published)` read
  // 61,000 directory rows for 22 apps (T-143237). Every arm drives instead.
  let selective = branches.some(({ where }) =>
    (where.t == 'op' && where.op == 'and' ? where.parts : [where])
      .some((part) => selection(ctx, part))
  )
  // Alternatives that are each a substring test its index finds too many
  // owners for, over the one table, are tests of the row a page walks, as one
  // such test alone is: gathered as candidates, every owner of every arm was
  // read and tested before the page was cut, and
  // `(.doc.body~=yak|.doc.body~=graph)&.limit=20` read the box's every body,
  // 1 GB in 11 s, where `.doc.body~=graph&.limit=20` stops at its page (bug
  // af51b685).
  let tables = (b: typeof branches[0]) => [...b.branch.tables].sort().join()
  if (
    !selective && !ctx.candidates && branches[0].branch.tables.size == 1 &&
    branches.every((b) =>
      tables(b) == tables(branches[0]) &&
      conjunctsOf(b.where).some((p) => ctx.narrows.has(p))
    )
  ) {
    for (let table of branches[0].branch.tables) ctx.tables.add(table)
    // The test that the text's component is there is asked once, beside the
    // alternatives. Left in each, it is an index SQLite can seek for every
    // arm (MULTI-INDEX OR), which it then drives from: a ranking listing the
    // few docs that are also transcript entries sought every doc's entity
    // once an arm, 442 MB of reads, before asking whether it was an entry
    // (bug 5ac5ff71).
    let worn = conjunctsOf(branches[0].where)
      .map((p) => ctx.narrows.get(p)?.worn).find((w) => w)
    let wheres = branches.map((b) => b.where)
    return worn && wheres.every((w) => holds(ctx, w, worn))
      ? factored(ctx, worn, wheres)
      : or(...wheres)
  }
  if (branches.every((b) => !b.joins.length) && !selective) {
    // A pure positive presence OR is sparse even on a classified store.
    // Driving the ordered entity spine can scan its history after ANALYZE.
    // Let each arm start at its component's owning keys instead; leave
    // negative/derived/optional alternatives on their ordinary boolean path.
    if (
      !ctx.bounded && !ctx.present && !ctx.candidates &&
      branches.every(({ x }) => facetOf(ctx, x)?.present)
    ) {
      return or(...branches.map(({ x }) => {
        let comp = facetOf(ctx, x)!.comp
        return among(
          raw(ctx.d.ownerKey('entity')),
          select({
            cols: [as(raw(ctx.d.ownerKey(comp)), 'id')],
            from: raw(ctx.d.table(comp)),
          }),
        )
      }))
    }
    let lists = branches.map(({ where }) => archetypeLists.get(where)?.ids)
    if (lists.every((ids) => ids != null)) {
      return archetypeList(ctx, [...new Set(lists.flat())], true)
    }
    // Even without joins, a presence-and-absence arm can start at its own
    // component. A branch's privacy check otherwise scans every entity and
    // repeatedly reads the branch's privacy relation to test the separate arms.
    if (!ctx.unordered || branches.some(({ branch }) => !branch.present)) {
      return or(...branches.map((b) => b.where))
    }
  }
  // A page in storage order reads each arm past its cursor, which the arm's
  // own rows seek: unbounded, the page sorted every owner of every arm, and
  // the store mover's 50-row page of the directory's releases read all
  // 28,127 (bug 73244693).
  let owned = ctx.ownerPage && !ctx.d.admitted ? ctx.ownerPage : undefined
  // Each arm is compiled again knowing the component its rows are read from,
  // as a statement is (`lower`), so that component is no test of each row:
  // tested, `.deploy` listed every release's owner on each page. A property
  // of it is then the row's own column, which the arm's index can seek:
  // probed instead, a space's apps holding an address walked every app in
  // its trash (bug 73244693).
  let cols = ctx.d.admitted
    ? ['"entity".*']
    : [`${ctx.d.ownerKey('entity')} as "id"`]
  let selects = branches.map((b) => {
    let { branch, where, joins, x } = b
    if (branch.present) {
      branch = { ...branch, tables: new Set<string>(), candidates: undefined }
      where = clause(branch, x)
      joins = joinsOf(branch)
    }
    let arm = (spine: string) =>
      indexedRelation(
        spine == branch.d.spine
          ? branch
          : { ...branch, d: { ...branch.d, spine } },
        [x],
        spine,
        {
          cols,
          joins,
          where: owned?.after ? and(where, cond(owned.after)) : where,
        },
        undefined,
        true,
      )
    // An arm only picks ids, and the entity they are joined or tested against
    // is screened. Screened in each arm too, a role's read of an upload on a
    // branch passed workerd's statement limit. An arm that reads the
    // archetype keeps the screen, which masks it.
    let bare = ctx.d.unmasked && arm(ctx.d.unmasked)
    return bare && !render(bare, ctx.v).sql.includes('archetype"')
      ? bare
      : arm(ctx.d.spine)
  })
  // Arms that each read the same rows, every row of one table or one range of
  // one index, read them once and test every alternative on each row:
  // seventeen video ids of a collection without an index read its 12,694
  // videos seventeen times, 745,544 rows for 17 (bug 174af31e), and fourteen
  // title words of one kind of activity read that kind's rows from its index
  // fourteen times, 245,270 rows for 6 (bug 55fb2ba4). Nothing they join is
  // required of every arm.
  let scanned = scans.get(selects[0])
  if (
    !owned && selects.length > 1 && scanned &&
    selects.every((s) => scans.get(s)?.key == scanned.key)
  ) {
    let joins = [
      ...new Map(
        branches.flatMap((b) => b.joins).map((j) => [j.source, j]),
      ).values(),
    ]
    let either: Clause = { kind: 'or', clauses: branches.map((b) => b.x) }
    selects = [indexedRelation(
      branches[0].branch,
      scanned.pred ? [scanned.pred, either] : [either],
      ctx.d.spine,
      {
        cols,
        joins,
        // The sought predicate stands alone, beside the alternatives: inside
        // each, SQLite seeks it once for every alternative again.
        where: scanned.pred
          ? seekOnce(branches[0].branch, scanned.pred, branches)
          : or(...branches.map((b) => b.where)),
      },
    )]
  }
  let picks = selects.map((s) => render(s, ctx.v))
  let groups = cut(picks, ARMS).map((group) => ({
    sql: group.map((a) => a.sql).join(' union all '),
    params: group.flatMap((a) => a.params),
  }))
  // Nest each capped compound as one arm. OR-ing several IN selections lets
  // stale estimates choose a scan of the outer spine; one IN seeks the union.
  while (groups.length > ARMS) {
    groups = cut(groups, ARMS).map((group) => ({
      sql: group.map((g) => `select * from (${g.sql})`).join(' union all '),
      params: group.flatMap((g) => g.params),
    }))
  }
  let candidates = {
    // DISTINCT emits each owner as it arrives; UNION sorts all arms before
    // yielding, defeating a consumer's bounded membership/cardinality probe.
    sql: `select distinct * from (${
      groups.map((g) => groups.length == 1 ? g.sql : `select * from (${g.sql})`)
        .join(' union all ')
    })`,
    params: groups.flatMap((g) => g.params),
  }
  let test = cond({
    sql: `${ctx.d.ownerKey('entity')} in (${
      ctx.d.admitted ? `select "id" from (${candidates.sql})` : candidates.sql
    })`,
    params: candidates.params,
  })
  ctx.candidates ??= {
    ...candidates,
    test,
    whole: !!ctx.d.admitted,
    ...owned ? { arms: picks, merge: 'union' as const } : {},
  }
  return test
}

// Whether one of a condition's top-level conjuncts is `known`, as written.
let holds = (ctx: Ctx, where: Cond, known: Cond): boolean => {
  let text = render(known, ctx.v).sql
  return conjunctsOf(where).some((p) => render(p, ctx.v).sql == text)
}

// Alternatives that each test `known`, it tested once beside what is left of
// them: left in each, SQLite seeks its range again for every alternative, and
// reads it as many times as there are.
let factored = (ctx: Ctx, known: Cond, wheres: Cond[]): Cond => {
  let text = render(known, ctx.v).sql
  let without = (where: Cond): Cond =>
    render(where, ctx.v).sql == text
      ? TRUE
      : where.t == 'op' && where.op == 'and'
      ? and(...where.parts.map(without))
      : where
  return and(known, or(...wheres.map(without)))
}

// `factored` by a predicate the alternatives seek.
let seekOnce = (
  ctx: Ctx,
  pred: Pred,
  branches: { where: Cond }[],
): Cond =>
  factored(
    ctx,
    clause({ ...ctx, tables: new Set<string>() }, pred),
    branches.map((b) => b.where),
  )

// A condition with one of its top-level conjuncts known to hold: what drives
// the statement already decides it, so testing it again only reads every row
// twice. Under an OR or a NOT it still decides something, and stays.
let holding = (where: Cond, known: Cond): Cond =>
  known.t == 'op' && known.op == 'and'
    ? known.parts.reduce((where, part) => holding(where, part), where)
    : where === known
    ? TRUE
    : where.t == 'op' && where.op == 'and'
    ? and(...where.parts.map((p) => holding(p, known)))
    : where

// A condition whose substring tests (`narrows`) ask for their owners on `key`,
// the row an index walk finds, ahead of every other test: SQLite tests a term
// on the walked table alone before it reads another table for that row. As
// written, the owners are asked of the entity, so every row the walk finds
// read the entity and each component tested before it was passed over: a
// session's 92,670 entries read their creation stamps and entities, 16,772
// pages and 47 s from a cold disk, to keep its 1,125 calls named `~=session`
// (bug 9adfe3b8). Under an OR or a NOT the test stays as it was.
//
// The test that the text's component is there goes: a text that is not there
// holds no needle. Beside a walk it only cost, since SQLite answers it with a
// Bloom filter it fills from the component's every row before the walk's
// first: a page of three texts read 47,000 pages of the box's 1.4 million
// `content` rows, and 2,300 without it (bug 60286e26).
let narrowing = (ctx: Ctx, where: Cond, key: string): Cond => {
  let narrow = ctx.narrows.get(where)
  if (narrow) return and(among(raw(`+${key}`), narrow.owners), narrow.test)
  if (where.t != 'op' || where.op != 'and') return where
  let worn = new Set(where.parts.map((p) => ctx.narrows.get(p)?.worn))
  return and(
    ...where.parts.filter((p) => !worn.has(p))
      .map((p) => narrowing(ctx, p, key)),
  )
}

let conjunctsOf = (c: Cond): Cond[] =>
  c.t == 'op' && c.op == 'and' ? c.parts.flatMap(conjunctsOf) : [c]

// A compound's output names come from its first arm, as a SELECT's do from
// its columns. Substring candidates unite head, tail and still-owed texts.
let column = (q: Query): Cond | undefined =>
  q.t == 'each'
    ? col('value')
    : q.t == 'select'
    ? q.cols?.[0]
    : q.t == 'compound' && q.parts.length
    ? column(q.parts[0])
    : undefined

// Extensions return owner selections as AST membership tests. Driving from
// those selections keeps a sparse FTS/vector hit list from scanning the spine
// when statistics still describe a small store. A list of values is a finite
// selection too (a search's first page, a `.near` neighbourhood): tested on
// each row of `.comment` under statistics from when it was small,
// `dragon scale .comment .limit=2` read all 2,002 of its owners to keep the 2
// it named.
let selection = (ctx: Ctx, test: Cond): Query | undefined => {
  if (test.t == 'in' && Array.isArray(test.set)) {
    let list = test.set.flatMap((e) =>
      e.t == 'lit' || e.t == 'val' ? [e.v] : []
    )
    if (
      !list.length || list.length < test.set.length ||
      render(test.e, ctx.v).sql != ctx.d.ownerKey('entity')
    ) return
    return selection(ctx, { ...test, set: each(list) })
  }
  if (test.t == 'in' && !Array.isArray(test.set)) {
    let set = test.set
    if (render(test.e, ctx.v).sql != ctx.d.ownerKey('entity')) return
    let first = column(set)
    let name = first?.t == 'as' || first?.t == 'col' ? first.name : undefined
    if (!name) return
    return select({
      cols: [as(col(name, '__selected'), 'id')],
      from: from(set, '__selected'),
      distinct: true,
    })
  }
  if (test.t != 'op' || test.op != 'or') return
  let parts = test.parts.map((p) => selection(ctx, p))
  if (parts.some((p) => !p)) return
  let groups: Query[] = parts as Query[]
  while (groups.length > ARMS) {
    groups = cut(groups, ARMS).map((parts) =>
      select({
        cols: [col('id')],
        from: from({ t: 'compound', op: 'union', parts }),
      })
    )
  }
  return { t: 'compound', op: 'union', parts: groups }
}

// Every mandatory owner selection narrows the candidates. Keep conjunctions
// as intersections, including words matched through different text indexes.
let intersection = (parts: Query[]): Query => {
  if (parts.length == 1) return parts[0]
  let groups = parts.map((q) => select({ cols: [col('id')], from: from(q) }))
  while (groups.length > ARMS) {
    groups = cut(groups, ARMS).map((parts) =>
      select({
        cols: [col('id')],
        from: from({ t: 'compound', op: 'intersect', parts }),
      })
    )
  }
  return { t: 'compound', op: 'intersect', parts: groups }
}

// The left JOINs for the tables this bind touched, keyed on the row they hang
// off: the entity table for an ordinary query, or the child table inside a
// reverse hop's subquery (which is the from there, so it is never joined to
// itself). Each is the dialect's joined source and its on condition, and,
// where that source is a component's stored relation, the table the renderer
// writes it from (`storedAs`).
type Link = {
  source: string
  on: string
  table?: Source
  alias?: string
  /** what `source` binds */
  params?: Frag['params']
}

// A join source read from its component's own table, as one keyed by its
// owner where the dialect has such a read (`Dialect.owned`): each named row is
// sought by its key, never by a secondary index.
let ownedJoin = (ctx: Ctx, source: string, must = true): string => {
  if (!must || !ctx.d.owned) return source
  let comp = /^"[a-z_0-9]+"$/.test(source)
    ? source.slice(1, -1)
    : tablesOf(ctx.v).get(source)
  // A compound has no key of its own: read `not indexed`, SQLite scans its
  // whole copy for each row joined, where it would index the copy once.
  return comp && !ctx.compounds?.includes(comp) ? ctx.d.owned(comp) : source
}

// Each component the vocabulary stores apart from its labels, by the text a
// statement joins its table as (./render.ts `tableOf`).
let joinedAs = new WeakMap<Vocab, Map<string, string>>()
let tablesOf = (v: Vocab): Map<string, string> => {
  let held = joinedAs.get(v)
  if (!held) {
    held = new Map(v.all.map((c) => [tableOf(v, c), c]))
    joinedAs.set(v, held)
  }
  return held
}
// Each component's stored relation (./render.ts `tableOf`), plain or keyed by
// its owner (`Dialect.owned`), by its text, as the table node it is written
// from. The renderer lists only the columns a select reads of such a node,
// where the text lists every one.
let storedNodes = new WeakMap<Vocab, Map<string, Source>>()
let storedAs = (v: Vocab, text: string): Source | undefined => {
  let held = storedNodes.get(v)
  if (!held) {
    held = new Map()
    for (let c of v.all) {
      if (tableOf(v, c) == q(c)) continue
      held.set(tableOf(v, c), table(c))
      held.set(tableOf(v, c, ' not indexed'), table(c, undefined, false))
    }
    storedNodes.set(v, held)
  }
  return held.get(text)
}
let joining = (ctx: Ctx, comp: string): string =>
  !ctx.spine ? ctx.d.joined?.(comp) ?? ctx.d.table(comp) : ctx.d.table(comp)
// Whether a join reads `comp`'s rows as `joinsOf` lists them: by its text, or
// by the stored node that text stands for where the vocabulary renames the
// component's table (`linked`), as every app store's does.
let reads = (ctx: Ctx, j: Join, comp: string): boolean => {
  let text = joining(ctx, comp)
  return j.src.t == 'raw' ? j.src.sql == text : j.src == storedAs(ctx.v, text)
}
let joinsOf = (ctx: Ctx, base = 'entity'): Link[] => [
  ...[...ctx.tables]
    .filter((t) => t != 'entity' && t != base && t != ctx.spine)
    .map((t) => {
      let source = base == 'entity' ? joining(ctx, t) : ctx.d.table(t)
      return {
        source,
        on: ctx.d.joinOn(t, base),
        table: storedAs(ctx.v, source),
      }
    }),
  // After the tables their references are read from.
  ...base == 'entity'
    ? [...ctx.reached?.values() ?? []].filter((j) => ctx.tables.has(j.root))
    : [],
]

// SQLite joins at most 64 tables in one statement: past this many reached
// components a projection reads the rest one property at a time.
let REACHED = 32

// The alias of `comp`'s row on the entity `target` names, for a projection
// that reads several of its properties through the reference `root` holds:
// one join where a lookup of each property read the same row again, so a
// person's seats with their spaces' thirty-odd components cost a lookup for
// every property of every space (bug 73244693). Undefined past `REACHED`.
let reachedJoin = (
  ctx: Ctx,
  root: string,
  comp: string,
  target: string,
): string | undefined => {
  let joins = ctx.reached ??= new Map()
  let key = `${comp}|${target}`
  let held = joins.get(key)
  if (held) return held.alias
  if (joins.size >= REACHED) return undefined
  let alias = `"__r${joins.size}"`
  joins.set(key, {
    alias,
    root,
    source: `${source(ctx, comp)} as ${alias}`,
    on: `${alias}."entity" = ${target}`,
  })
  return alias
}

// The joins as a select holds them.
let linked = (links: Link[]): Join[] =>
  links.map((j) => ({
    how: 'left',
    src: j.table ?? raw(j.source, j.params),
    on: raw(j.on),
  }))

// The joins written out as they appear after the from.
let joined = (links: Link[]): string =>
  links.map((j) => ` left join ${j.source} on ${j.on}`).join('')

// A statement over one source, from the dialect's own lowerings: the relation
// every query here compiles to.
let rel = (from: string, o: {
  cols: (string | Cond)[]
  joins: Link[]
  where: Cond
  group?: string
  having?: string
  order?: string[]
}): Select => ({
  t: 'select',
  cols: o.cols.map((c) => typeof c == 'string' ? raw(c) : c),
  from: raw(from, [], 'entity'),
  joins: linked(o.joins),
  where: o.where,
  group: o.group ? [raw(o.group)] : undefined,
  having: o.having ? raw(o.having) : undefined,
  order: (o.order ?? []).map((x) => raw(x)),
})

// The operators a count test may use.
let COUNT_OPS: Record<string, string> = {
  '=': '=',
  '!=': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
}

// Whether a reverse hop's child filter is an equality on a stored, indexed
// reference of the child itself: the few children that name one entity.
let equated = (ctx: Ctx, a: Assoc, p: Pred, rest: string[]): boolean => {
  let [comp, prop] = rest.length == 1 ? [a.comp, rest[0]] : rest
  return !p.not && !p.where && rest.length > 0 && rest.length < 3 &&
    comp == a.comp && opOf(p) == '' && !!literals(p.value)?.length &&
    isRef(ctx.v, comp, prop) && !computed(ctx.v, comp) &&
    ctx.v.prop(comp, prop)?.computed === false &&
    !ctx.derived[`${comp}.${prop}`] && !!leading(ctx, comp, prop)
}

// A reverse hop: the entities that child rows point back at, named by the
// association @yaks/vocab derives (`.reviews` is the reviews whose `book` is
// this row). `.reviews` tests presence, `!reviews` absence, `.reviews>=5`
// counts, and `.reviews.stars=5` tests that a matching child exists.
//
// Each compiles to a correlated EXISTS (or count) over the child's reference
// column — one index search per candidate row, rather than a join that widens
// the result — where the row is already in hand. Otherwise a child filter is
// the parents its matching children name, an owner selection the statement
// can drive from. A filter on the child runs through the same clause compiler
// over the child row, so anything that declines there declines the whole hop,
// and exactness holds across the correlation. A child predicate naming a
// property of the entity table declines outright: inside the subquery,
// `entity` is the correlation with the outer row, so compiling it there would
// silently ask a different question.
let reverse = (
  ctx: Ctx,
  name: string,
  a: Assoc,
  p: Pred,
  target = ctx.owner ?? ctx.d.ownerKey('entity'),
): Cond => {
  // Inside another reverse hop only a child filter is read, as the owners it
  // names (`semi`, below): a count or an EXISTS there would name the same
  // table as the row around it.
  let nested = () => new Unsupported('a nested reverse association')
  let child = ctx.d.table(a.comp)
  let corr = `${refKey(ctx, a.comp, a.prop)} = ${target}`
  let rest = p.path.slice(1)
  let value = flat(p.value)
  if (ctx.owner && !rest.length && !p.where) throw nested()
  // A reference that lands on the other spine never points at an entity on
  // this one: there are no children, so each test is answered as for none.
  let far = lands(ctx.v, a.comp, a.prop) != ctx.spine
  if (!rest.length && !p.where) {
    if (far) {
      let op = COUNT_OPS[p.op]
      return p.op == '!' || (p.op == '~=' && !value)
        ? FALSE
        : p.op == '=' && !value
        ? TRUE
        : op && /^\d+$/.test(value)
        ? cond({ sql: `0 ${op} ?`, params: [Number(value)] })
        : FALSE
    }
    if (p.op == '!' || (p.op == '~=' && !value)) {
      return cond({
        sql: `exists (select 1 from ${child} where ${corr})`,
        params: [],
      })
    }
    if (p.op == '=' && !value) {
      return cond({
        sql: `not exists (select 1 from ${child} where ${corr})`,
        params: [],
      })
    }
    let op = COUNT_OPS[p.op]
    if (!op || !/^\d+$/.test(value)) {
      throw new Unsupported(
        'a reverse hop',
        `.${name}${p.op}${value} is neither a count nor a child filter`,
      )
    }
    return cond({
      sql: `(select count(*) from ${child} where ${corr}) ${op} ?`,
      params: [Number(value)],
    })
  }
  let back = ctx.v.turn(rest)
  if (
    rest.length && !ctx.v.assoc(rest[0]) &&
    ctx.v.aim((back > 0 ? rest.slice(0, back) : rest).join('.'))
      .some((h) => h.comp == 'entity')
  ) {
    throw new Unsupported(
      'a reverse hop through the spine',
      `.${name}.${rest.join('.')}`,
    )
  }
  if (far) return p.not ? TRUE : FALSE
  // Parents not yet in hand are found from their children: the child rows the
  // filter admits, read once, name them. Asked of each parent instead, the
  // hop reads every parent and every child of each, so `.space&.apps.published`
  // read the whole directory to find the spaces of 22 published apps.
  // Archetypes stay with the outer row: a child's presence tests are its
  // components' own owner sets, which a sparse one drives.
  // A shape's candidates are every owner of its archetypes, so an equality
  // the children are sought by still drives instead of them (`indexedRelation`):
  // tested on each, `.app.space.members_space.member.person=P !trashed` read
  // every live app on the platform for one person's (bug 9e9b3e3e).
  let drives = ctx.shapeCandidates && !ctx.candidates?.keyed &&
    equated(ctx, a, p, rest)
  let semi = !p.not && !ctx.correlated && !ctx.bounded && !ctx.row &&
    (!ctx.candidates || drives) && !ctx.few
  if (ctx.owner && !semi) throw nested()
  let sub: Ctx = {
    ...ctx,
    tables: new Set(),
    // The query's absences are its own rows', never a child's.
    lacks: undefined,
    owner: ctx.d.ownerKey(a.comp),
    spine: computed(ctx.v, a.comp) ? a.comp : undefined,
    // The presence spine is the outer row's; the child is a row of its own.
    present: undefined,
    ...semi
      ? {
        archetypes: undefined,
        candidates: undefined,
        shapeCandidates: undefined,
      }
      : {},
  }
  let filter = p.where ?? { ...p, path: rest, not: undefined }
  let test = clause(sub, filter)
  let inner = render(test, ctx.v)
  if (semi) {
    // A child's reference equality or reference into a set can seek its
    // index even when old statistics say every child points at one entity.
    let prop = filter.kind == 'pred' &&
        filter.path[0] == a.comp && !filter.not && !filter.where &&
        opOf(filter) == '' && literals(filter.value)?.length
      ? filter.path[1]
      : undefined
    let stored = prop && ctx.v.prop(a.comp, prop)
    let seeks = prop && filter.kind == 'pred' &&
      (filter.path.length == 2 ||
        conjunctsOf(test).some((part) =>
          part.t == 'in' && !Array.isArray(part.set) &&
          render(part.e, ctx.v).sql == refKey(ctx, a.comp, prop)
        ))
    let index =
      prop && stored && stored.category == 'ref' && !stored.computed &&
        seeks && !ctx.derived[`${a.comp}.${prop}`] &&
        readsStored(ctx.d, ctx.v, a.comp)
        ? leading(ctx, a.comp, prop)
        : undefined
    let from = index && ctx.d.indexed?.(a.comp, index) || child
    // An owner selection, as an extension's hit list is, so a statement can
    // drive from it (`selection`).
    return among(
      raw(target),
      select({
        cols: [as(raw(refKey(ctx, a.comp, a.prop)), 'id')],
        from: raw(`${from}${joined(joinsOf(sub, a.comp))}`),
        where: inner.sql == '1' ? undefined : raw(inner.sql, inner.params),
      }),
    )
  }
  let rows = exists(select({
    cols: [lit(1)],
    from: storedAs(ctx.v, child) ?? raw(child),
    joins: linked(joinsOf(sub, a.comp)),
    where: raw(
      `${corr}${inner.sql == '1' ? '' : ` and ${inner.sql}`}`,
      inner.params,
    ),
  }))
  return p.not ? not(rows) : rows
}

// The reference walk: `.fork.from->S-7` follows one reference property of one
// component, so the step is that component's own rows read as (owner, referent)
// several. A path of several reference properties composes into one step — the
// hops joined to each other (`.fork.from.entry.session` is `fork` joined to the
// `entry` its `from` names) — so `from` is the first component's owner and `to`
// is the last hop's referent, and one rung of the CTE crosses the whole chain.
// A path that names a relation was an extension's to claim first; a path with a
// hop that is not a reference property is refused, never answered with an empty
// result.
let walk = (ctx: Ctx, c: Walk): Cond => {
  let spelled = `.${c.path.join('.')}`
  let hops: Hop[] = []
  try {
    hops = ctx.v.aim(c.path.join('.'))
  } catch { /* a name this vocabulary does not have: refused below */ }
  let ref = (h: Hop) =>
    h.prop && isRef(ctx.v, h.comp, h.prop) && !computed(ctx.v, h.comp)
  if (ctx.spine || !hops.length || !hops.every(ref)) {
    throw new Unsupported(
      'a walk',
      `${spelled} is neither a relation nor a chain of reference properties`,
    )
  }
  let root = hops[0]
  let from = ctx.d.table(root.comp)
  let to = refKey(ctx, root.comp, root.prop)
  hops.slice(1).forEach((h, i) => {
    let a = `__w${i + 1}`
    from += ` join ${source(ctx, h.comp)} as ${q(a)} on ${
      q(a)
    }."entity" = ${to}`
    to = `${q(a)}.${q(h.prop)}`
  })
  let step = `select ${ctx.d.ownerKey(root.comp)} as "from", ${to} as "to"` +
    ` from ${from}`
  return walked(raw(ctx.d.ownerKey('entity')), c, raw(step))
}

// A presence test the archetype column can answer, or null for every other
// clause. It reads a bare one-name predicate the same way `single()` does, so
// that folding several of them together and compiling them one at a time give
// the same result.
let facetOf = (
  ctx: Ctx,
  c: Clause,
): { comp: string; present: boolean } | null => {
  if (c.kind != 'pred' || c.path.length != 1) return null
  // A value compared with a component is no presence test: `.task=T-1` read
  // as `!task` answered every session beside `.session` (bug 51cb9ceb), where
  // compiled alone it is refused (`valueless`).
  if (c.not || c.where || compares(c) || claims(ctx, 'pred')) return null
  let name = c.path[0]
  if (name == 'kind' || name == 'entity' || ctx.v.assoc(name)) return null
  let op = opOf(c)
  if (op == 'want') return null
  let hop = ctx.v.aim(name, bare(c))[0]
  if (hop.prop || hop.comp == 'entity' || !ctx.v.comp(hop.comp)) return null
  // A computed component is in no archetype: single() answers it.
  if (computed(ctx.v, hop.comp)) return null
  return { comp: hop.comp, present: op == '~' || op == EXISTS }
}

// The presence of the component whose property a `.distinct` or `.tally`
// counts. Every read of a property is NULL on an entity without its component,
// computed and derived reads included (`guarded`), so a row without it has no
// value to count and the aggregate reads the component's owners, never every
// entity: `.order=hot&.tally=task.status` read the box's 6.3 million entities
// in 10 s to count its 14 thousand tasks (bug 5871af2038). The one read left
// out returns a value without its component (`worn: false`).
let heldBy = (ctx: Ctx, agg?: Distinct | Tally): Clause | undefined => {
  let [comp, prop] = agg?.path ?? []
  if (prop == null || ctx.derived[`${comp}.${prop}`]?.worn === false) return
  let has: Clause = { kind: 'pred', path: [comp], op: '!', value: null }
  let facet = facetOf(ctx, has)
  return facet?.present && facet.comp == comp ? has : undefined
}

// The component a clause admits only an entity holding: one it tests the
// presence of, or one a stored property of which it tests as `needs` a row
// for (`.edge.to=<eid>` holds only for an entity with an edge).
let needOf = (ctx: Ctx, c: Clause): string | undefined => {
  if (c.kind != 'pred' || c.not || c.where || c.path.length > 2) return
  let [comp, prop] = c.path
  if (
    comp == 'entity' || !ctx.v.comp(comp) || ctx.v.assoc(comp) ||
    computed(ctx.v, comp) || claims(ctx, 'pred')
  ) return
  let p = prop == null ? undefined : ctx.v.prop(comp, prop)
  if (prop != null && (!p || p.computed || ctx.derived[`${comp}.${prop}`])) {
    return
  }
  return needs(opOf(c), c.value) ? comp : undefined
}

// A component required by every OR arm can drive the page. Walking all
// creation stamps for `.task A|.task B` makes rare matches cost the graph's
// history, even while `.task (A|B)` can start at the tasks.
let requiredOwners = (ctx: Ctx, c: Clause): string[] => {
  if (c.kind == 'and') return c.clauses.flatMap((x) => requiredOwners(ctx, x))
  if (c.kind == 'or') {
    let [first = [], ...rest] = c.clauses.map((x) => requiredOwners(ctx, x))
    return first.filter((comp) => rest.every((arm) => arm.includes(comp)))
  }
  let comp = needOf(ctx, c)
  return comp ? [comp] : []
}

// A request to project a value (`?doc`), which admits every row: what a
// page's rows are and in what order never turns on it.
let wanted = (c: Clause): boolean => c.kind == 'pred' && opOf(c) == 'want'

// Whether a clause is a component's bare presence (`.app`), testing nothing
// its holders hold.
let presenceOnly = (c: Clause): boolean =>
  c.kind == 'pred' && !c.not && !c.where && c.path.length == 1 &&
  c.op == '!' && c.value == null

// Whether no entity a clause admits has a number, as the store tells it
// (`Census.numbered`): a conjunction's where one of its parts', an
// alternation's where each arm's, and a test's where the component it needs
// is one no holder of which has a number.
let unnumbered = (ctx: Ctx, c: Clause): boolean => {
  if (c.kind == 'and') return c.clauses.some((x) => unnumbered(ctx, x))
  if (c.kind == 'or') {
    return c.clauses.length > 0 && c.clauses.every((x) => unnumbered(ctx, x))
  }
  let comp = needOf(ctx, c)
  return comp != null && ctx.numbered?.(comp) === false
}

// The computed components a clause holds only for an entity wearing — what
// decides the spine a query reads (./spine.ts). A conjunction wants what any of
// its parts wants and an alternation what all of them want; `.entity.eid=` naming
// only one backing's entities wants that backing.
let wants = (v: Vocab, tags: Tags, c: Clause): string[] => {
  if (c.kind == 'and') return c.clauses.flatMap((x) => wants(v, tags, x))
  if (c.kind == 'or') {
    let [head = [], ...rest] = c.clauses.map((x) => wants(v, tags, x))
    return head.filter((k) => rest.every((r) => r.includes(k)))
  }
  if (c.kind != 'pred' || c.not || c.where || v.assoc(c.path[0])) return []
  let op = opOf(c)
  if (c.path.join('.') == 'kind') {
    let k = flat(c.value)
    k = v.kinds.includes(k) ? k : k.replace(/s$/, '')
    return op == '' ? (v.kind(k)?.is ?? []).filter((c) => computed(v, c)) : []
  }
  let hop: Hop | undefined
  try {
    hop = v.aim(c.path.join('.'), bare(c))[0]
  } catch {
    return [] // a name that does not route: clause() owns the refusal
  }
  if (!hop || op == 'want') return []
  if (hop.comp == 'entity' && op == '') {
    let set = identity(hop.prop, c.value)
    let eids = set && !set.numbered.length ? set.eids : []
    return Object.keys(tags).filter((k) =>
      eids.length && eids.every((e) => idOf(tags[k], e) != null)
    )
  }
  if (!computed(v, hop.comp)) return []
  return (hop.prop ? needs(op, c.value) : op == '~' || op == EXISTS)
    ? [hop.comp]
    : []
}

// The one backed spine a query reads, or none for the entity table. A query
// that wants two wants entities that wear both, which none do: it reads the
// first, and the other's clauses answer false (`worn`).
let spineOf = (
  v: Vocab,
  backed: Backings,
  tags: Tags,
  cs: Clause[],
): string | undefined =>
  hasComputed(v) || Object.keys(backed).length
    ? cs.flatMap((c) => wants(v, tags, c))[0]
    : undefined

// A filter on a ladder's status (@yaks/vocab's `status` keyword), as the
// presence tests it means: `.effect.status=pending` is `.effect !failed
// !completed`, the entity wearing the component and none of the rungs above
// the status. A status some rung gives is that rung present and every rung
// before it absent; a list of statuses is any of those. Bound that way it is a
// lookup on the archetype index, where the `case` the status reads as
// (./derived.ts `ladders`) is evaluated for every row. Only an equality with
// statuses the ladder gives, on the entity's own component and read through
// the ladder rather than a caller's expression, is rewritten: anything else
// reads the `case`.
let ladderFilters = new WeakMap<
  Vocab,
  WeakMap<Clause, { comp: string; value: string; clause: Clause }>
>()
let rungs = (ctx: Ctx, c: Clause): Clause | null => {
  if (c.kind != 'pred' || c.op != '=' || c.not || c.where) return null
  if (c.path.length != 2 || c.path[1] != 'status') return null
  if (claims(ctx, 'pred') || ctx.v.assoc(c.path[0])) return null
  let hops = ctx.v.aim(c.path.join('.'), bare(c))
  let [hop] = hops
  let l = hops.length == 1 && hop.prop == 'status' &&
    ctx.v.comp(hop.comp)?.ladder
  let key = `${hop.comp}.status`
  if (!l || !worn(ctx, hop.comp)) return null
  if (!readsLadder(ctx, key)) return null
  // Only the vocabulary's expansion is kept. Current query values, database
  // IDs and caller overrides are read anew, including edits to a built AST.
  let value = JSON.stringify(c.value)
  let cached = ladderFilters.get(ctx.v)
  let held = cached?.get(c)
  if (held?.comp == hop.comp && held.value == value) return held.clause
  let said = literals(c.value)
  let given = [...l.rungs.map((r) => r.status), l.default]
  if (!said?.length || said.some((s) => !given.includes(s))) return null
  let arm = (up: number, rung?: string): Clause => ({
    kind: 'and',
    clauses: [
      present(hop.comp),
      ...rung ? [present(rung)] : [],
      ...l.rungs.slice(0, up).map((r) => absent(r.comp)),
    ],
  })
  let arms = said.flatMap((s) => [
    ...l.rungs.flatMap((r, i) => r.status == s ? [arm(i, r.comp)] : []),
    ...s == l.default ? [arm(l.rungs.length)] : [],
  ])
  let out: Clause = arms.length == 1 ? arms[0] : { kind: 'or', clauses: arms }
  if (!cached) ladderFilters.set(ctx.v, cached = new WeakMap())
  cached.set(c, { comp: hop.comp, value, clause: out })
  return out
}

// A conjunction of presence tests is one lookup on the archetype column.
// Compiled one clause at a time, what `.kind=memory` expands to — the kind
// present and every earlier kind absent — bound its own list of archetype ids
// per test: kinds × archetypes parameters, past both SQLite's limit on bound
// variables and V8's argument limit for a spread (`task list memory yaks`,
// T-37437). Compiled together it binds at most one id per archetype. A status
// filter on a ladder joins in as the presence tests it means (`rungs`).
// AND boundaries do not change scope. A caller can wrap an already-built
// query in another conjunction, so expose its siblings before carrying an
// entity address into every disjunction below it.
let flattened = (clauses: Clause[]): Clause[] =>
  clauses.some((c) => c.kind == 'and')
    ? clauses.flatMap((c) => c.kind == 'and' ? flattened(c.clauses) : [c])
    : clauses

// Canonical candidates and mandatory identity operands name the outer owners.
// An OR arm alone does not bound its siblings; references keep their own scope.
let owners = (
  ctx: Ctx,
  clauses: Clause[],
): (Identity & { clause?: Pred }) | undefined => {
  if (ctx.eids) return { eids: [...ctx.eids], numbered: [], clause: ctx.rooted }
  if (ctx.spine || claims(ctx, 'pred')) return
  for (let c of flattened(clauses)) {
    if (
      c.kind != 'pred' || c.not || c.where ||
      c.path.join('.') != 'entity.eid' || opOf(c) != ''
    ) continue
    let set = identity('eid', c.value, ctx.exactIds)
    if (set) return { ...set, clause: c }
  }
}

// A mandatory clause an extension compiles to a few owners in hand
// (./extend.ts `Extension.few`): `.near` names its nearest eight, and a ranked
// page of words its page, which the statement reads by key. Beside
// `(!entry|.created.by.person)` the box's graph otherwise selected every owner
// either arm admits, millions, to find the few among them: 7 s warm on a copy
// of it for `.near`, 4.2 s for a page of four words.
let named = (ctx: Ctx, ast: And): boolean => {
  let few = ctx.ext.map((e) => e.few?.(ast) ?? [])
  return flattened(ast.clauses).some((c) =>
    ctx.ext.some((e, i) => e.compile[c.kind] && few[i].includes(c.kind)) ||
    stepwise(ctx, c)
  )
}

// A walk this binder compiles along references from its target, its hops
// capped, reaches a row a hop: `.app.space[<=1]<-A` is the space app A is in.
let stepwise = (ctx: Ctx, c: Clause): boolean =>
  c.kind == 'walk' && c.dir == '<-' && c.depth != null && !claims(ctx, 'walk')

// A read of what points at one entity or several (`.refs=X`, or an OR of them).
let backlinked = (c: Clause): boolean =>
  c.kind == 'refs' && c.op == '=' && !!c.value ||
  c.kind == 'or' && c.clauses.every(backlinked)

// The archetypes a shape of absences alone leaves out: those wearing any of
// them. Undefined for a shape that also needs a component.
let leftOut = (ctx: Ctx, p: Presence): number[] | undefined => {
  if (p.all?.length || !p.none?.length) return
  let lists = p.none.map((comp) => ctx.archetypes!({ all: [comp] }))
  if (lists.every((ids) => ids != null)) return [...new Set(lists.flat())]
}

// A mandatory value filter on a stored property narrows the outer rows before
// any derived one is read (`.session.operator=true` leaves 876 of 18,503
// sessions), so a derived equality beside it tests each of those rows rather
// than selecting every owner in the store. So does one reached along stored
// references (`.app.space.space.slug=ada`): the owners referring to what
// the value names.
let narrowed = (ctx: Ctx, clauses: Clause[]): boolean =>
  flattened(clauses).some((c) => {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length < 2 ||
      c.path.length % 2 || blank(c.value) ||
      !['', '<', '<=', '>', '>='].includes(opOf(c))
    ) return false
    let stored = (comp: string, prop: string) =>
      comp != 'entity' && !computed(ctx.v, comp) &&
      !ctx.v.prop(comp, prop)?.computed && !ctx.derived[`${comp}.${prop}`] &&
      !!ctx.v.prop(comp, prop)
    for (let at = 0; at < c.path.length; at += 2) {
      let [comp, prop] = c.path.slice(at, at + 2)
      let last = at + 2 == c.path.length
      if (!stored(comp, prop) || !last && ctx.v.prop(comp, prop)?.ref == null) {
        return false
      }
    }
    return true
  })

// A mandatory derived equality on values its property names few
// (`DerivedProp.few`): `.session.status=pending,running,queued` is the 35 of
// 21,607 sessions not ended, where `.entries.using|.entries.ask` beside it
// reads 750,000 entries to name 11,700 of them.
let few = (ctx: Ctx, clauses: Clause[]): Pred | undefined =>
  flattened(clauses).find((c): c is Pred => {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
      opOf(c) != ''
    ) return false
    let values = literals(c.value)
    let named = ctx.derived[c.path.join('.')]?.few
    return !!named && !!values?.length &&
      values.every((v) => named.includes(v))
  })

// A stored reference presence test needs only its owner's key. Its root
// lookup and every following hop remain scoped inside the compiled condition.
// So does a reverse association's presence, absence or count, one index search
// of the child's reference column: `.call .execution !results` tested each of
// the box's 514,000 claimed calls for visibility before the 447 without a
// result were kept, 10 s on a cold page cache (T-165505).
let keyTest = (ctx: Ctx, c: Clause): boolean => {
  if (c.kind != 'pred' || c.not || c.where) return false
  if (c.path.length == 1 && ctx.v.assoc(c.path[0])) return true
  if (c.path.length < 3) return false
  let hops = aimed(ctx, c)
  return !!hops && !hops.at(-1)!.prop && hops[0].comp != 'entity' &&
    ['', EXISTS].includes(opOf(c)) &&
    hops.slice(0, -1).every((h) =>
      !computed(ctx.v, h.comp) && !ctx.v.prop(h.comp, h.prop)?.computed &&
      !ctx.derived[`${h.comp}.${h.prop}`]
    )
}

// An unmasked owner's local presence policy can be proved by its shape.
// Reference reads still use their scoped relations, never this owner proof.
let allowed = (ctx: Ctx): Presence | undefined => {
  let scope = ctx.visibility?.entity
  if (
    !scope || ctx.owner || ctx.correlated ||
    ctx.d.admitted != '"entity"' ||
    Object.keys(ctx.visibility?.components ?? {}).length
  ) return
  let clauses = flattened(
    (typeof scope == 'string' ? parse(scope) : scope).clauses,
  )
  if (
    !clauses.length ||
    clauses.some((c) =>
      c.kind != 'pred' || !['', EXISTS].includes(opOf(c)) || !blank(c.value)
    )
  ) return
  let facets = [...clauses, absent('tombstone')].map((c) => facetOf(ctx, c))
  if (facets.some((f) => !f || ctx.backed[f.comp])) return
  return {
    all: facets.flatMap((f) => f?.present ? [f.comp] : []),
    none: facets.flatMap((f) => f && !f.present ? [f.comp] : []),
  }
}

// A classified owner range can test its complete Boolean shape once.
// Include mandatory facets before unioning alternatives, so an absent leaf
// never embeds the unrelated catalog. Declined catalogs keep the
// ordinary component selections.
let shapeOr = (
  ctx: Ctx,
  siblings: Clause[],
  scopes: Clause[],
): Map<Clause, Cond> => {
  let out = new Map<Clause, Cond>()
  let facet = (c: Clause) => {
    if (
      c.kind != 'pred' || !['', EXISTS].includes(opOf(c)) || !blank(c.value)
    ) return null
    let f = facetOf(ctx, c)
    return f && !ctx.backed[f.comp] ? f : null
  }
  let indexedOwner = !ctx.bounded && !ctx.owner && !ctx.correlated &&
    !ctx.spine && !Object.keys(ctx.visibility?.components ?? {}).length &&
    !claims(ctx, 'pred') && ctx.d.indexed &&
    siblings.some((c) =>
      c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
      c.path[0] != 'entity' && opOf(c) == '' && c.value != null &&
      !computed(ctx.v, c.path[0]) && !ctx.backed[c.path[0]] &&
      !ctx.v.prop(c.path[0], c.path[1])?.computed &&
      !ctx.derived[c.path.join('.')] &&
      indexFor(ctx, c.path[0], c.path[1], siblings, pointsAt(ctx, c))
    )
  if (
    indexedOwner && ctx.archetypes && !ctx.archetypes.pending && ctx.d.archetype
  ) {
    let required = [...siblings, ...scopes].flatMap((c) => {
      let f = facet(c)
      return f ? [f] : []
    })
    for (let c of siblings) {
      if (c.kind != 'or') continue
      let arms = c.clauses.map((arm) => flattened([arm]).map(facet))
      if (arms.some((arm) => arm.some((f) => !f))) continue
      let sets = arms.map((arm) => {
        let facets = [...required, ...arm.flatMap((f) => f ? [f] : [])]
        return ctx.archetypes!(living(ctx, {
          all: facets.filter((f) => f.present).map((f) => f.comp),
          none: facets.filter((f) => !f.present).map((f) => f.comp),
        }))
      })
      if (sets.some((ids) => !ids)) continue
      let ids = [...new Set(sets.flatMap((ids) => ids ?? []))]
      out.set(
        c,
        ids.length ? cond(ctx.d.among(ctx.d.archetype(ctx.owner), ids)) : FALSE,
      )
    }
  }
  return out
}

// Equalities of one stored reference share one indexed read. Keeping them
// as an OR builds a union of whole histories before a text hit can test the
// reference on its own row. The query is rewritten once, before any of it is
// planned: a list only some steps saw drove its statement from the whole
// component in order, with no index seeking the list (T-7543).
let referenceLists = (ctx: Ctx, cs: Clause[]): Clause[] => {
  let out = cs.map((c) => {
    if (c.kind != 'and' && c.kind != 'or') return c
    let clauses = referenceLists(ctx, c.clauses)
    return referenceList(
      ctx,
      clauses == c.clauses ? c : { ...c, clauses } as Clause,
    )
  })
  return out.every((c, i) => c == cs[i]) ? cs : out
}

let referenceList = (ctx: Ctx, c: Clause): Clause => {
  if (c.kind != 'or' || claims(ctx, 'pred')) return c
  let [first] = c.clauses
  let same = (p: Clause): p is Pred & { value: Value } =>
    p.kind == 'pred' && first?.kind == 'pred' && !p.not && !p.where &&
    p.op == '=' && p.path.join('.') == first.path.join('.') &&
    p.value?.kind == 'scalar' && !!p.value.raw
  if (!same(first) || !c.clauses.every(same) || first.path.length != 2) return c
  let [comp, prop] = first.path
  let p = ctx.v.prop(comp, prop)
  if (
    p?.category != 'ref' || p.computed || computed(ctx.v, comp) ||
    ctx.derived[first.path.join('.')] || ctx.backed[comp]
  ) return c
  return {
    ...first,
    value: { kind: 'list', items: c.clauses.map((p) => p.value) },
  }
}

let conjuncts = (ctx: Ctx, clauses: Clause[]): Cond[] => {
  let all: string[] = []
  let none: string[] = []
  let rest: Clause[] = []
  // Conjoined reference presence/absence tests must share one owning-set
  // selection. Separate sets scan the broad presence index before the narrow
  // NULL reference can seek its index (guest attribution on every alarm).
  let grouped = new Map<
    string,
    { clause: Pred; sql: string; required: boolean }[]
  >()
  let siblings = flattened(clauses)
  for (let c of siblings) {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
      claims(ctx, 'pred')
    ) continue
    let [comp, prop] = c.path, op = opOf(c)
    let p = ctx.v.prop(comp, prop)
    if (
      comp == 'entity' || p?.category != 'ref' || p.computed ||
      ctx.visibility?.entity ||
      ctx.derived[`${comp}.${prop}`] || !ctx.d.refCol ||
      !(op == EXISTS || op == '' && c.value == null)
    ) continue
    let entries = grouped.get(comp) ?? []
    entries.push({
      clause: c,
      sql: `${ctx.d.refCol(comp, prop)} is ${op == EXISTS ? 'not ' : ''}null`,
      required: op == EXISTS,
    })
    grouped.set(comp, entries)
  }
  let narrow: Cond[] = []
  let narrowed: string[] = []
  for (let [comp, entries] of grouped) {
    if (entries.length < 2 || !entries.some((e) => e.required)) continue
    let selected = new Set(entries.map((e) => e.clause))
    siblings = siblings.filter((c) => !selected.has(c as Pred))
    narrow.push(owned(ctx, comp, entries.map((e) => e.sql).join(' and ')))
    narrowed.push(comp)
  }
  // Value tests imply component presence too. Only disjunctions need this
  // explicit sibling: direct predicates already narrow their own selection.
  let scopes = siblings.some((c) => c.kind == 'or')
    ? siblings.flatMap((c): Clause[] => implied(ctx, c).map(present))
    : []
  let shapes = shapeOr(ctx, siblings, scopes)
  let cs = addressed(ctx, [...siblings, ...scopes], shapes).flatMap((c) => {
    let x = rungs(ctx, c)
    return x?.kind == 'and' ? x.clauses : [x ?? c]
  })
  // A component the reader sees only some rows of is tested row by row: its
  // stored shape says what is held, not what this reader may see. The rest
  // still select their owners by shape.
  let masked = (comp: string) => !!ctx.archetypes?.masked?.has(comp)
  for (let c of cs) {
    let f = facetOf(ctx, c)
    if (!f || masked(f.comp)) rest.push(c)
    else (f.present ? all : none).push(f.comp)
  }
  // The archetypes a shape names are only those wearing what a value test
  // beside it needs. A page's screen of the platform's own components is
  // otherwise every archetype the store holds, and the list is read whole each
  // time the statement runs.
  let wearing = [...narrowed, ...rest.flatMap((c) => implied(ctx, c))]
    .filter((comp) => facetOf(ctx, present(comp)))
  // An OR with an indexed value test in an arm must retain its own candidate
  // path rather than enumerating every owner of an eligible shape.
  let valued = (c: Clause): boolean =>
    c.kind == 'and' || c.kind == 'or'
      ? c.clauses.some(valued)
      : c.kind == 'pred' && !c.not && needs(opOf(c), c.value) &&
        opOf(c) != EXISTS
  let indexed = siblings.some((c) => c.kind == 'or' && valued(c))
  // Keep a screen and its arms on keyed probes: a held catalog is still
  // unbounded in the number of unrelated shapes its absences would embed.
  // Do not fork an unscreened OR's context: its arms publish the candidate
  // driver there. Losing it leaves an IN test that can scan shared history.
  if (indexed && none.length && ctx.archetypes) {
    ctx = { ...ctx, archetypes: undefined }
  }
  // A lifecycle absence can discard most of a required component's history,
  // whether its presence is explicit or implied by a value test. Load even a
  // cold catalog instead of probing every historical owner.
  let pending = all.length + wearing.length > 0 && none.length > 0
  let gated = (!ctx.present || ctx.archetypes?.held || pending) &&
    (all.length + none.length > 1 || none.length > 0 && wearing.length > 0)
  let shape = gated && !indexed
    ? byArchetype(ctx, { all: [...new Set([...all, ...wearing])], none })
    : null
  // Presence plus absence selects the still-pending owners, not all the
  // historical rows of the presence component. A proved presence policy can
  // admit those owners too; every other policy retains its scoped spine.
  // A paged seek is narrower still: the newest of a session's entries
  // wearing the shape is read from that session's index, not chosen among
  // every owner the shape has in the graph.
  //
  // Absences alone are a shape too, read the same way when its archetypes
  // are few enough to merge in id order (SPREAD). Tested as a filter on the
  // entity spine, a page walked every entity newest first: Mossvale's
  // `!character` beside the platform's screen read 236,947 rows of its
  // store's 78,292, whose newest two weeks were all platform rows, to answer
  // 50 (bug 766b671e).
  let absences = !!shape && !ctx.present && !all.length && !wearing.length &&
    !ctx.owner && !ctx.correlated && !ctx.v.prop('entity', 'num') &&
    (ctx.archetypes?.({ all: [], none })?.length ?? Infinity) <= SPREAD
  if (
    shape && (ctx.present || absences) && none.length && !ctx.bounded &&
    !ctx.spine &&
    !ctx.candidates && !shapes.size && ctx.d.archetypeSource && !ctx.paged &&
    !ctx.archetypes?.pending
  ) {
    let policy = allowed(ctx)
    let admitting = policy && {
      all: [...new Set([...all, ...wearing, ...policy.all ?? []])],
      none: [...new Set([...none, ...policy.none ?? []])],
    }
    let admitted = admitting && byArchetype(ctx, admitting)
    if (admitted) shape = admitted
    // A substring test whose index finds few owners names the candidates
    // itself: they are sought by key and their shape tested, rather than every
    // owner of the shape read from the archetype index, sorted and joined to
    // the reader's visibility before the few are picked out of them. On the
    // box's transcripts, `.content.body~=T-150783 .entry !result !notice`
    // walked 193,696 entries for 116 owners.
    //
    // Owners too many to drive the read are tested in the shape's walk, before
    // any of its rows is sought (`+` keeps them from driving it): a phrase of
    // common words (`.content.body~="is in it is on the" .entry !result
    // !notice`) has 121,557 owners, 18,151 of them in the shape's 204,764,
    // and the walk sought the entity and content of every one of the 204,764
    // to learn so: 14.5 s on a cold copy of the box, 7.0 s testing them first.
    let grammed = rest.map((c) =>
      c.kind == 'pred' && !c.not ? grams(ctx, c) : undefined
    ).filter((f) => f?.owners)
    let found = grammed.find((f) => f!.few) ?? grammed[0]
    let few = found?.few ? found.owners : undefined
    let reading = (where: Frag): Frag => {
      let w = found?.owners
        ? render(
          and(
            among(raw(few ? '"entity"."id"' : '+"entity"."id"'), found.owners),
            raw(where.sql, where.params),
          ),
          ctx.v,
        )
        : where
      return {
        sql: `select "entity".${admitted ? '*' : '"id"'} from ${
          ctx.d.archetypeSource!(ctx.v, !!few)
        } where ${w.sql}`,
        params: w.params,
      }
    }
    // An index of the archetype alone keeps each archetype's owners in id
    // order, the order a page of them is read in. One that keys the number
    // too (@yaks/id) keeps them in the number's.
    let ids = ctx.v.prop('entity', 'num') ? undefined : ctx.archetypes!(
      admitting && admitted
        ? admitting
        : living(ctx, { all: [...new Set([...all, ...wearing])], none }),
    )
    let key = ctx.d.archetype!(ctx.owner)
    ctx.shapeCandidates = true
    ctx.candidates = {
      ...reading(render(shape, ctx.v)),
      test: shape,
      whole: !!admitted,
      keyed: !!few,
      // Each arm would list the owners again; the shape's owners among them
      // are few enough to sort.
      arms: !found && ids && ids.length > 1 &&
          ids.length <= (absences ? SPREAD : MERGED)
        ? ids.map((id) => reading({ sql: `${key} = ?`, params: [id] }))
        : undefined,
    }
  }
  // When one disjunction has a short list of text hits, test sibling
  // disjunctions on those rows. Building each as its own candidate set can
  // read whole session histories before intersecting them with the hits.
  let needles = !ctx.candidates && !ctx.owner && !ctx.row && !ctx.spine &&
      !ctx.correlated && !ctx.bounded && !claims(ctx, 'pred') &&
      rest.filter((c) => c.kind == 'or').length > 1
    ? rest.find((c) =>
      c.kind == 'or' && !shapes.has(c) &&
      c.clauses.every((p) =>
        p.kind == 'pred' && !p.not && !p.where && !!gram(ctx, p)
      )
    )
    : undefined
  let hits = needles && clause(ctx, needles)
  let keyed = hits && ctx.candidates ? { ...ctx, row: true } : ctx
  // A disjunction of presences selects its owners from their own tables. A
  // disjunction beside it with a substring test few owners cannot answer is
  // tested on those owners: gathered as candidates of its own, it read every
  // text in the store that may hold the needle, and `(.memory|.persona|.skill)
  // &(.doc.body~=a|.content.body~=a)` read 599 MB in 11 s for a page of the
  // box's 5,414 owners (bug 93b4a42b). Where the presences hold most of the
  // texts, testing their owners costs about a quarter more than gathering, so
  // a component of more than MANY keeps the gathered road.
  let broad = keyed == ctx && !ctx.candidates && !claims(ctx, 'pred')
    ? rest.filter((c) =>
      c.kind == 'or' && !shapes.has(c) && c.clauses.some((p) => spread(ctx, p))
    )
    : []
  let worn = broad.length
    ? rest.find((c) =>
      c.kind == 'or' && !shapes.has(c) &&
      c.clauses.every((p) => {
        let f = facetOf(ctx, p)
        return !!f?.present && ctx.crowded?.(f.comp, MANY) !== true
      })
    )
    : undefined
  let owning = worn && clause(ctx, worn)
  let tested = owning && selection(ctx, owning) ? { ...ctx, row: true } : keyed
  // A disjunction can provide candidates even when no component is required.
  let conditions = new Map(rest.map((c) => [
    c,
    c == needles && hits
      ? hits
      : c == worn && owning
      ? owning
      : shapes.get(c) ?? clause(broad.includes(c) ? tested : keyed, c),
  ]))
  // These reference tests read only a candidate's own key. Filter it before
  // the scoped spine checks visibility, retaining that outer intersection.
  if (
    ctx.shapeCandidates && ctx.candidates && !claims(ctx, 'pred') &&
    rest.every((c) => c.kind != 'or')
  ) {
    for (let c of rest.filter((c) => keyTest(ctx, c))) {
      let condition = conditions.get(c)!
      let test = render(condition, ctx.v)
      ctx.candidates.sql += ` and (${test.sql})`
      ctx.candidates.params.push(...test.params)
      // An indexed predicate may drive instead of these candidates. Keep the
      // condition until the chosen source proves it through holding().
      ctx.candidates.test = and(ctx.candidates.test, condition)
    }
  }
  if (!shape) {
    // A mandatory value predicate already selects owners wearing its
    // component. Reading that component's whole owning set again can scan
    // all its history beside an indexed value lookup. Absence tests and
    // components implied only by one OR arm still need their own condition.
    let required = new Set(wearing)
    // Beside an indexed value test the shape above is not taken, but the
    // absences still join into one set: each `!x` alone would carry the whole
    // catalog again, a statement that grows with archetypes times absences
    // until the engine refuses its program.
    let absent = gated && indexed && none.length > 1
      ? byArchetype(ctx, { all: [], none })
      : null
    // An owner selection or indexed path already supplies the keys for a lone
    // presence test. A cold sidebar finds its spaces from indexed seats, and
    // a named route finds the home app through its space. Probe the component
    // on the rows that selection reads.
    let keyed = all.length == 1 && !none.length && ctx.archetypes &&
      !ctx.archetypes.held && [...conditions].some(([c, condition]) => {
        if (conjunctsOf(condition).some((test) => selection(ctx, test))) {
          return true
        }
        if (!ctx.d.indexed || c.kind != 'pred' || opOf(c) != '') return false
        let root = pathSeek(ctx, c)?.[0]
        return !!root?.prop && !!leading(ctx, root.comp, root.prop)
      })
    let facets = keyed ? { ...ctx, archetypes: undefined, narrowed: true } : ctx
    return [
      ...narrow,
      ...absent ? [absent] : [],
      ...cs.filter((c) => {
        let f = facetOf(ctx, c)
        return !f || masked(f.comp) ||
          (f.present ? !required.has(f.comp) : !absent)
      }).map((c) => conditions.get(c) ?? clause(facets, c)),
    ]
  }
  return [...narrow, shape, ...conditions.values()]
}

// The component whose row a value test needs, if it needs one.
let implied = (ctx: Ctx, c: Clause): string[] => {
  if (c.kind != 'pred' || c.not || c.where || c.path.length != 2) return []
  let [comp, prop] = c.path
  return comp != 'entity' && ctx.v.prop(comp, prop) &&
      ctx.derived[`${comp}.${prop}`]?.worn !== false &&
      needs(opOf(c), c.value)
    ? [comp]
    : []
}

// An OR's indexed arms are selected before the outer WHERE is applied. Carry
// its required components and exact entity addresses into each arm: applying
// the narrowing only outside a UNION still scans every entity inside it.
// Correlated alternatives filter the same row as the outer WHERE, which
// already applies those predicates once.
let addressed = (
  ctx: Ctx,
  cs: Clause[],
  shapes: Map<Clause, Cond>,
): Clause[] => {
  if (ctx.row || ctx.correlated) return cs
  let scope = cs.filter((c): c is Pred =>
    c.kind == 'pred' && !c.not && !c.where && !claims(ctx, 'pred') &&
    (c.path.join('.') == 'entity.eid' && c.op == '=' && c.value != null ||
      c.path.length == 1 && c.op == '!' ||
      c.path.length == 2 && needs(opOf(c), c.value) && carried(ctx, c))
  )
  return scope.length
    ? cs.map((c) =>
      c.kind == 'or' && !shapes.has(c)
        ? {
          ...c,
          clauses: c.clauses.map((alt): And => ({
            kind: 'and',
            clauses: [...scope, alt],
          })),
        }
        : c
    )
    : cs
}

// Whether a value test narrows an arm it is carried into. A derived property
// is a program of its own, not a seek: each arm would write and run it again,
// and `.session.status=… (.entries.using|.entries.ask)` held three copies of
// the status rule, 15 ms to prepare and seconds to run over the box's graph.
// A ladder's status is presence and absence, which the arms are given anyway.
let carried = (ctx: Ctx, c: Pred): boolean => {
  let key = c.path.join('.')
  return !ctx.derived[key] || readsLadder(ctx, key)
}

// Whether `key` is read through the vocabulary's ladder (./derived.ts
// `ladders`), however a file lacking some of its rungs reads them
// (./absent.ts), rather than through a caller's own expression.
let readsLadder = (ctx: Ctx, key: string): boolean =>
  !!ctx.derived[key] && declared(ctx.derived[key]) === ladders(ctx.v)[key]

// The other bundles of a batch as a condition on this row (@yaks/query
// batch.ts): each is a statement of its own giving its slots as columns, they
// are joined on the names they share, and this row's slots are sought among
// what is left. Each reads through this statement's dialect, so a scope hides
// from the join what it hides from the answer.
//
// A name every slot of which holds an entity is compared by integer id, any
// other by its value. Under an entity scope a reference's id still names a
// target the reader may not see, so ids are compared only where one slot is an
// entity the scope admitted; two references are compared by the eid the scope
// lets them read, which for a hidden target is nothing.
let batched = (ctx: Ctx, c: Joining): Cond => {
  if (ctx.owner || ctx.spine) {
    throw new Unsupported('a batch joined through this row')
  }
  let itself = (path: string[]) => path.join('.') == 'entity.eid'
  let scoped = !!ctx.visibility?.entity
  let rooted = new Set(
    [c, ...c.with].flatMap((p) => p.slots).filter((s) => itself(s.path))
      .map((s) => s.name),
  )
  let mine = new Map(c.slots.map(({ path }) => {
    let at = path.join('.')
    return [
      at,
      itself(path)
        ? { expr: `"entity"."eid"`, key: ctx.d.ownerKey('entity') }
        : resolveField(ctx, at, undefined, true),
    ] as const
  }))
  let parts = c.with.map((p) => joinedPart(ctx, p))
  let all = [
    ...c.slots.map((s) => ({ ...s, field: mine.get(s.path.join('.'))! })),
    ...parts.flatMap((p) => p.slots),
  ]
  let byId = (name: string) =>
    (!scoped || rooted.has(name)) &&
    all.every((s) => s.name != name || s.field.key != null)
  let read = (s: { name: string; field: Pick<Field, 'expr' | 'key'> }) =>
    raw(byId(s.name) ? s.field.key! : s.field.expr)
  // One value for each name of this row, any other slot of it equal to that.
  let own = new Map<string, Cond>(), same: Cond[] = []
  for (let s of all.slice(0, c.slots.length)) {
    let at = own.get(s.name)
    if (at) same.push(eq(at, read(s)))
    else own.set(s.name, read(s))
  }
  if (!parts.length) return and(...same)
  // What the others leave of the values `held` gives its names. Bundles that
  // share only held names say nothing of each other, so each group is sought
  // on its own: joined, a session's asks were paired with each of its texts,
  // 772 s of one read lane (bug 22f2aaed). Where one bundle of a group has
  // every held name the group reads, the rest are sought from its rows the
  // same way; a group no bundle covers is joined whole.
  //
  // A crowded bundle (`crowdedRef`) is asked of each entity it points at,
  // through its reference's index, once that entity is in hand: beside the row
  // itself, or beside the bundle that is the entity (`keyed`). Read as a set,
  // a few forked sessions' asks and texts were every ask and text of the
  // graph, 3.2 million rows and 47 s (bug c2e729e7). Asked of the entity and
  // never of another row that names it, each is looked up once.
  let n = 0
  let pointing = new Map(
    parts.flatMap((p) => {
      let ref = crowdedRef(ctx, p.query, p.slots)
      return ref && byId(ref.name) ? [[p, ref] as const] : []
    }),
  )
  let keys = (slots: Joined['slots']) =>
    new Set(slots.filter((s) => itself(s.path)).map((s) => s.name))
  let left = (
    held: Map<string, Cond>,
    bundles: typeof parts,
    keyed: Set<string>,
  ): Cond[] => {
    let asked = bundles.filter((p) => keyed.has(pointing.get(p)?.name ?? ''))
    let others = bundles.filter((p) => !asked.includes(p))
    let waits = others.filter((p) =>
      others.some((o) => o != p && keys(o.slots).has(pointing.get(p)?.name!))
    )
    let groups = apiece(others.filter((p) => !waits.includes(p)), held)
      .map((group) => ({ group, waits: [] as typeof parts }))
    for (let p of waits) {
      let { name } = pointing.get(p)!
      let home = groups.find(({ group }) =>
        group.some((o) => keys(o.slots).has(name))
      )
      if (home) home.waits.push(p)
      else groups.push({ group: [p], waits: [] })
    }
    let pointers = asked.map((p) => {
      let { name, comp, prop } = pointing.get(p)!
      return reverse(
        { ...ctx, correlated: true, archetypes: undefined },
        comp,
        { comp, prop } as Assoc,
        { kind: 'pred', path: [comp], op: '!', value: null, where: p.query },
        render(held.get(name)!, ctx.v).sql,
      )
    })
    return [
      ...pointers,
      ...groups.flatMap(({ group, waits }) => {
        let uses = (p: typeof parts[number], name: string) =>
          p.slots.some((s) => s.name == name)
        let names = [...held.keys()].filter((h) =>
          group.some((p) => uses(p, h))
        )
        let cover = group.find((p) => names.every((h) => uses(p, h)))
        // Only a covered group is sought from one bundle's rows.
        let apart = cover ? [] : waits.flatMap((p) => left(held, [p], keyed))
        let first = new Map<string, Cond>(), on: Cond[] = []
        let picked = cover ? [cover] : group
        let tables = picked.map((p) => {
          let as_ = `__b${n++}`
          let cols = p.slots.map((s, k) => {
            let here = col(`s${k}`, as_), at = first.get(s.name)
            if (at) on.push(eq(at, here))
            else first.set(s.name, here)
            return as(read(s), `s${k}`)
          })
          // Only which values a bundle holds matters when several are joined: a
          // session's asks and its contents would be paired row by row (T-11746).
          let distinct = picked.length > 1 &&
            !p.slots.some((s) => itself(s.path))
          return from(
            select({
              ...p.select,
              cols,
              order: [],
              ...distinct && { distinct },
            }),
            as_,
          )
        })
        if (cover) {
          let rest = [...group.filter((p) => p != cover), ...waits]
          on.push(...left(first, rest, keys(cover.slots)))
        }
        let sought = names.map((h) => held.get(h)!)
        return [
          ...apart,
          among(
            sought.length == 1
              ? sought[0]
              : raw(`(${sought.map((e) => inline(e, ctx.v)).join(', ')})`),
            select({
              cols: names.map((h) => first.get(h)!),
              from: tables,
              where: and(...on),
            }),
          ),
        ]
      }),
    ]
  }
  return and(...same, ...left(own, parts, keys(c.slots)))
}

// The rows a batch's join leaves this bundle, read through the index of the
// stored reference it names them by: the entries of a few sessions, where the
// bundle read alone is every ask of the graph (bug c2e729e7).
let joinSeek = (ctx: Ctx, c: Joining): Root | undefined => {
  if (
    !c.with.length || ctx.correlated || ctx.owner || ctx.bounded || ctx.row ||
    ctx.walk || ctx.few
  ) return
  let test: Cond[] | undefined
  for (let { path: [comp, prop, ...far] } of c.slots) {
    if (
      !prop || far.length || comp == 'entity' || !isRef(ctx.v, comp, prop) ||
      ctx.v.prop(comp, prop)?.computed || computed(ctx.v, comp) ||
      ctx.derived[`${comp}.${prop}`] ||
      !ctx.d.scoped && !readsStored(ctx.d, ctx.v, comp)
    ) continue
    let index = leading(ctx, comp, prop)
    let src = index && ctx.d.indexed?.(comp, index)
    if (!src) continue
    test ??= conjunctsOf(batched({ ...ctx, tables: new Set() }, c))
    let key = refKey(ctx, comp, prop)
    let sets = test.filter((t) => t.t == 'in' && render(t.e, ctx.v).sql == key)
    if (!sets.length) continue
    return {
      comp,
      index,
      seek: () =>
        select({
          cols: [as(raw(ctx.d.ownerKey(comp)), 'id')],
          from: raw(src),
          where: and(...sets),
        }),
    }
  }
}

// The reference a bundle points through, where the bundle asks only which
// components its rows wear, every one of them worn by more than a few (`WORN`):
// nothing narrows such a bundle but the entity it points at.
let crowdedRef = (ctx: Ctx, query: And, slots: Joined['slots']) => {
  if (ctx.visibility || slots.length != 1) return
  let [{ name, path: [comp, prop, ...far] }] = slots
  if (
    !prop || far.length || comp == 'entity' || !isRef(ctx.v, comp, prop) ||
    ctx.v.prop(comp, prop)?.computed || ctx.derived[`${comp}.${prop}`] ||
    lands(ctx.v, comp, prop) || !leading(ctx, comp, prop) ||
    !readsStored(ctx.d, ctx.v, comp)
  ) return
  let only = query.clauses.every((c) =>
    facetOf(ctx, c)?.present ||
    c.kind == 'pred' && !c.not && !c.where && opOf(c) == EXISTS &&
      c.path.join('.') == `${comp}.${prop}`
  )
  let worn = new Set([
    comp,
    ...query.clauses.flatMap((c) => needOf(ctx, c) ?? []),
  ])
  return only && [...worn].every((c) => ctx.crowded?.(c, WORN))
    ? { name, comp, prop }
    : undefined
}

// Bundles in groups that share, directly or through one another, a name
// `held` does not give a value.
let apiece = <P extends { slots: { name: string }[] }>(
  parts: P[],
  held: ReadonlyMap<string, unknown>,
): P[][] => {
  let groups: P[][] = []
  for (let p of parts) {
    let free = new Set(
      p.slots.map((s) => s.name).filter((name) => !held.has(name)),
    )
    let near = groups.filter((g) =>
      g.some((o) => o.slots.some((s) => free.has(s.name)))
    )
    groups = [...groups.filter((g) => !near.includes(g)), [...near.flat(), p]]
  }
  return groups
}

// One other bundle: its statement, and each of its slots as it reads there.
let joinedPart = (ctx: Ctx, { query, slots }: Joined) => {
  let fields = new Map<string, Field>()
  let select = prepared(
    query,
    ctx.v,
    {
      absent: ctx.absent,
      schema: ctx.schema,
      compounds: ctx.compounds,
      backed: ctx.backed,
      tags: ctx.tags,
      derived: ctx.derived,
      now: ctx.now,
      archetypes: ctx.archetypes,
      extend: ctx.ext.map(({ begin: _, ...rest }) => rest),
      unordered: true,
    },
    ctx.d,
    slots.map((s) => s.path.join('.')),
    undefined,
    // What the store counts of itself chooses a bundle's plan as it does the
    // row's own.
    {
      archetypes: ctx.archetypes,
      extend: ctx.ext.map(({ begin: _, ...rest }) => rest),
      crowded: ctx.crowded,
      rarest: ctx.rarest,
    },
    fields,
  ).lower()
  return {
    query,
    select,
    slots: slots.map((s) => {
      let path = s.path.join('.'), field = fields.get(path)!
      return {
        ...s,
        field: path == 'entity.eid'
          ? { ...field, key: ctx.d.ownerKey('entity') }
          : field,
      }
    }),
  }
}

// One filter clause compiled to a condition. Directives are removed before this
// runs.
let clause = (ctx: Ctx, c: Clause): Cond => {
  if (
    ctx.owner && (c.kind == 'refs' || c.kind == 'walk' ||
      c.kind == 'pred' && c.path[0] == 'kind')
  ) {
    throw new Unsupported('a reverse child clause through the spine')
  }
  let ext = extended(ctx, c)
  if (ext) return ext
  if (c.kind == 'never') return FALSE
  if (c.kind == 'and') return and(...conjuncts(ctx, c.clauses))
  if (c.kind == 'or') return union(ctx, (c as Or).clauses)
  if (c.kind == 'refs') return refsUnion(ctx, c)
  if (c.kind == 'walk') return walk(ctx, c)
  if (c.kind == 'join') return batched(ctx, c)
  if (c.kind == 'pred') {
    if (c.path[0] == 'kind' && c.path.length == 1) {
      return kindScope(ctx, flat(c.value))
    }
    let status = rungs(ctx, c)
    if (status) return clause(ctx, status)
    // A request to project a component this vocabulary does not declare is a
    // question, not an assertion: `.loan` over an unknown component name must
    // be refused, because an empty result would state that there are none.
    // `?loan` only asks for the component to be returned beside the filtered
    // rows — a database that has none returns none, and reports that by leaving
    // it off the row. That is what lets one query be sent to every database in
    // a fan-out (workers/yak/reach.ts) instead of writing one query per
    // database. Only the bare one-name form is forgiven; a path or a property
    // name still routes, and is still refused.
    let unplanted = opOf(c) == 'want' && c.path.length == 1 &&
      !ctx.v.all.includes(c.path[0])
    // A plural at the head of the path is a reverse association, read from the
    // far side; anything else routes forward through the vocabulary.
    let assoc = ctx.v.assoc(c.path[0])
    if (assoc) return reverse(ctx, c.path[0], assoc, c)
    let back = ctx.v.turn(c.path)
    if (back > 0) {
      let hops = ctx.v.aim(
        [...c.path.slice(0, back), 'entity', 'eid'].join('.'),
      )
      chained(ctx.v, hops)
      let root = hops[0]
      // Inside a reverse hop the row is the child's, its components joined
      // beside it, so the path starts at its own column: the seats beside a
      // person's (`.members_person.member.space.members_space…`) are read by
      // the index on `member.space`.
      if (ctx.owner) {
        ctx.tables.add(root.comp)
        let target = chain(ctx, hops, refKey(ctx, root.comp, root.prop))
        return and(
          notNull(raw(target)),
          reverse(
            ctx,
            c.path[back],
            ctx.v.assoc(c.path[back])!,
            { ...c, path: c.path.slice(back) },
            target,
          ),
        )
      }
      let start =
        `(select "__forward".${q(root.prop)} from ${
          source(ctx, root.comp)
        } as "__forward"` +
        ` where "__forward"."entity" = ${ctx.d.ownerKey('entity')})`
      let target = chain(ctx, hops, start)
      let test = reverse(
        ctx,
        c.path[back],
        ctx.v.assoc(c.path[back])!,
        { ...c, path: c.path.slice(back) },
        target,
      )
      let refs = hops.slice(0, -1)
      if (
        test.t == 'in' && !Array.isArray(test.set) && ctx.d.indexed &&
        refs.every(({ comp, prop }) =>
          comp != 'entity' && !computed(ctx.v, comp) &&
          ctx.v.prop(comp, prop)?.computed === false &&
          !ctx.derived[`${comp}.${prop}`] && !lands(ctx.v, comp, prop)
        )
      ) {
        return among(
          raw(ctx.d.ownerKey('entity')),
          backThrough(ctx, refs, test.set),
        )
      }
      ctx.tables.add(root.comp)
      return and(
        cond(ctx.d.presence(root.comp)),
        notNull(raw(target)),
        test,
      )
    }
    if (c.where && !c.not && c.op == '!') {
      let hops = ctx.v.aim([...c.path, 'entity', 'eid'].join('.'))
      chained(ctx.v, hops)
      let root = hops[0]
      if (!reachable(ctx, hops)) return FALSE
      ctx.tables.add(root.comp)
      let owner = raw(chain(ctx, hops, refKey(ctx, root.comp, root.prop)))
      let opts = {
        absent: ctx.absent,
        schema: ctx.schema,
        compounds: ctx.compounds,
        backed: ctx.backed,
        tags: ctx.tags,
        derived: ctx.derived,
        now: ctx.now,
      }
      return and(
        notNull(owner),
        admitting(
          ctx.v,
          opts,
          {
            kind: 'and',
            clauses: [c.where],
          },
          owner,
          ctx.d,
        ),
      )
    }
    if (c.not || c.where) throw new Unsupported('a reverse hop', c.path[0])
    let hops: Hop[]
    try {
      hops = ctx.v.aim(c.path.join('.'), bare(c))
    } catch (e) {
      if (!unplanted) throw e
      return TRUE
    }
    if (ctx.owner && hops.some((h) => h.comp == 'entity')) {
      throw new Unsupported('a reverse hop through the spine')
    }
    let leaf = hops[hops.length - 1]
    if (!leaf.prop && compares(c)) {
      throw new Unknown(
        leaf.comp,
        valueless(
          ctx.v,
          c.path.join('.'),
          c.op,
          flat(c.value),
          c.value &&
              listed(c.value.kind == 'list' ? c.value.items : [c.value]) ||
            undefined,
        ),
      )
    }
    return hops.length == 1 ? single(ctx, hops[0], c) : path(ctx, hops, c)
  }
  // Words are answered by a search index (@yaks/fts, an extension), which a
  // store without one cannot consult: the refusal says so, and what does.
  if ((c as Clause).kind == 'text') {
    throw new Unsupported(
      'words',
      `"${
        (c as Text).value
      }" needs a search index, which this store keeps none of; match a property with ~= instead`,
    )
  }
  // A rule instruction reaches here from a query sent as one: the refusal
  // says what it is and the filter to write instead.
  let said = instruction(c as Clause)
  if (said) throw new Unsupported('a rule instruction', said)
  throw new Unsupported(`the ${(c as Clause).kind} directive`)
}

// The directives, read off the top-level clause list. order/limit/after modify
// an ordinary query; count/distinct/tally change what it selects; fields and
// `*` add projected columns; near is refused unless an extension claims it, in
// which case it filters like any other clause.
let find = <T extends Clause>(cs: Clause[], kind: string): T | undefined =>
  cs.find((c) => c.kind == kind) as T | undefined

// The most archetypes a page merges. Each costs a seek before the page
// starts; past this many, sorting their owners is the likelier cheaper read.
let MERGED = 64
// The most archetypes a page of absences alone merges. No presence bounds its
// owners, which can be most of the table, so sorting them is never the
// cheaper read: each arm costs one seek and its text in the statement.
let SPREAD = 256

// The archetypes wearing `comp`, where the catalog names them and a page may
// read each one's owners from the entity table's number index: the unscoped
// entity spine, no owner the open write moved off its stored shape, and no
// more than MERGED of them. `undefined` where the page must be read otherwise.
let shaped = (ctx: Ctx, comp: string): readonly number[] | undefined => {
  let set = ctx.archetypes
  if (
    !set || set.pending || set.masked?.has(comp) || ctx.d.scoped ||
    ctx.d.spine != '"entity"' || !ctx.d.archetypeSource || !ctx.d.archetype ||
    !ctx.v.prop('entity', 'num')
  ) return
  let ids = set({ all: [comp] })
  return ids?.length && ids.length <= MERGED ? ids : undefined
}

// Rows of every arm, each already in its owners' order `dir`, as one
// relation in that order. SQLite merges the arms of an ordered compound
// rather than sorting them. A compound carries at most ARMS terms, so wider
// ones nest in groups; SQLite flattens the groups back into one merge. A
// group kept apart by a `limit` would be sorted whole by its parent instead.
// The outermost keeps `limit -1`, which holds it apart from the statement
// joining it, whose own order then follows the merge's.
let merged = (
  arms: Frag[],
  dir: 'asc' | 'desc',
  op: 'union all' | 'union' = 'union all',
): Frag => {
  let ordered = (parts: Frag[]): Frag => ({
    sql: `${parts.map((p) => p.sql).join(` ${op} `)} order by "id" ${dir}`,
    params: parts.flatMap((p) => p.params),
  })
  while (arms.length > ARMS) {
    arms = cut(arms, ARMS).map((group) => {
      if (group.length == 1) return group[0]
      let g = ordered(group)
      return { sql: `select * from (${g.sql})`, params: g.params }
    })
  }
  let all = ordered(arms)
  return { sql: `${all.sql} limit -1`, params: all.params }
}

// The direction a select orders its owners by their key in, when that is its
// whole order: the order shape candidates can be read in themselves.
let ownerOrder = (
  order: Cond[] | undefined,
  ctx: Ctx,
): 'asc' | 'desc' | undefined => {
  if (order?.length != 1 || order[0].t != 'raw') return
  let { sql } = order[0]
  let key = ctx.d.ownerKey('entity')
  return sql == key || sql == `${key} asc`
    ? 'asc'
    : sql == `${key} desc`
    ? 'desc'
    : undefined
}

// Whether one value of a mandatory equality seeks an index whose next column
// is the statement's order, and the statement keeps a page: that seek reads
// in order and stops at the page (`.entry.session=S&.order=-entry.seq&.limit=1`).
let seeksPage = (ctx: Ctx, cs: Clause[]): boolean => {
  let order = find<Order>(cs, 'order')?.value.replace(/^-/, '')
  return !!order && !!find<Limit>(cs, 'limit') && !!ctx.d.indexed &&
    flattened(cs).some((c) => {
      if (
        c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
        opOf(c) != '' || literals(c.value)?.length != 1
      ) return false
      let [comp, prop] = c.path
      let p = ctx.v.prop(comp, prop)
      return comp != 'entity' && !!p && !p.computed &&
        !computed(ctx.v, comp) && !ctx.derived[c.path.join('.')] &&
        ctx.v.indexes(comp).some((i) =>
          covers(i.present, prop, pointsAt(ctx, c), required(ctx, comp, cs)) &&
          i.props[0] == prop &&
          `${comp}.${i.props[1]}` == order &&
          !!availableIndex(ctx, comp, i.props)
        )
    })
}

/**
 * The entities a query admits, as a statement selecting their integer ids as
 * `id`, in no order: a ranking's screen (./extend.ts `Screen`), and what a
 * search run beside a query is narrowed by. The directives are left out,
 * because a window or an ordering shapes an answer rather than narrowing it,
 * and a query with nothing else in it has nothing to narrow by: null.
 */
let selectionScreen = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts = {},
  d: Dialect = dialectOf(opts),
  screening = false,
): Selection | null => {
  d = storedIn(d, vocab)
  let rest = ast.clauses.filter((c) => !directive(c))
  if (!rest.length && !opts.visibility && !opts.eids) return null
  let query = { ...ast, clauses: rest }
  let frozen = { ...opts, now: opts.now ?? Date.now() }
  let admitting = prepared(query, vocab, frozen, d, [], { screening })
  let admits = admitting.lower()
  let indexed = flattened(rest).filter((c): c is Pred => {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
      !['', '<', '<=', '>', '>='].includes(opOf(c)) || blank(c.value)
    ) return false
    let [comp, prop] = c.path
    return comp == 'entity' && prop == 'eid' ||
      !computed(vocab, comp) && !vocab.prop(comp, prop)?.computed &&
        !opts.derived?.[c.path.join('.')] && !opts.backed?.[comp] &&
        vocab.indexes(comp).some(({ props, present }) =>
          !present && props[0] == prop &&
          !schemaOf(opts).unindexed(indexName(vocab, comp, props))
        )
  })
  // A `~=` test a substring index finds few owners for seeks them too: a
  // ranking scoped to them reads their postings, where `.entry
  // .content.body~=de2f2356 limit` ranked every entry saying "limit" to test
  // each against the screen, 11 s (bug ed14fda7).
  let found = { ext: frozen.extend ?? [], v: vocab, worn: wornBy(rest) }
  // A disjunction of such tests is few too when each of its alternatives is:
  // its owners are the union of theirs. Only a single test was sought before,
  // so a word beside `(.doc.body~=a|.doc.body~=b)` had no owners to seek and
  // searched every row it matched (bug af51b685).
  let sought = (c: Clause): boolean =>
    c.kind == 'pred'
      ? !c.not && !c.where && !!grams(found, c)?.few
      : c.kind == 'or' && c.clauses.length > 0 && c.clauses.every(sought)
  let few = flattened(rest).filter(sought)
  // The components it requires by name ride along, so the seek's index for
  // the needle is the one the screen's found few through (`within`).
  let seeking: Clause[] = few.length
    ? [
      ...indexed,
      ...few,
      ...flattened(rest).filter((c): c is Pred =>
        c.kind == 'pred' && !c.not && !c.where && c.path.length == 1 &&
        opOf(c) == EXISTS
      ),
    ]
    : indexed
  let seek = few.length > 0 ||
    indexed.some((c) => opOf(c) == '' && literals(c.value)?.length)
  let quiet = (frozen.extend ?? []).map(({ begin: _begin, ...rest }) => rest)
  // Extensions may retain values resolved for this query. Capture both forms
  // before a later query begins on those same compiler instances.
  let keyed = {
    ...bound(query, vocab, { ...frozen, extend: quiet }, d, [], {
      screening,
      correlated: true,
      sifting: true,
    }),
    cols: [raw(`${d.ownerKey('entity')} as "id"`)],
    order: [],
  }
  return {
    ...render({
      ...admits,
      cols: [raw(`${d.ownerKey('entity')} as "id"`)],
      order: [],
    }, vocab),
    keyed,
    whole: admitting.whole?.() ?? false,
    seek: seek && d.indexed
      ? () =>
        render({
          ...bound({ ...query, clauses: seeking }, vocab, frozen, d, [], {
            screening,
          }),
          cols: [raw(`${d.ownerKey('entity')} as "id"`)],
          order: [],
        }, vocab)
      : undefined,
    probe: (owner) =>
      exists({
        ...keyed,
        cols: [lit(1)],
        // Bind the operand outside the relation's aliases. An outer owner
        // may itself be named entity; it must not resolve to our inner row.
        from: from(select({ cols: [as(owner, 'id')] }), '__probe_key'),
        joins: [
          ...(Array.isArray(keyed.from)
            ? keyed.from
            : keyed.from
            ? [keyed.from]
            : [])
            .map((src): Join => ({ how: 'cross', src })),
          ...keyed.joins ?? [],
        ],
        where: and(
          eq(raw(d.ownerKey('entity')), col('id', '__probe_key')),
          keyed.where ?? TRUE,
        ),
        order: [],
      }),
  }
}

export let screen = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts = {},
  d: Dialect = dialectOf(opts),
): Selection | null => selectionScreen(ast, vocab, opts, d)

// Erasing a clause widens a screen. A true OR arm admits everything; under a
// negative child quantifier the whole predicate must go, since weakening its
// child condition would strengthen the negation.
let erased = (c: Clause, mine: Set<Clause['kind']>): Clause => {
  let yes = (): And => ({ kind: 'and', clauses: [] })
  let trueClause = (c: Clause) => c.kind == 'and' && !c.clauses.length
  if (mine.has(c.kind)) return yes()
  if (c.kind == 'and' || c.kind == 'or') {
    let children = c.clauses.map((child) => erased(child, mine))
    if (children.every((child, i) => child === c.clauses[i])) return c
    if (c.kind == 'or' && children.some(trueClause)) return yes()
    return { ...c, clauses: children.filter((child) => !trueClause(child)) }
  }
  if (c.kind == 'pred' && c.where) {
    let where = erased(c.where, mine)
    if (where !== c.where) return c.not ? yes() : { ...c, where }
  }
  return c
}

// The rest of the query, as the screen an extension that ranks is given. This
// extension's own clauses are left out, because they are what is being
// resolved; what is left is every filter and every other package's clause,
// compiled through the same extensions.
//
// Those extensions are passed on without their `begin` hook: this statement is
// a query inside a query, and telling an extension that a new one had begun
// would wipe out what it remembered about the outer one — and have it ask for a
// screen of a screen.
let beginning = (
  ctx: Ctx,
  ast: And,
  screen: (e: Extension) => Raw | null,
  candidates: (e: Extension) => Raw | null,
  screening = false,
) => {
  let finite = owners(ctx, ast.clauses)
  ctx.bounded = finite != null || named(ctx, ast)
  ctx.narrowed = narrowed(ctx, ast.clauses)
  ctx.backlinked = flattened(ast.clauses).some(backlinked)
  ctx.few = few(ctx, ast.clauses)
  ctx.worn = wornBy(ast.clauses)
  for (let e of ctx.ext) {
    let preparing = false
    let view = (read: (e: Extension) => Raw | null): Screen => {
      let selected: Screen = () => {
        if (preparing) return null
        preparing = true
        try {
          return read(e)
        } finally {
          preparing = false
        }
      }
      Object.defineProperty(selected, 'maximum', {
        get: () => {
          let finite = owners(ctx, ast.clauses)
          return !ctx.spine && finite && !finite.numbered.length
            ? finite.eids.length
            : undefined
        },
      })
      return selected
    }
    if (!screening) (ctx.screens ??= new Map()).set(e, view(candidates))
    e.begin?.(view(screen), ast)
  }
}

let screenFor = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  d: Dialect,
  e: Extension,
): Raw | null => {
  let mine = new Set(Object.keys(e.compile) as Clause['kind'][])
  let quiet = (opts.extend ?? []).map(({ begin: _begin, ...rest }) => rest)
  return selectionScreen(
    erased(ast, mine) as And,
    vocab,
    { ...opts, extend: quiet },
    d,
    true,
  )
}

// A directive's path (order, fields, distinct, tally) as one value: a
// property of the row, or of the entity a chain of references from the row
// reaches (`.fields=review.book.doc.title`), read the way a path predicate
// reads it. Read off the selected row, through the joins this bind makes, or,
// given `owner`, off the row with that integer id: a `.after` anchor, whose
// place in the order is then read exactly as the rows' own places are.
//
// A reference's value is the eid it names, and `key` is the integer it stores
// beside it: one key names one entity, so an aggregate groups by the key and
// reads each group's eid once, rather than every row's.
export type Field = { expr: string; tag: Tag; key?: string }
let resolveField = (
  ctx: Ctx,
  pathStr: string,
  owner?: string,
  projection = false,
): Field => {
  let hops = ctx.v.aim(pathStr)
  let [root, leaf] = [hops[0], hops[hops.length - 1]]
  // The integer id of the entity the leaf is read from, past the first hop.
  let reached = () =>
    chain(
      ctx,
      hops,
      owner != null
        ? `(select "__pa".${q(root.prop)} from ${source(ctx, root.comp)}` +
          ` as "__pa" where "__pa"."entity" = ${owner})`
        : (ctx.tables.add(root.comp), refKey(ctx, root.comp, root.prop)),
    )
  if (!leaf.prop) {
    if (
      !projection || wholeProps(ctx.v, leaf.comp).length ||
      computed(ctx.v, leaf.comp)
    ) {
      throw whole(ctx.v, leaf.comp, undefined, pathStr)
    }
    // A marker an entity reached through references wears
    // (`.fields=member.space.featured`): a row of its own beside that entity.
    if (hops.length > 1) {
      chained(ctx.v, hops)
      return {
        expr: reachable(ctx, hops)
          ? `exists (select 1 from ${source(ctx, leaf.comp)} as "__pw"` +
            ` where "__pw"."entity" = ${reached()})`
          : '0',
        tag: 'number',
      }
    }
    return {
      expr: worn(ctx, leaf.comp)
        ? inline(
          owned({
            ...ctx,
            correlated: true,
            owner: owner ?? ctx.owner ?? ctx.d.ownerKey('entity'),
          }, leaf.comp),
          ctx.v,
        )
        : '0',
      tag: 'number',
    }
  }
  chained(ctx.v, hops)
  let tag = tagAt(ctx.v, ctx.derived, leaf.comp, leaf.prop)
  if (!projection) opaque(tag, 'ordering by it', `${leaf.comp}.${leaf.prop}`)
  // A component these entities never wear holds nothing to read.
  if (!reachable(ctx, hops)) return { expr: 'null', tag }
  let read: Read
  let key: string | undefined
  if (hops.length == 1 && owner == null) {
    ctx.tables.add(leaf.comp)
    read = readProp(ctx, leaf.comp, leaf.prop, ctx.d.ownerKey(leaf.comp))
    // (a backed spine has no entity columns: they read null)
    if (keyed(ctx, leaf) && !(ctx.spine && leaf.comp == 'entity')) {
      key = refKey(ctx, leaf.comp, leaf.prop)
    }
  } else {
    let target = hops.length == 1 ? owner! : reached()
    let row = projection && owner == null && hops.length > 1 &&
      joinable(ctx, leaf) && reachedJoin(ctx, root.comp, leaf.comp, target)
    read = row ? rowRead(ctx, leaf, row) : leafRead(ctx, leaf, target)
    if (keyed(ctx, leaf)) {
      let id = leaf.comp == 'entity' ? 'id' : 'entity'
      key = `(select "__pk".${q(leaf.prop)} from ${source(ctx, leaf.comp)}` +
        ` as "__pk" where "__pk".${q(id)} = ${target})`
    }
  }
  if (!read) throw new Unsupported('a computed property here', pathStr)
  return { expr: read.expr, tag: read.tag, key }
}

// Whether a reached property is a stored column of its component's own row,
// or the eid a stored reference there names (`rowRead`).
let joinable = (ctx: Ctx, leaf: Hop): boolean => {
  let def = ctx.v.prop(leaf.comp, leaf.prop)
  return !!def && !def.computed && leaf.comp != 'entity' &&
    !ctx.derived[`${leaf.comp}.${leaf.prop}`] &&
    !(def.category == 'ref' && lands(ctx.v, leaf.comp, leaf.prop))
}

// A `joinable` property read off the row `reachedJoin` joined as `row`.
let rowRead = (ctx: Ctx, leaf: Hop, row: string): Read => {
  let def = ctx.v.prop(leaf.comp, leaf.prop)!
  let col = `${row}.${q(leaf.prop)}`
  return def.category == 'ref'
    ? {
      expr: `(select "__pr"."eid" from ${source(ctx, 'entity')} "__pr"` +
        ` where "__pr"."id" = ${col})`,
      tag: 'eid',
    }
    : { expr: col, tag: tagOf(def) }
}

// Whether a property's read is the eid its stored reference names, rather
// than a derived expression of its own.
let keyed = (ctx: Ctx, leaf: Hop): boolean =>
  isRef(ctx.v, leaf.comp, leaf.prop) &&
  !ctx.v.prop(leaf.comp, leaf.prop)!.computed &&
  !ctx.derived[`${leaf.comp}.${leaf.prop}`]

// An empty numeric list can otherwise pay one index seek for every member.
// Probe its enclosing interval, then its runs, stopping at the first value.
// This is only a gate: an occupied range uses the original exact list, so
// fractional values can never turn it into an unbounded intermediate scan.
let gatedList = (
  ctx: Ctx,
  pred: Pred | undefined,
  src: string,
): Frag | null => {
  if (ctx.d.scoped || !pred || opOf(pred) != '' || pred.value?.kind != 'list') {
    return null
  }
  let [comp, prop] = pred.path
  let p = ctx.v.prop(comp, prop)
  if (p?.scalar != 'number' || pred.value.items.length > 512) return null
  let values: number[] = []
  for (let v of pred.value.items) {
    if (v.kind != 'scalar') return null
    let n = Number(v.raw)
    if (!Number.isSafeInteger(n) || String(n) != v.raw) return null
    values.push(n)
  }
  let sorted = [...new Set(values)].sort((a, b) => a - b)
  let runs: [number, number][] = []
  for (let n of sorted) {
    let last = runs.at(-1)
    if (last && n == last[1] + 1) last[1] = n
    else runs.push([n, n])
  }
  if (!runs.length || runs.length == sorted.length || runs.length > 32) {
    return null
  }
  let c = ctx.d.col(comp, prop, ctx.v)
  if (!c) return null
  let matches = ctx.d.eq(c, pred.value, 'number')
  if (!matches) return null
  let gate = exists(select({
    cols: [lit(1)],
    from: raw(src),
    where: or(
      ...runs.map(([lo, hi]) =>
        raw(lo == hi ? `${c} = ${lo}` : `${c} between ${lo} and ${hi}`)
      ),
    ),
    limit: lit(1),
  }))
  let arms: [Cond, Cond][] = [[gate, lit(-1)]]
  if (runs.length > 1) {
    let enclosing = exists(select({
      cols: [lit(1)],
      from: raw(src),
      where: raw(`${c} between ${sorted[0]} and ${sorted.at(-1)}`),
      limit: lit(1),
    }))
    arms.unshift([not(enclosing), lit(0)])
  }
  return render(
    select({
      cols: [raw('*')],
      from: raw(src),
      where: cond(matches),
      // A WHERE gate is evaluated after IN has already sought its values.
      // LIMIT is evaluated before those seeks, and leaves outer shaping intact.
      limit: { t: 'case', arms, else: lit(0) },
    }),
    ctx.v,
  )
}

// Every arm owns its indexed selection; unrelated alternatives share no joins.
// What drives a statement: a component's rows, read through an index of it
// or its table.
type Root = {
  comp: string
  index?: string
  pred?: Pred
  n?: number
  /** the owners a seekable path (`sought`) or a batch's join (`joinSeek`)
   * reaches, which drive */
  seek?: () => Query
  /** read from an index of only the rows holding its property (`holdersIndex`) */
  holders?: boolean
}

// An uncensused, two-sided range can drive without counting the required
// components' whole histories. Measure at most TALLIED rows of the indexed
// window and ask whether each component holds at least that many. Past the
// cap on all sides, count each component as far as COMPARED and drive the
// window only if it holds no more than the fewest: a month of the Operator's
// stamps (28,357) drove its 4,369 usages' page and read 164,600 rows (bug
// 29b996f5). The road is 0 for the window, and `i + 1` for `stored[i]`.
let rangeFirst = (
  ctx: Ctx,
  range: Select,
  stored: string[],
): { road: Cond; with: Cte[] } => {
  // Each count is a materialized CTE: read once, and only when a CASE arm
  // before it could not decide. SQLite takes no outer column in an OFFSET.
  let names: string[] = []
  let counted = (q: Select, cap: number, prefix: string): [Cte, Cond] => {
    let c = select({
      cols: [as(count(), 'n')],
      from: from({ ...q, limit: lit(cap) }),
    })
    let name = fresh(ctx, [render(c, ctx.v).sql, ...names], prefix)
    names.push(name)
    return [
      { name, q: c, materialized: true },
      sub(select({ cols: [col('n')], from: table(name) })),
    ]
  }
  let holds = (src: string, n: Cond) =>
    exists(select({
      cols: [lit(1)],
      from: raw(src),
      limit: lit(1),
      offset: n,
    }))
  // The first component holding no more than `n` rows drives; else `then`.
  let fewest = (n: Cond, then: Cond) =>
    when(
      stored.map((src, i): [Cond, Cond] => [not(holds(src, n)), lit(i + 1)]),
      then,
    )
  let [spanCte, span] = counted(range, ctx.tallied, '__road_span_')
  let held = stored.map((src) =>
    counted(
      select({ cols: [lit(1)], from: raw(src) }),
      ctx.compared,
      '__road_held_',
    )
  )
  let counts = held.map(([, n]) => n)
  let least = counts.length == 1 ? counts[0] : fn('min', ...counts)
  // Past the cap everywhere, the window drives while it holds no more rows
  // than the fewest component; else that component does.
  let smallest = when(
    counts.map((n, i): [Cond, Cond] => [eq(n, least), lit(i + 1)]),
    lit(1),
  )
  return {
    with: [spanCte, ...held.map(([cte]) => cte)],
    road: when(
      [[
        // An empty required table answers no rows on either road, so probing
        // its first row when the window is empty is enough.
        lt(span, lit(ctx.tallied)),
        fewest(fn('max', lit(0), op('-', span, lit(1))), lit(0)),
      ]],
      fewest(
        lit(ctx.tallied - 1),
        when([
          [not(lt(least, lit(ctx.compared))), lit(0)],
          [not(exists({ ...range, limit: lit(1), offset: least })), lit(0)],
        ], smallest),
      ),
    ),
  }
}

// A few owners holding every row these clauses admit, as a selection of their
// ids: the identities they name, or the holders of a component they require,
// narrowed by an equality on it. Undefined where nothing bounds them. The
// statement still screens each row it joins, so these are read unscreened:
// SQLite carries no selection through a visibility policy into the compound.
let fewOwners = (ctx: Ctx, clauses: Clause[]): Frag | undefined => {
  if (ctx.candidates?.within) return ctx.candidates.within
  let set = owners(ctx, clauses)
  if (set && !set.numbered.length) {
    return {
      sql:
        'select "id" from "entity" where "eid" in (select "value" from json_each(?))',
      params: [JSON.stringify([...new Set(set.eids)])],
    }
  }
  let equalities = (comp: string) =>
    localValues(ctx, comp, clauses).filter((c) =>
      opOf(c) == '' && !!literals(c.value)?.length &&
      !ctx.v.prop(comp, c.path[1])?.computed
    )
  let required = [
    ...new Set(clauses.flatMap((c) => requiredOwners(ctx, c))),
  ].filter((comp) =>
    comp != 'entity' && !computed(ctx.v, comp) && !ctx.compounds?.includes(comp)
  )
  let comp = required.find((comp) => equalities(comp).length) ??
    (required.length > 1 ? ctx.rarest?.(required) : undefined) ?? required[0]
  if (!comp) return
  let probe = { ...ctx, tables: new Set<string>(), correlated: true }
  return render(
    select({
      cols: [raw(ctx.d.ownerKey(comp))],
      from: raw(
        `${ctx.d.unscoped?.(comp) ?? source(ctx, comp)} as ${q(comp)}`,
      ),
      where: and(...equalities(comp).map((c) => clause(probe, c))),
    }),
    ctx.v,
  )
}

// The joins, each compound (`BindOpts.compounds`) holding only the rows of
// owners the clauses admit. SQLite copies a joined compound whole, and read
// `not indexed` it scans that copy again for each row it joins: on a branch,
// `.player&.created.by=P` read every creation stamp once a player, 2,073,096
// rows for 14 (T-10441). `limit -1` keeps SQLite from flattening the
// selection into the statement, which copies the compound before narrowing it:
// 28,864 rows where 143 will do. A compound the statement may be driven from,
// its presence spine, its walk or a marker, is left as it is. The owners are
// those the clauses require, never a finished page's ids.
let narrowJoins = (ctx: Ctx, clauses: Clause[], joins: Link[]): Link[] => {
  let compound = (j: Link) =>
    ctx.compounds?.find((c) =>
      j.source == joining(ctx, c) && c != ctx.present &&
      c != ctx.walk?.comp && ctx.v.props(c).length
    )
  if (!joins.some(compound)) return joins
  let few = fewOwners(ctx, clauses)
  if (!few) return joins
  return joins.map((j) => {
    let comp = compound(j)
    return comp
      ? {
        ...j,
        table: undefined,
        source: `(select * from ${j.source} where ${
          ctx.d.ownerKey(comp)
        } in (${few.sql}) limit -1) as ${q(comp)}`,
        params: few.params,
      }
      : j
  })
}

let indexedRelation = (
  ctx: Ctx,
  clauses: Clause[],
  from: string,
  o: Parameters<typeof rel>[1],
  /** the rows the statement keeps, in `o.order`, when it keeps a page */
  page?: number,
  alternative = false,
): Select => {
  if (ctx.correlated) return rel(from, o)
  if (from == ctx.d.spine) {
    o = { ...o, joins: narrowJoins(ctx, clauses, o.joins) }
  }
  // A finite identity selection is narrower than any component predicate.
  // Driving from the component's session/owner index re-sorts its entire
  // history before applying these ids, even when only three can be returned.
  if (
    !ctx.spine && !claims(ctx, 'pred') && ctx.d.indexed && from == ctx.d.spine
  ) {
    let set = owners(ctx, clauses)
    if (set) {
      if (set.eids.length && !set.numbered.length) {
        let s = rel(from, o)
        let eids = [...new Set(set.eids)]
        let known = set.clause && ctx.identities.get(set.clause)
        let named = `"${
          fresh(
            ctx,
            [render(s, ctx.v).sql],
            `__named_${ctx.d.name.replace(/[^A-Za-z_0-9]/g, '_')}_`,
          )
        }"`
        return {
          ...s,
          where: s.where && known ? holding(s.where, known) : s.where,
          // One eid is a constant row, read for nothing; more are a JSON
          // array's members, one bind however many.
          from: eids.length == 1
            ? raw(`(select ? as "value") as ${named}`, eids)
            : raw(`json_each(?) as ${named}`, [JSON.stringify(eids)]),
          joins: [
            {
              how: 'cross',
              src: raw(from, [], 'entity'),
              on: raw(
                `${ctx.d.col('entity', 'eid', ctx.v)} = ${named}."value"`,
              ),
            },
            ...o.joins.map((j): Join => {
              let must = flattened(clauses).some((c) =>
                c.kind == 'pred' &&
                !c.not && !c.where && c.path.length <= 2 &&
                joining(ctx, c.path[0]) == j.source &&
                (c.path.length == 1
                  ? opOf(c) == EXISTS
                  : needs(opOf(c), c.value))
              )
              return {
                how: must ? 'cross' : 'left',
                src: raw(ownedJoin(ctx, j.source, must), j.params),
                on: raw(j.on),
              }
            }),
          ],
        }
      }
    }
  }
  let root: Root | undefined = ctx.walk ?? undefined
  // The best seekable path beside the root, which may drive instead of it.
  let seeker: Root | undefined
  // The best range on a stamp beside the root, which may drive instead of an
  // equality that holds a lifetime of rows (`windowed`).
  let ranger: Root | undefined
  if (!root && !ctx.spine && !claims(ctx, 'pred') && ctx.d.indexed) {
    let scalar = flattened(clauses).some((c) =>
      c.kind == 'pred' && !c.not &&
      !c.where && c.path.length == 2 && c.path[0] != 'entity' &&
      ctx.v.prop(c.path[0], c.path[1])?.category == 'ref' &&
      !ctx.v.prop(c.path[0], c.path[1])?.computed &&
      !ctx.derived[c.path.join('.')] && needs(opOf(c), c.value)
    )
    // A marker drives a reference's equality only when nothing can measure
    // it: under a presence spine, the gate below takes it while it is sparse
    // (a world's few players) and seeks the reference once it is crowded (an
    // `about` edge for every link, of which a bug has a handful).
    if (scalar && ctx.d.owned && !ctx.present) {
      for (let c of flattened(clauses)) {
        if (
          c.kind != 'pred' || c.not || c.where || c.path.length != 1 ||
          opOf(c) != EXISTS
        ) continue
        let comp = c.path[0]
        if (
          comp == 'entity' || !ctx.v.comp(comp) || ctx.v.props(comp).length ||
          computed(ctx.v, comp) || !ctx.d.scoped &&
            !readsStored(ctx.d, ctx.v, comp)
        ) continue
        root = { comp }
        break
      }
    }
    for (let c of root ? [] : flattened(clauses)) {
      if (c.kind != 'pred' || c.not || c.where || c.path.length < 2) continue
      // A seekable path drives from its root reference's index, as a
      // reference equality one hop long does.
      let hops = pathSeek(ctx, c)
      if (c.path.length > 2 && !hops) continue
      let [comp, prop] = hops ? [hops[0].comp, hops[0].prop] : c.path
      let p = ctx.v.prop(comp, prop)
      if (
        comp == 'entity' || !p || p.computed || computed(ctx.v, comp) ||
        ctx.derived[`${comp}.${prop}`] || !needs(opOf(c), c.value) ||
        opOf(c) == '~'
      ) continue
      // A presence test drives only from an index of the rows that hold it
      // (`present`): `.alias.name` reads the few named aliases, where the
      // component's table holds a store's every nameless one (bug a98943c7).
      let choice = opOf(c) == EXISTS && !hops
        ? holdersIndex(ctx, comp, prop)
        : indexFor(ctx, comp, prop, clauses, !!hops || pointsAt(ctx, c))
      let index = choice?.name
      if (
        !index || !ctx.d.scoped &&
          !readsStored(ctx.d, ctx.v, comp)
      ) continue
      let driver: Root = {
        comp,
        index,
        holders: opOf(c) == EXISTS && !hops,
        pred: hops ? undefined : c,
        n: choice?.n,
        seek: hops && (() => reaching(ctx, hops, c).owners),
      }
      // Of seeks that consume as much, a reference's equality reads the few
      // rows that point at one entity: `.effect.handler=error_group
      // .effect.target=E` drove from every grouping run, the tracker's whole
      // backlog, for the one run aimed at its canary.
      if (
        (driver.n ?? 0) > (root?.n ?? -1) ||
        !!root && driver.n == root.n && pointed(ctx, driver) &&
          !pointed(ctx, root)
      ) root = driver
      if (hops && (driver.n ?? 0) > (seeker?.n ?? -1)) seeker = driver
      if (
        !hops && ['<', '<=', '>', '>='].includes(opOf(c)) &&
        (driver.n ?? 0) > (ranger?.n ?? -1)
      ) ranger = driver
    }
  }
  // A direct mandatory predicate also bounds every OR arm. Starting at its
  // whole prefix again would discard the narrower candidates just selected.
  // A shape's candidates are every owner of its archetypes, history included,
  // and carry no such predicate: the predicate's index still drives them.
  if (
    ctx.candidates && !ctx.shapeCandidates && root?.pred?.path.length == 2
  ) root = undefined
  // A presence table is the fallback, after a bounded indexed predicate.
  // Otherwise `.using .entry.session=X` walks every request in the graph
  // instead of seeking X's entries and checking their using component.
  let s = rel(from, o)
  if (
    (!root || root.pred && ['<', '<=', '>', '>='].includes(opOf(root.pred)) ||
      flattened(clauses).some((c) =>
        (alternative || root?.pred?.value?.kind == 'list') &&
        c.kind == 'pred' && !c.not && !c.where && !!gram(ctx, c)
      )) &&
    (!ctx.candidates || ctx.shapeCandidates && !ctx.candidates.keyed) &&
    !ctx.correlated && s.where
  ) {
    let selected = conjunctsOf(s.where).flatMap((test) => {
      let q = selection(ctx, test)
      return q ? [{ q, test }] : []
    })
    if (selected.length) {
      root = undefined
      // A shape bounds eligible owners, not text hits. Let mandatory owner
      // selections drive and test the shape on those keys, so an empty
      // search never walks every eligible owner before finding no hits.
      ctx.shapeCandidates = false
      ctx.candidates = {
        ...render(intersection(selected.map((s) => s.q)), ctx.v),
        test: and(...selected.map((s) => s.test)),
      }
    }
  }
  // The rows a batch's join leaves are read through the reference they name
  // it by, where nothing narrower drives: an equality, a range and an owner
  // selection each keep the read, the first measured against the join
  // (`rival`).
  if (
    (!root || root.holders || !seeker) && !ctx.spine && ctx.d.indexed &&
    !claims(ctx, 'pred') && (!ctx.candidates || ctx.shapeCandidates)
  ) {
    let joined = flattened(clauses).flatMap((c) =>
      c.kind == 'join' ? joinSeek(ctx, c) ?? [] : []
    )[0]
    if (joined && (!root || root.holders)) {
      root = joined
    }
    if (joined) {
      seeker ??= joined
    }
  }
  // Entity identity paging can walk the entity's ordered EID index, probing
  // each entity for the presence the binding elided for the planned spine,
  // or drive from the presence table, reading and sorting every owner. The
  // walk is the road for a dense component; for a sparse one it reads every
  // entity to fill its page, or to its end for a page that never fills, as
  // the platform tracker's bug pages did at 6.7B rows a day (T-132729).
  let eidOrder = flattened(clauses).some((c) =>
    c.kind == 'order' && (c.value == 'entity.eid' || c.value == '-entity.eid')
  )
  let walk: Select | undefined
  if (!root && !ctx.candidates && ctx.present && eidOrder) {
    let entity = ctx.d.admitted ?? from
    walk = {
      ...s,
      from: raw(entity, [], 'entity'),
      where: and(
        s.where ?? TRUE,
        probed(ctx, ctx.present),
        ...(() => {
          let after = find<After>(clauses, 'after')
          let order = find<Order>(clauses, 'order')
          if (!after || !('eid' in after)) return []
          let down = order?.value.startsWith('-')
          // A missing or invisible anchor still means the first page. A
          // scalar bound preserves that rule without an OR that prevents the
          // EID index from seeking. The original keyset excludes the anchor.
          return [raw(
            `"entity"."eid" ${
              down ? '<=' : '>='
            } coalesce((select "__eid_anchor"."eid" from ${
              source(ctx, 'entity')
            } as "__eid_anchor" where "__eid_anchor"."eid" = ?), ${
              down ? "X'FF'" : "''"
            })`,
            [after.eid],
          )]
        })(),
      ),
    }
  }
  root ??= ctx.present && !ctx.candidates ? { comp: ctx.present } : undefined
  if (!root) {
    if (ctx.spine || from != ctx.d.spine) return s
    if (!ctx.candidates) {
      // A complete, ordered shape read can seek its archetypes and sort the
      // matches. The number index alone can read the whole directory to put a
      // few hundred matching owners in order (bug 33903cf0).
      return page == null && ctx.d.archetypeSource && from == '"entity"' &&
          conjunctsOf(o.where).some((test) => archetypeLists.get(test)?.merged)
        ? { ...s, from: raw(ctx.d.archetypeSource(ctx.v), [], 'entity') }
        : s
    }
    // Shape membership already selects physical entity owners. Keep their
    // numbered index as the ordering spine: a self-join would make SQLite
    // sort every historical match before cutting the page. Visibility stays
    // a keyed test against the original scoped spine, including graves.
    if (
      ctx.shapeCandidates && ctx.d.archetypeSource && ctx.numberedShapePage &&
      (ctx.d.admitted ?? ctx.d.spine) == '"entity"'
    ) {
      return {
        ...s,
        from: raw(ctx.d.archetypeSource!(ctx.v, ctx.candidates.keyed)),
        where: and(
          s.where ?? TRUE,
          raw(
            `exists (select 1 from (select "entity"."id" from ${ctx.d.spine}) as "__shape_visible" where "__shape_visible"."id" = "entity"."id")`,
          ),
          ...ctx.present ? [probed(ctx, ctx.present)] : [],
        ),
      }
    }
    let drives = (j: Join) =>
      !!ctx.shapeCandidates && !!ctx.present && reads(ctx, j, ctx.present)
    let alias = ctx.candidates.whole ? 'entity' : '__candidates'
    let ordered = (ctx.shapeCandidates || ctx.ownerPage) &&
      ownerOrder(s.order, ctx)
    return {
      ...s,
      // A planned presence spine elided its own predicate while binding.
      // A forced cross join already checks it; otherwise probe the owner's key.
      where: and(
        s.where ? holding(s.where, ctx.candidates.test) : TRUE,
        // Probed on the candidate's id, so a candidate that does not wear
        // it costs no read of its entity row.
        ...ctx.present && !(s.joins ?? []).some(drives)
          ? [
            probed(
              ctx,
              ctx.present,
              ctx.candidates.whole ? undefined : '"__candidates"."id"',
            ),
          ]
          : [],
      ),
      // Owners in the answer's order sort their keys alone, read from the
      // shape's covering index. The joined rows then follow that order, so a
      // limit stops the visibility and value tests at the page; sorted after
      // the join, every candidate pays them first. `limit -1` keeps SQLite
      // from flattening the subquery, which would drop its order.
      //
      // A page of owners spread over several archetypes reads each one's
      // owners from the index in that order, and SQLite merges the arms of an
      // ordered compound: the page stops after about as many index entries as
      // it keeps, plus one per archetype, where `archetype in (…)` reads every
      // owner of all of them to sort.
      //
      // A later page starts each archetype's owners at its cursor: bounded
      // only after the merge, the arms read every owner before it, 100,632
      // rows for a page of 256 (bug e4a6acad).
      from: ordered && page != null && ctx.candidates.arms
        ? (({ sql, params }) => raw(`(${sql}) as ${q(alias)}`, params))(
          merged(
            armsPast(ctx, ctx.candidates.arms, clauses, ordered),
            ordered,
            ctx.candidates.merge,
          ),
        )
        // A shape's owners are read from its archetype's rows; any other
        // candidates (an OR's arms, an extension's selection) are a compound
        // or a subquery whose one column is `id`.
        : raw(
          `(${ctx.candidates.sql}${
            ordered
              ? ` order by ${
                ctx.shapeCandidates ? '"entity"."id"' : '"id"'
              } ${ordered} limit -1`
              : ''
          }) as ${q(alias)}`,
          ctx.candidates.params,
        ),
      order: ordered ? [raw(`${q(alias)}."id" ${ordered}`)] : s.order,
      // The shape's required component is read on the candidate's key,
      // before its entity: its own tests (`.alias.name`) then turn away a
      // candidate before its entity and grave are read. Read after the entity,
      // `.alias.name !key&.count` read four or five rows for each of a store's
      // 33,907 nameless aliases to count the one name (bug 171a9054).
      joins: ctx.candidates.whole
        ? (s.joins ?? []).map((j) =>
          drives(j) ? { ...j, how: 'cross' as const } : j
        )
        : [
          ...(s.joins ?? []).filter(drives).map((j): Join => ({
            ...j,
            how: 'cross',
            on: raw(`${ctx.d.ownerKey(ctx.present!)} = "__candidates"."id"`),
          })),
          {
            how: 'cross',
            src: raw(from, [], 'entity'),
            on: raw(`"__candidates"."id" = ${ctx.d.ownerKey('entity')}`),
          },
          ...(s.joins ?? []).filter((j) => !drives(j)),
        ],
    }
  }
  // Where a root's rows are read: its index, or its table.
  let drawn = (root: Root) =>
    root.index
      ? ctx.d.indexed?.(root.comp, root.index)
      : ctx.d.scoped
      ? ctx.d.owned?.(root.comp)
      : ctx.d.table(root.comp)
  // The statement driven from a root's rows.
  let driven = (root: Root): Select | undefined => {
    let src = drawn(root)
    if (!src) return
    // A filter folded to false reads nothing anyway, and SQLite refuses a
    // partial index it can no longer prove the filter needs.
    if (falsy(s.where)) return
    let gated = root.index && gatedList(ctx, root.pred, src)
    // Physical paging must seek the driving index, rather than test its joined
    // entity after visiting every earlier row in that handler's history. The
    // owner it answers is the root's key too, which the root's rows hold in
    // order: an OR arm merged in owner order (`ownerPage`) is read in it,
    // never sorted. A page by id past a cursor (`idPage`) seeks the same way.
    let rooted = s
    if (
      (ctx.storageOrder || ctx.idPage) && s.where &&
      !flattened(clauses).some((c) => c.kind == 'order')
    ) {
      let key = ctx.d.ownerKey('entity')
      let rekey = (sql: string) =>
        sql.replaceAll(key, ctx.d.ownerKey(root.comp))
      // A bare owner column keeps the name it answered under (`__page.id`).
      let named = (sql: string) =>
        sql == key
          ? `${rekey(sql)} as ${key.slice(key.lastIndexOf('.') + 1)}`
          : rekey(sql)
      let w = render(s.where, ctx.v)
      rooted = {
        ...s,
        cols: s.cols?.map((c) =>
          c.t == 'raw' ? raw(named(c.sql), c.params) : c
        ),
        where: raw(rekey(w.sql), w.params),
      }
    }
    let where = root.index && rooted.where
      ? narrowing(ctx, rooted.where, ctx.d.ownerKey(root.comp))
      : rooted.where
    return {
      ...rooted,
      from: gated
        ? raw(`(${gated.sql}) as ${q(root.comp)}`, gated.params)
        : raw(src),
      // The presence filter was elided when its table was the planned spine.
      // An indexed predicate can replace that spine; keep requiring its rows. A
      // seek probes each row it finds by key: it is the road taken when they
      // are many.
      where: ctx.present && root.comp != ctx.present
        ? and(
          where ?? TRUE,
          // Where fewer wear it than the root, it is probed on the root's key,
          // so a row without it is passed over before its entity is read: a
          // session's 127,823 entries each read theirs to find none
          // `droppable`, 650 ms where 40 will do (bug 8276600f). One nearly
          // every row wears turns none away, and is probed after. Only an
          // equality asks: a path's seek or a range may find few rows or none,
          // fewer than telling the two apart reads (bug c5fa5c67).
          root.index
            ? probed(
              ctx,
              ctx.present,
              root.pred && opOf(root.pred) == '' &&
                ctx.rarest?.([root.comp, ctx.present]) == ctx.present
                ? ctx.d.ownerKey(root.comp)
                : undefined,
            )
            : owned(ctx, ctx.present),
        )
        : where,
      order: ctx.present || root.index
        ? s.order?.map((order) =>
          order.t == 'raw'
            ? raw(
              order.sql.replaceAll(
                ctx.d.ownerKey('entity'),
                ctx.d.ownerKey(root!.comp),
              ),
              order.params,
            )
            : order
        )
        : s.order,
      joins: [
        {
          how: 'cross',
          src: raw(
            !root.index && from == '"entity"' ? from + ' not indexed' : from,
            [],
            'entity',
          ),
          // Each root row finds its entity by key, and nothing finds the root
          // through its entity: SQLite would carry an owning set on the entity
          // (`in (select …)`) over the equality into the root's index, and seek
          // it once per pair of an indexed value and a member of that set.
          on: root.index
            ? raw(`${ctx.d.ownerKey('entity')} = +${ctx.d.ownerKey(root.comp)}`)
            : raw(ctx.d.joinOn(root.comp, 'entity')),
        },
        ...o.joins.filter((j) => j.source != joining(ctx, root!.comp)).map((
          j,
        ): Join => ({
          how: !root!.index &&
              flattened(clauses).some((c) =>
                c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
                joining(ctx, c.path[0]) == j.source &&
                needs(opOf(c), c.value)
              )
            ? 'cross'
            : 'left',
          src: raw(ownedJoin(ctx, j.source, !root!.index), j.params),
          on: raw(j.on),
        })),
      ],
    }
  }
  let indexed = driven(root)
  if (!indexed) return walk ?? s
  if (ctx.walk) return indexed
  if (ctx.present && root.index && root.comp != ctx.present) {
    let present = ctx.present
    // An equality on the required component's own indexed property, which
    // its own road seeks: the few words of a conversation heard on a chat
    // platform (`.channel.name=discord`) among its every line.
    let own = ctx.d.scoped ? undefined : flattened(clauses).flatMap((c) => {
      if (
        c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
        c.path[0] != present || opOf(c) != '' || !literals(c.value)?.length
      ) return []
      let p = ctx.v.prop(present, c.path[1])
      let index = indexFor(ctx, present, c.path[1], clauses, pointsAt(ctx, c))
      let seek = index && index.n >= 4 && ctx.d.indexed?.(present, index.name)
      return p && !p.computed && !ctx.derived[c.path.join('.')] && seek
        ? [{ pred: c, src: seek }]
        : []
    })[0]
    // The same rows driven from a required component's own table: the
    // planned one's by default, whose presence the binding elided, or
    // another the statement requires, which then probes the planned one.
    let owning = (comp = present): Select => {
      let sparse = rel(from, o)
      return {
        ...sparse,
        from: raw(
          comp == present
            ? own?.src ?? ctx.d.table(present)
            : ctx.d.table(comp),
        ),
        where: comp == present
          ? sparse.where
          : and(sparse.where ?? TRUE, probed(ctx, present)),
        joins: [
          {
            how: 'cross',
            src: raw(from + ' not indexed', [], 'entity'),
            on: raw(ctx.d.joinOn(comp, 'entity')),
          },
          ...o.joins.filter((j) => j.source != joining(ctx, comp)).map((
            j,
          ): Join => ({
            how: flattened(clauses).some((c) =>
                c.kind == 'pred' && !c.not && !c.where &&
                c.path.length == 2 && joining(ctx, c.path[0]) == j.source &&
                needs(opOf(c), c.value)
              )
              ? 'cross'
              : 'left',
            src: raw(ownedJoin(ctx, j.source), j.params),
            on: raw(j.on),
          })),
        ],
      }
    }
    // A session range can hold a lifetime of entries while the required
    // replies/requests number only a handful. Conversely, a populated request
    // table must not replace a two-entry session seek. Both roads apply the
    // identical selector, ordering and page afterwards, so the choice counts
    // stored rows: never through a visibility policy, whose test it would pay
    // for each, and never planner statistics or a count kept from before.
    let cap = Math.max(64, (find<Limit>(clauses, 'limit')?.n ?? 16) * 4)
    let stored = ctx.d.owned?.(present) ?? ctx.d.table(present)
    let ranged = root.pred &&
      ['<', '<=', '>', '>='].includes(opOf(root.pred)) &&
      !ctx.visibility?.components?.[present] &&
      ctx.v.indexes(root.comp).some((i) =>
        i.props.length == 1 &&
        indexName(ctx.v, root.comp, i.props) == root.index
      )
    // The store tells whether they are many as the statement is planned
    // (`crowded`, asked again on each call of a kept statement), and the
    // statement takes that one road. One that cannot tell probes a bounded
    // prefix in the statement, and keeps both.
    //
    // A required component with an equality of its own seeks its rows by it
    // however many rows it holds, so its census measures nothing: the rows
    // that equality holds are probed instead, a bounded prefix of its index.
    //
    // A seek is no equality's few: `.deploy .created.by.person` seeks every
    // row its people ever created, 296,187 of them on the platform's store to
    // answer 1,979 releases. Many required rows send it down neither road
    // unmeasured: it drives while it reaches no more rows than they number,
    // and they drive otherwise, so either reads at most twice the smaller.
    let seek = ranged || own ? undefined : root.seek
    let many = ranged || own ? undefined : ctx.crowded?.(present, cap)
    if (many === false || many && !seek) {
      return many ? indexed : owning()
    }
    let dense: Cond = own && !ranged
      ? exists(select({
        cols: [lit(1)],
        from: raw(own.src),
        where: clause(
          { ...ctx, tables: new Set(), correlated: true },
          own.pred,
        ),
        limit: lit(1),
        offset: val(cap),
      }))
      : raw(`exists (select 1 from ${stored} limit 1 offset ?)`, [cap])
    // A masked presence count evaluates its policy per owner; keep its
    // census bounded above instead of counting the entire visible table.
    if (ranged) {
      let probe = { ...ctx, tables: new Set<string>(), correlated: true }
      // The range is every bound the query puts on the indexed property. One
      // bound alone measures the wrong side: `.created.at<NEXT` holds every
      // row ever created, so a day of usage was read by driving all 601,944
      // usage rows where the day's own range seeks 55,796.
      let at = root.pred!.path.join('.')
      let bounds = flattened(clauses).filter((c): c is Pred =>
        c.kind == 'pred' && !c.not && !c.where &&
        c.path.join('.') == at && ['<', '<=', '>', '>='].includes(opOf(c))
      )
      let range = select({
        cols: [lit(1)],
        from: raw(drawn(root)!),
        where: and(...bounds.map((c) =>
          clause(probe, c)
        )),
      })
      let kept = keptCount(ctx, present)
      let twoSided = bounds.some((c) => opOf(c).startsWith('<')) &&
        bounds.some((c) => opOf(c).startsWith('>'))
      if (!kept && twoSided) {
        // COUNT(*) reads the entire component in a Durable Object. Bound
        // the probes, and use their answer for every arm of the statement.
        // Every component the statement requires is a road of its own: the
        // planned one is only the first named where the store cannot tell
        // them apart. `.entry .usage` over a month drove Jeff's 19,063
        // entries to find 4,369 usages, and read 178,084 rows for 500 (bug
        // 42f3c35a).
        let driver = root.comp
        let comps = [
          present,
          ...new Set(
            own ? [] : flattened(clauses).flatMap((c) => requiredOwners(ctx, c))
              .filter((comp) =>
                comp != present && comp != driver && spined(ctx, comp) &&
                !ctx.visibility?.components?.[comp]
              ),
          ),
        ]
        let { road, with: counts } = rangeFirst(
          ctx,
          range,
          comps.map((comp) => ctx.d.owned?.(comp) ?? ctx.d.table(comp)),
        )
        let name = fresh(ctx, [render(road, ctx.v).sql], '__road_choice_')
        let chosen = sub(select({ cols: [col('road')], from: table(name) }))
        return roads(ctx, s, from, root.comp, page, [
          ...comps.map((comp, i): [Select, Cond] => [
            owning(comp),
            eq(chosen, lit(i + 1)),
          ]),
          [indexed, eq(chosen, lit(0))],
        ], [...counts, {
          name,
          q: select({ cols: [as(road, 'road')] }),
          materialized: true,
        }])
      }
      let population = kept ?? select({ cols: [count()], from: raw(stored) })
      dense = not(exists({ ...range, limit: lit(1), offset: sub(population) }))
    }
    if (seek) {
      let reached = render(seek(), ctx.v)
      dense = not(exists(select({
        cols: [lit(1)],
        from: raw(`(${reached.sql}) as "__reached"`, reached.params),
        limit: lit(1),
        offset: sub(headcount(ctx, present, stored)),
      })))
    }
    return roads(ctx, s, from, root.comp, page, [
      [owning(), not(dense)],
      [indexed, dense],
    ])
  }
  // An equality is no seek's few either: `.created.via=X` holds every row one
  // instrument ever wrote, 122,988 on the platform's store, read to find the
  // one its person's agents made (`.created.by.acts_for.person=Y`, bug
  // 9506f67c). The fewer drives, told apart by counting each only as far as
  // the other could matter: an equality's few are compared with what the seek
  // reaches, a seek's few drive past an equality's many, and past both the
  // seek drives while it reaches no more than `TALLIED` of the equality's.
  let rival = seeker?.seek && root.index && root.pred && !root.seek &&
      opOf(root.pred) == '' && seeker.comp == root.comp
    ? driven(seeker)
    : undefined
  if (rival) {
    let probe = { ...ctx, tables: new Set<string>(), correlated: true }
    let columns = ctx.v.indexes(root.comp).find(({ props }) =>
      indexName(ctx.v, root.comp, props) == root.index
    )?.props ?? []
    let equalities = localValues(ctx, root.comp, clauses).filter((c) =>
      c != root.pred && opOf(c) == '' && !!literals(c.value)?.length &&
      columns.includes(c.path[1]) &&
      !ctx.v.prop(root.comp, c.path[1])?.computed
    )
    let held = select({
      cols: [lit(1)],
      from: raw(drawn(root)!),
      where: and(
        clause(probe, root.pred!),
        ...equalities.map((c) =>
          clause(probe, c)
        ),
      ),
    })
    let reached = render(seeker!.seek!(), ctx.v)
    let reach = select({
      cols: [lit(1)],
      from: raw(`(${reached.sql}) as "__reached"`, reached.params),
    })
    // How many rows a road reads, counted no further than `n`.
    let tally = (q: Select, n: number) => {
      let r = render({ ...q, limit: val(n) }, ctx.v)
      return sub(select({
        cols: [count()],
        from: raw(`(${r.sql}) as "__tally"`, r.params),
      }))
    }
    let beyond = (q: Select, n: Cond) =>
      exists({ ...q, limit: lit(1), offset: n })
    let few = 64
    // An empty equality range answers the whole conjunction before either
    // road reads a reference target. A null decision leaves both limits at
    // zero. The failed Git prune search used to walk every space when the
    // queue held no failed run.
    let fewer = when([
      [not(exists({ ...held, limit: lit(1) })), lit(null)],
      [lt(tally(held, few), lit(few)), beyond(reach, tally(held, few))],
      [lt(tally(reach, few), lit(few)), lit(0)],
    ], beyond(reach, tally(held, ctx.tallied)))
    return roads(ctx, s, from, root.comp, page, [
      [indexed, fewer],
      [rival, not(fewer)],
    ])
  }
  // A range is no equality's few either: `.admin_action.operation=X` holds
  // every action of that kind the platform ever recorded, 228,953 read to
  // count the 421 a window of `.created.at` holds (bugs 56c9acc6, 7eecd554).
  // Each is counted only as far as the other could matter, and the fewer
  // drives: a window of few rows drives, an equality of few drives past a
  // window of many, and past both the window drives while it holds fewer,
  // counted to `TALLIED`.
  let windowed = !rival && ranger && root.index && root.pred && !root.seek &&
      opOf(root.pred) == '' && ranger.comp != root.comp
    ? driven(ranger)
    : undefined
  if (windowed) {
    let probe = { ...ctx, tables: new Set<string>(), correlated: true }
    let at = ranger!.pred!.path.join('.')
    let span = select({
      cols: [lit(1)],
      from: raw(drawn(ranger!)!),
      where: and(
        ...flattened(clauses).filter((c): c is Pred =>
          c.kind == 'pred' && !c.not && !c.where &&
          c.path.join('.') == at && ['<', '<=', '>', '>='].includes(opOf(c))
        ).map((c) => clause(probe, c)),
      ),
    })
    let held = select({
      cols: [lit(1)],
      from: raw(drawn(root)!),
      where: clause(probe, root.pred!),
    })
    let tally = (q: Select, n: number) => {
      let r = render({ ...q, limit: val(n) }, ctx.v)
      return sub(select({
        cols: [count()],
        from: raw(`(${r.sql}) as "__tally"`, r.params),
      }))
    }
    // A window counted to `TALLIED` is not known to hold fewer: `.created.at>T`
    // can hold millions of rows, and with its count stopped at the cap it
    // would drive past any session of more entries than that.
    let few = 64
    let narrower = when([
      [lt(tally(span, few), lit(few)), lit(1)],
      [lt(tally(held, few), lit(few)), lit(0)],
      [not(lt(tally(span, ctx.tallied), lit(ctx.tallied))), lit(0)],
    ], exists({ ...held, limit: lit(1), offset: tally(span, ctx.tallied) }))
    return roads(ctx, s, from, root.comp, page, [
      [windowed, narrower],
      [indexed, not(narrower)],
    ])
  }
  // The store's census sizes the two roads (`walks`) without reading the
  // owners, as a count of them would, billed a row each in a Durable Object:
  // the box's 19k sessions among 3.2M entities page one at a time by walking,
  // and the platform tracker's bugs page a hundred at a time by driving.
  if (walk && ctx.walks?.(ctx.present!, page)) return walk
  if (!root.index) scans.set(indexed, { key: JSON.stringify([root.comp]) })
  // A seek that consumes its one predicate alone, an equality on the index's
  // first column or a range on it (`indexFor` scores 4 or 2, plus 1 for the
  // order), reads the same rows for every arm that names it.
  else if (
    root.pred && !root.seek && !root.holders && (root.n ?? 0) >= 2 &&
    (root.n ?? 0) < 6 && !gatedList(ctx, root.pred, drawn(root)!)
  ) {
    let { path, op, value } = root.pred
    scans.set(indexed, {
      key: JSON.stringify([root.comp, root.index, path, op, value]),
      pred: root.pred,
    })
  }
  return indexed
}

// The statements that read the same rows whatever else they test
// (`indexedRelation`): every row of a component's table, no index seeking
// any, or the rows one predicate seeks in an index, with that predicate.
let scans = new WeakMap<Select, { key: string; pred?: Pred }>()

// Alternative roads to one statement's rows, each taken only while its
// condition holds: an arm whose condition fails stops at LIMIT 0 before it
// reads a row. A paged statement pages each arm in its own order too: an
// index that reads in that order then stops at the page, where the newest
// entry of a long session carrying a component read the whole session first.
let roads = (
  ctx: Ctx,
  s: Select,
  from: string,
  comp: string,
  page: number | undefined,
  arms: [Select, Cond][],
  with_?: Cte[],
): Select => {
  let gated = (q: Select, enabled: Cond) => {
    let gate = render({
      ...q,
      cols: [raw(ctx.d.ownerKey('entity') + ' as "id"')],
      // Grouping is the outer statement's: an arm grouped too hands over one
      // owner a group, and a tally counts 1 for each.
      group: undefined,
      having: undefined,
      order: page == null ? undefined : q.order,
      limit: {
        t: 'case',
        arms: [[enabled, val(page ?? -1)]],
        else: val(0),
      },
    }, ctx.v)
    return {
      t: 'select' as const,
      cols: [raw('"id"')],
      from: raw(`(${gate.sql})`, gate.params),
    }
  }
  let union = render({
    t: 'compound',
    op: 'union all',
    with: with_,
    parts: arms.map(([q, enabled]) => gated(q, enabled)),
  }, ctx.v)
  return {
    ...s,
    from: raw(`(${union.sql}) as "__selected"`, union.params),
    where: TRUE,
    joins: [
      {
        how: 'cross',
        src: raw(from, [], 'entity'),
        on: raw(`"__selected"."id" = ${ctx.d.ownerKey('entity')}`),
      },
      ...(s.joins ?? []).map((j): Join => ({
        ...j,
        // Each selected row came through its root's row, so that join is
        // inner. An outer one after a scoped spine is planned on a tiny
        // graph's statistics as a scan of the root's table per row.
        how: reads(ctx, j, comp) ? 'cross' : j.how,
        src: j.src.t == 'raw'
          ? raw(ownedJoin(ctx, j.src.sql), j.src.params)
          : j.src,
      })),
    ],
  }
}

/** A query as the statement that answers it: the one function `compile`
 * renders. */
export let bind = (ast: And, vocab: Vocab, opts: BindOpts = {}): Select =>
  bound(ast, vocab, opts, dialectOf(opts))

// The dialect a read is written in: its lists bound where the host keeps
// statements by their text (`stable`), written out where it does not.
let dialectOf = (opts: BindOpts): Dialect => opts.stable ? stableSqlite : sqlite

// The same, through a dialect of this package's own — the renamed one a rule's
// patterns are bound through (./match.ts).
type Scope = {
  visibility?: BindOpts['visibility']
  dialect?: Dialect
  /** the read overrides as the caller wrote them, before the scope laid its
   * relations over them: a screen is bound again under the scope, which lays
   * its own, so it never names a relation only this statement defines */
  derived?: Derived
  correlated?: boolean
  /** a correlated statement asked of many rows in one read (`Ctx.sifting`) */
  sifting?: boolean
  screening?: boolean
}

export let bound = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  d: Dialect,
  reads: string[] = [],
  scope?: Scope,
): Select => prepared(ast, vocab, opts, d, reads, scope).lower()

/**
 * A query bound with the paths `reads` names read beside its filter, through
 * the joins the statement makes: each path's value, and for a stored
 * reference the integer id it holds (`key`). A path reaches through
 * references the way a `.fields` projection does
 * (`speaker.recording.meeting`), so a rule's variables (./match.ts) are read
 * exactly as every other query reads them.
 *
 * It is bound correlated: a rule's pattern is one table of a join whose rows
 * come from its batch or from the pattern it joins, so each test probes the
 * row in hand. Selecting every owner of a component as a set instead reads
 * the whole of it, and under a batch's overlay (@yaks/sqlite overlay.ts) that
 * is every row the file holds, on every write.
 */
export let boundReads = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  d: Dialect,
  reads: string[],
): { select: Select; fields: Map<string, Field> } => {
  let fields = new Map<string, Field>()
  let select = prepared(
    ast,
    vocab,
    opts,
    d,
    reads,
    { correlated: true },
    undefined,
    fields,
  )
    .lower()
  return { select, fields }
}

// An entity's own reference to a row of the store's bookkeeping
// (`BindOpts.bookkeeping`) reads as nothing, as that row does: a store whose
// vocabulary declares no archetypes has no `entity.archetype` to show.
let NOTHING: DerivedProp = {
  stable: true,
  tag: 'eid',
  worn: false,
  expr: () => lit(null),
}
let unkepts = new WeakMap<Derived, Map<string, Derived>>()
let unkept = (v: Vocab, derived: Derived, kept?: readonly string[]) => {
  if (!kept?.length) return derived
  let hidden = v.props('entity').filter((p) =>
    kept.includes(v.prop('entity', p)?.ref ?? '')
  )
  if (!hidden.length) return derived
  let key = hidden.join(',')
  let cache = unkepts.get(derived)
  if (!cache) unkepts.set(derived, cache = new Map())
  let got = cache.get(key)
  if (!got) {
    cache.set(
      key,
      got = {
        ...derived,
        ...Object.fromEntries(hidden.map((p) => [`entity.${p}`, NOTHING])),
      },
    )
  }
  return got
}

// A query begun: every extension has been told (its `begin`), and the
// context it will lower in is chosen. `opts` holds the options as that context
// captured them, before any `begin` ran. A caller may reuse a proven lowering
// after this boundary (./kept.ts); falling back continues this same context,
// including its spine and the original live query/options.
export type Prepared = {
  opts: BindOpts
  spine?: string
  lower: () => Select
  /** Once lowered: whether its owners come from a disjunction's candidates,
   * which SQLite reads whole (./extend.ts `Selection.whole`). */
  whole?: () => boolean
}

// The catalog and the extensions a lowering asks, in place of the options'
// own: a caller that watches what the lowering asks of them (./kept.ts) hands
// in its watching forms, and every other option is read as the caller holds it.
/** What the lowering asks as it goes, which a kept statement records and
 * asks again (./kept.ts): the archetype catalog, the extensions, and the
 * census's choices of road. */
export type Heard = Pick<BindOpts, 'archetypes' | 'extend'> & {
  walks?: Walks
  sorts?: Sorts
  crowded?: Crowded
  numbered?: Numbered
  rarest?: Rarest
  counts?: () => Counts | undefined
}

export let prepared = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  d: Dialect = dialectOf(opts),
  reads: string[] = [],
  scope?: Scope,
  heard: Heard = { archetypes: opts.archetypes, extend: opts.extend },
  fields?: Map<string, Field>,
): Prepared => {
  // Every name as the vocabulary holds it: a component written by its
  // identity is read from its table, never a table named for the identity.
  ast = asHeld(idFragments(ast), vocab)
  d = storedIn(d, vocab)
  let schema = schemaOf(opts)
  let census = filed(opts.census, schema.absent)
  let vacant = empty(ast, vocab, opts)
  if (vacant && !reads.length) {
    return { opts, lower: () => ({ ...vacant, from: raw(d.spine) }) }
  }
  // An index the file is still owed is never named: its table is read
  // unhinted, and SQLite picks among the indexes the file has.
  let original = d
  d = {
    ...d,
    indexed: original.indexed &&
      ((comp, index) =>
        schema.unindexed(index)
          ? original.table(comp)
          : original.indexed!(comp, index)),
    archetypeSource: original.archetypeSource &&
      ((v, keyed) =>
        original.archetypeSource!(
          v,
          keyed || schema.unindexed(original.archetypeIndex?.(v) ?? ''),
        )),
  }
  d = absentDialect(d, vocab, schema.absent)
  if (opts.bookkeeping?.length && !d.discreet) {
    let { live } = d
    let kept = opts.bookkeeping
    d = {
      ...d,
      discreet: true,
      live: (owner) => {
        let alive = live(owner)
        let at = owner ?? '"entity"."id"'
        let none = kept.map((t, i) =>
          `not exists (select 1 from ${q(t)} "@kept${i}" ` +
          `where "@kept${i}"."entity" = ${at})`
        )
        return { ...alive, sql: [`(${alive.sql})`, ...none].join(' and ') }
      },
    }
  }
  if (opts.graves && !opts.visibility) {
    d = { ...d, live: () => ({ sql: '1', params: [] }) }
  }
  if (opts.visibility) {
    return visible(
      ast,
      vocab,
      opts,
      d,
      reads,
      scope?.screening,
      scope?.correlated,
      heard,
      fields,
    )
  }
  let simple = !reads.length && simplePresence(ast, vocab, opts, d)
  if (simple) {
    return {
      opts: { ...opts, now: opts.now ?? Date.now() },
      lower: () => simple,
    }
  }
  // The spine first (./spine.ts): a query that asks for a computed component's
  // entities reads that backing's rows, which no extension indexes and no
  // archetype describes.
  let backed = opts.backed ?? {}, tags = opts.tags ?? {}
  let spine = spineOf(vocab, backed, tags, ast.clauses)
  let tagged = new Set<string>()
  let ctx: Ctx = {
    v: vocab,
    fields,
    d: backedDialect(d, vocab, backed, tags, (c) => tagged.add(c), spine),
    // A property computed from a component's rows reads one with no table
    // as worn by nobody, as the dialect does.
    derived: unkept(
      vocab,
      derivedAsking(vocab, derivedOf(vocab, opts.derived), schema.absent),
      opts.bookkeeping,
    ),
    absent: opts.absent,
    schema,
    compounds: opts.compounds,
    backed,
    tags,
    tagged,
    ext: spine ? [] : heard.extend ?? [],
    now: opts.now ?? Date.now(),
    storageOrder: opts.storageOrder,
    unordered: opts.unordered,
    length: opts.length ?? LENGTH,
    tallied: opts.caps?.tallied ?? TALLIED,
    compared: opts.caps?.compared ?? COMPARED,
    tables: new Set(),
    shared: new Map(),
    identities: new WeakMap(),
    narrows: new WeakMap(),
    archetypes: spine ? undefined : heard.archetypes,
    graves: opts.graves,
    counts: heard.counts ?? opts.census?.counts,
    walks: heard.walks ??
      (census && ((comp, page) => walks(census, comp, page))),
    sorts: heard.sorts ??
      (census && ((comp, page) => sorts(census, comp, page))),
    crowded: heard.crowded ?? ((comp, n) => crowded(census, comp, n)),
    // nor any holder to have a number. The census knows only the living
    // (@yaks/sqlite's counts keep the archetypes they wear), so a read that
    // keeps the deleted asks it nothing.
    numbered: (comp) =>
      schema.absent(comp)
        ? false
        : opts.graves
        ? undefined
        : (heard.numbered ?? opts.census?.numbered)?.(comp),
    rarest: heard.rarest ??
      (census && ((comps) => rarest(census, comps))),
    spine,
    correlated: scope?.correlated,
    sifting: scope?.sifting,
    exactIds: opts.exactIds,
    eids: opts.eids,
    references: opts.references,
    visibility: scope?.visibility ?? opts.visibility,
  }
  let clauses = referenceLists(ctx, ast.clauses)
  if (clauses != ast.clauses) ast = { ...ast, clauses }
  ctx.lacks = flattened(ast.clauses).flatMap((c) => {
    let hops = lackOf(ctx, c)
    return hops ? [hops] : []
  })
  let captured: BindOpts = {
    schema,
    ...opts.compounds ? { compounds: opts.compounds } : {},
    ...opts.graves ? { graves: true } : {},
    derived: scope?.derived ?? ctx.derived,
    backed: ctx.backed,
    tags: ctx.tags,
    extend: ctx.ext,
    now: ctx.now,
    storageOrder: ctx.storageOrder,
    unordered: ctx.unordered,
    exactIds: ctx.exactIds,
    references: ctx.references,
    archetypes: ctx.archetypes,
    visibility: ctx.visibility,
    eids: ctx.eids,
  }
  let screenOpts = { ...opts, ...captured }
  let selected = (e: Extension, options: BindOpts) =>
    screenFor(ast, vocab, options, scope?.dialect ?? d, e)
  // A new query, and what the rest of it selects. An extension that remembers
  // what it resolved for one query is told here, before any clause compiles, so
  // that what a long-lived extension remembers is always this query's; one that
  // ranks asks for the screen and ranks among the rows the other clauses admit
  // (./extend.ts `Begin`, `Screen`).
  beginning(
    ctx,
    ast,
    (e) =>
      selected(e, {
        ...opts,
        eids: ctx.eids,
        ...scope
          ? { visibility: scope.visibility, derived: captured.derived }
          : {},
      }),
    (e) => selected(e, screenOpts),
    scope?.screening,
  )
  return {
    opts: captured,
    spine,
    lower: () => binding(lower(ast, ctx, reads, scope), ctx),
    whole: () => !!ctx.candidates,
  }
}

// The statement with the tags it reads bound ahead of everything else it
// defines (./derived.ts `tagged`).
let binding = (s: Select, ctx: Ctx): Select =>
  ctx.tagged.size
    ? { ...s, with: [...tagged(ctx.tags, ctx.tagged), ...s.with ?? []] }
    : s

// What a substring index finds for a `~=` test of one stored property (an
// extension's `contains`): the owners whose text may hold the needle, and
// whether they are few enough to drive a read. A text equal to a value holds
// it, so an equality no index of its own seeks is found the same way:
// `.content.body="(NO_REPLY)"` read each of an Operator store's 106,515
// bodies through its address to answer none (bug 8a5a31e1).
let grams = (
  ctx: Pick<Ctx, 'ext' | 'v' | 'worn'>,
  p: Pred,
): Found | undefined => {
  let [comp, prop] = p.path
  let op = opOf(p)
  if (
    p.path.length != 2 || comp == 'entity' || computed(ctx.v, comp) ||
    !(op == '~' && needs('~', p.value) ||
      op == '' && p.value?.kind == 'scalar' && !blank(p.value) &&
        !ctx.v.indexes(comp).some((i) => i.props[0] == prop))
  ) return
  let needle = flat(p.value)
  for (let e of ctx.ext) {
    let found = e.contains?.(comp, prop, needle, ctx.worn)
    if (found) return found
  }
}

// The components every row a query admits holds: those it requires by name
// (`.entry`), and those whose property a mandatory test needs a value of.
let wornBy = (cs: Clause[]): string[] => [
  ...new Set(
    flattened(cs).flatMap((c) =>
      c.kind == 'pred' && !c.not && !c.where && c.path[0] != 'entity' &&
        (c.path.length == 1 ? opOf(c) == EXISTS : needs(opOf(c), c.value))
        ? [c.path[0]]
        : []
    ),
  ),
]

// The owners a substring index finds for a `~=` test, when they are few
// enough to drive a read, else undefined.
let gram = (ctx: Ctx, p: Pred): Query | undefined => {
  let found = grams(ctx, p)
  return found?.few ? found.owners : undefined
}

// A substring test of a component's text that no index finds few owners for:
// answered on its own, it reads text across the whole store.
let spread = (ctx: Ctx, c: Clause): boolean =>
  c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
  c.path[0] != 'entity' && opOf(c) == '~' && needs('~', c.value) &&
  !gram(ctx, c)

// Whether an index can seek a test: an equality or a comparison of an indexed
// property, or of an entity's own id.
let indexable = (ctx: Ctx, p: Pred): boolean =>
  p.path.length == 2 && ['', '<', '<=', '>', '>='].includes(opOf(p)) &&
  (p.path[0] == 'entity' ||
    ctx.v.indexes(p.path[0]).some((i) =>
      i.props.includes(p.path[1]) &&
      covers(i.present, p.path[1], i.props[0] == p.path[1] && pointsAt(ctx, p))
    ))

let leaves = (cs: Clause[]): Pred[] =>
  cs.flatMap((c) =>
    c.kind == 'pred'
      ? [c]
      : c.kind == 'and' || c.kind == 'or'
      ? leaves(c.clauses)
      : []
  )

// Any N rows can come from at most N rows of each complete alternative. Keep
// the cap inside those indexed seeks; a UNION of whole histories defeats an
// outer LIMIT even when the caller does not ask for an order.
let limited = (ast: And, ctx: Ctx): Frag | undefined => {
  let limit = find<Limit>(ast.clauses, 'limit')
  if (
    !ctx.unordered || !limit || limit.n <= 0 || ctx.spine || ctx.correlated ||
    ctx.row || ctx.owner || ctx.visibility || ctx.eids ||
    claimed(ctx.ext, ast) ||
    ast.clauses.some((c) =>
      ['order', 'after', 'count', 'tally', 'distinct'].includes(c.kind)
    )
  ) return
  let filters = ast.clauses.filter((c) => !directive(c))
  let emptyOf = (cs: Clause[]) =>
    cs.filter((c): c is Pred =>
      c.kind == 'pred' && opOf(c) == '' && blank(c.value) &&
      !ctx.points?.has(c.path.join('.')) &&
      ctx.v.prop(c.path[0], c.path[1])?.affinity == 'text'
    )
  // Cap every disjunct before deduplicating candidates and joining the
  // entity spine. A seek into each arm can still read its whole range if the
  // outer plan chooses to materialize the candidates.
  let clauses = flattened(filters)
  if (!clauses.some((c) => c.kind == 'or') && !emptyOf(clauses).length) return
  let arms = alternatives(filters, (p) => indexable(ctx, p))
  if (!arms) return
  let choices = arms.flatMap((cs) => {
    if (
      leaves(cs).some((c) =>
        c.path.length != 2 || c.path[0] != 'entity' &&
          (!ctx.v.prop(c.path[0], c.path[1]) ||
            computed(ctx.v, c.path[0]) ||
            ctx.v.prop(c.path[0], c.path[1])?.computed ||
            ctx.derived[c.path.join('.')])
      )
    ) return []
    let empty = emptyOf(cs)
    return empty.length > 6 ? [] : [{ cs, empty }]
  })
  // An unsupported arm must never disappear from the answer.
  if (
    choices.length != arms.length ||
    choices.reduce((n, c) => n + 2 ** c.empty.length, 0) > 64
  ) return
  // An empty text test seeks one mode at a time, absent or empty, so an arm
  // is asked once for each of its tests' modes. Each asks the one statement,
  // its tests comparing with `is` to a bound null or '', so the arm is lowered
  // once and its modes bind their values into it, in place of a mark per
  // column: a parameter no other value is, found again by identity.
  let parts: Query[] = choices.flatMap(({ cs, empty }) => {
    let marks = new Map(
      empty.map((c) => [
        ctx.d.col(c.path[0], c.path[1], ctx.v)!,
        new Uint8Array(),
      ]),
    )
    let branch: Ctx = {
      ...ctx,
      d: {
        ...ctx.d,
        eq: (c, v, tag, affinity) =>
          marks.has(c) && blank(v)
            ? { sql: `${c} is ?`, params: [marks.get(c)!] }
            : ctx.d.eq(c, v, tag, affinity),
      },
      tables: new Set(),
      candidates: undefined,
      points: new Set(empty.map((c) => c.path.join('.'))),
      row: true,
    }
    let q = lower({ kind: 'and', clauses: [...cs, limit] }, branch, [])
    let arm = render({
      ...q,
      cols: [raw(`${ctx.d.ownerKey('entity')} as "id"`)],
    }, ctx.v)
    let held: Param[] = [...marks.values()]
    return held
      .reduce<boolean[][]>(
        (modes) => modes.flatMap((m) => [[...m, true], [...m, false]]),
        [[]],
      )
      .map((nils) =>
        select({
          from: from(raw(
            arm.sql,
            arm.params.map((p) => {
              let k = held.indexOf(p)
              return k < 0 ? p : nils[k] ? null : ''
            }),
            arm.table,
            arm.origin,
          )),
        })
      )
  })
  while (parts.length > ARMS) {
    parts = cut(parts, ARMS).map((parts) =>
      select({ from: from({ t: 'compound', op: 'union all', parts }) })
    )
  }
  let q: Query = parts.length == 1
    ? parts[0]
    : { t: 'compound', op: 'union all', parts }
  return render(
    select({
      distinct: true,
      from: from(q),
      limit: val(limit.n),
    }),
    ctx.v,
  )
}

// The one component a page of presence tests reads its holders from, as a
// component page does (`lower`): every filter a presence, one required.
let holders = (ctx: Ctx, filters: Clause[]): string | undefined => {
  let facets = flattened(filters).filter((c) => !wanted(c)).map((c) =>
    facetOf(ctx, c)
  )
  let required = facets.filter((f) => f?.present)
  if (!facets.every((f) => f != null) || required.length != 1) return
  let comp = required[0]!.comp
  return ctx.d.scoped || readsStored(ctx.d, ctx.v, comp) ? comp : undefined
}

// A window in the default order is the numbered entities, newest number
// first, and then the rest, newest first. Read as one ordered statement it
// sorts every entity its filter admits before it can cut the page, and a test
// no index answers (`.content.body~=`) is run on each of them: 8 s on the
// box's 701,918 contents for a page of 25 that the first few hundred hold.
// Read as its two halves, each is a walk that stops at the page: the numbered
// walk the number's index, which holds only them, and probe each entity's
// tests; the rest are read from the component a test needs, in its owners'
// order. At most twice the page is then put in order.
//
// A page past a cursor among one component's holders is read so too wherever
// the census cannot say none of them has a number: sorted by the number,
// every page of the directory's 3,769 apps read and sorted all of them (bug
// 73244693). Each half reads on from the cursor: the numbered half below the
// anchor's number, and none past an anchor with none; the rest below the
// anchor's id, or all of them past an anchor with a number (`pastById`).
// Past an anchor its reader found with no number (`After.unnumbered`) the
// numbered half is not read at all: bound below NULL it found nothing, but
// still sought each of the component's archetypes, 3,352 rows of each page of
// the directory's apps.
let halved = (ast: And, ctx: Ctx): Frag | undefined => {
  let limit = find<Limit>(ast.clauses, 'limit')
  let after = find<After>(ast.clauses, 'after')
  let num = ctx.v.prop('entity', 'num')
  if (
    !limit || limit.n <= 0 || !Number.isSafeInteger(limit.n) || ctx.half ||
    ctx.unordered || ctx.storageOrder || ctx.spine || ctx.correlated ||
    ctx.row || ctx.owner || ctx.eids || ctx.candidates || !ctx.d.owned ||
    !(ctx.d.scoped || ctx.d.spine == '"entity"') || !num || num.computed ||
    ctx.derived['entity.num'] || claimed(ctx.ext, ast) ||
    (after && !('eid' in after)) ||
    ast.clauses.some((c) =>
      ['order', 'count', 'tally', 'distinct'].includes(c.kind)
    )
  ) return
  let filters = ast.clauses.filter((c) => !directive(c))
  // An index's seek already bounds the rows the test reads.
  if (
    filters.some((c) =>
      unnumbered(ctx, c) ||
      c.kind == 'pred' && !c.not && (indexable(ctx, c) || !!gram(ctx, c))
    )
  ) return
  let scanned = filters.map((c) => swept(ctx, c)).find((comp) => comp)
  // A first page of holders is each shape's newest (`lower`), which reads
  // about a page a shape whichever half holds them.
  let held = scanned ?? (after ? holders(ctx, filters) : undefined)
  // Few holders are read whole from their component and put in order. The
  // number's walk probes every numbered entity to fill its page: a search of
  // the directory's few models (`.model.name~=gpt`) read 224,124 of them for
  // the two it found (bug 625f0460).
  if (!held || ctx.crowded?.(held, PREFIX) === false) return
  let directives = after ? [limit, after] : [limit]
  let page = (half: Ctx['half'], has: Pred): Query => {
    let q = lower({ kind: 'and', clauses: [...filters, has, ...directives] }, {
      ...ctx,
      half,
      present: half == 'unnumbered' ? held : undefined,
      tables: new Set(),
    }, [])
    let arm = render({
      ...q,
      cols: [raw(`${ctx.d.ownerKey('entity')} as "id"`)],
    }, ctx.v)
    return select({
      from: from(raw(arm.sql, arm.params, arm.table, arm.origin)),
    })
  }
  let at = (op: '!' | '='): Pred => ({
    kind: 'pred',
    path: ['entity', 'num'],
    op,
    value: op == '=' ? { kind: 'scalar', raw: '' } : null,
  })
  // Each shape's numberless holders are read off the number's index with no
  // test: only a page of bare holders (`.app`) is that. A test on them
  // (`.model.name~=gpt`) is read from the component, where it is run; read
  // off the shapes, every numberless model answered a search that matched
  // none of them.
  let lone = filters.filter((c) => !wanted(c))
  let shapes = lone.length == 1 && presenceOnly(lone[0])
    ? shaped(ctx, held)
    : undefined
  let rest = shapes
    ? unnumberedPage(ctx, shapes, limit.n, after)
    : page('unnumbered', at('='))
  return render(
    after && 'unnumbered' in after ? rest : select({
      from: from({
        t: 'compound',
        op: 'union all',
        parts: [page('numbered', at('!')), rest],
      }),
    }),
    ctx.v,
  )
}

// The unnumbered half of a page of one component's holders, where the
// catalog names the shapes wearing it: each shape's holders with no number
// stand together in the number's index (`entity(archetype, num)`), in the
// order of their ids, so each shape's are read off it from the cursor down
// and stop at the page. Driven from the component in its owners' order and
// tested for a number, the half read every holder to find the few with none:
// past a numbered cursor it is bound by nothing, and each page of the
// directory's 2,628 apps read all of them (bug 73244693).
let unnumberedPage = (
  ctx: Ctx,
  shapes: readonly number[],
  n: number,
  after?: After,
): Query => {
  let owner = ctx.d.ownerKey('entity')
  let arm = (shape: number): Frag =>
    spliced(
      `select * from (select ${owner} as "id" from ${
        ctx.d.archetypeSource!(ctx.v)
      } where ${ctx.d.archetype!()} = ? and "entity"."num" is null and `,
      { sql: '', params: [shape] },
      ctx.d.live(owner),
      ...after ? [' and ', pastById(ctx, after)] : [],
      ` order by ${owner} desc limit ${n})`,
    )
  let all = merged(shapes.map(arm), 'desc')
  return select({
    from: from(raw(`select "id" from (${all.sql}) limit ${n}`, all.params)),
  })
}

// A page in the order of an indexed property, `.order=-created.at&.limit=20`.
// Read as one statement it sorts every entity its filter admits, by the value
// and then the number and id that break its ties, before it can cut the page:
// 1.8 s for the box's 450k entries, and 4.4-5.9 s beside a substring test
// (`.content.body~=`), run on each of them. Read as two halves, the rows
// holding a value walk the property's index in its order, so SQLite sorts
// only each run of equal values by the rest and stops at the page; the rows
// without one, which sort first ascending and last descending or with
// `[last]`, are read only where the other half cannot fill the page. At most twice the page is then
// put in order. A filter another index seeks, or a needle few rows hold,
// already bounds what is sorted. A bound on the ordered property instead
// narrows the same walk, which still stops at the page.
//
// A page past a cursor is that walk alone, started at the cursor, where a
// test requires the ordered value: read any other way, it sorted every row
// past the cursor, 1.24M VM steps for a page of 20 of 20,000 things by
// `-thing.rank` under `.thing.rank` (T-166104). Without such a test, its
// halves would each need the cursor, and it is read as one statement.
let inOrder = (ast: And, ctx: Ctx): Frag | undefined => {
  let limit = find<Limit>(ast.clauses, 'limit')
  let order = find<Order>(ast.clauses, 'order')
  let after = find<After>(ast.clauses, 'after')
  if (
    !limit || limit.n <= 0 || !Number.isSafeInteger(limit.n) || !order ||
    ctx.walk !== undefined || ctx.half || ctx.unordered || ctx.storageOrder ||
    ctx.spine || ctx.correlated || ctx.row || ctx.owner || ctx.eids ||
    ctx.candidates || !ctx.d.owned || !ctx.d.indexed ||
    !(ctx.d.scoped || ctx.d.spine == '"entity"') ||
    seeksPage(ctx, ast.clauses) ||
    // a ranking claims its own order (`ranked`, below)
    claimed(ctx.ext, {
      ...ast,
      clauses: ast.clauses.filter((c) => c != order),
    }) ||
    ast.clauses.some((c) => ['count', 'tally', 'distinct'].includes(c.kind))
  ) return
  let desc = order.value.startsWith('-')
  let path = order.value.slice(Number(desc)).split('.')
  let [comp, prop] = path
  let p = ctx.v.prop(comp, prop)
  if (
    path.length != 2 || comp == 'entity' || !p || p.computed ||
    computed(ctx.v, comp) || ctx.derived[path.join('.')] ||
    ranked(ctx, path.join('.')) ||
    !ctx.d.scoped &&
      !readsStored(ctx.d, ctx.v, comp)
  ) return
  let index = indexFor(ctx, comp, prop, ast.clauses)?.name
  let filters = ast.clauses.filter((c) => !directive(c))
  // A disjunction bounds the sort when an index seeks every arm: comment
  // routing's `.comment.target=A|.comment.target=B` is a few comments, where
  // the walk read every moment for them (bug dc75b935, 10.4 s).
  let seeks = (c: Clause): boolean =>
    c.kind == 'pred'
      ? !c.not &&
        (indexable(ctx, c) && c.path.join('.') != path.join('.') ||
          !!gram(ctx, c))
      : c.kind == 'or'
      ? c.clauses.every(seeks)
      : c.kind == 'refs'
      ? c.op == '=' && !!c.value
      : c.kind == 'and' && c.clauses.some(seeks)
  if (filters.some((c) => c.kind != 'refs' && seeks(c))) return
  // Each alternative can start from its own component or seek. A global
  // order walk can scan all history for a page that these arms never fill.
  let rooted = (c: Clause): boolean =>
    seeks(c) || requiredOwners(ctx, c).some((owner) =>
      ctx.crowded?.(owner, PREFIX) === false
    ) || c.kind == 'or' && c.clauses.every(rooted)
  if (filters.some((c) => c.kind == 'or' && rooted(c))) return
  let page = (road: Partial<Ctx>, has: Pred[], n: Cond | number): Query =>
    arm(
      ctx,
      [...filters, ...has, order, ...after ? [after] : []],
      limit.n,
      road,
      n,
    )
  if (!index) return parted(ctx, comp, filters, limit, after, page)
  // A test requiring the ordered value excludes nulls already. One index
  // walk answers it, including empty text where that test admits it; there
  // is no missing-value half to scan before an ascending page.
  let required = flattened(filters).some((c) =>
    c.kind == 'pred' && !c.not && !c.where &&
    c.path.join('.') == path.join('.') && needs(opOf(c), c.value)
  )
  if (after) {
    return required
      ? render(page({ walk: { comp, index } }, [], limit.n), ctx.v)
      : undefined
  }
  // The roads below write the filters, each `.refs=` among them its own union,
  // up to four times where the ordered value is required. Where it is not, they
  // write them ten times, or twelve with the rows lacking the value first.
  let pointed = pointing(filters)
  let union = pointed.length ? referrers(ctx, [pointed[0]]) : undefined
  let copies = required ? 4 : desc || order.last ? 10 : 12
  if (union && !copied(ctx, union, pointed.length * copies)) return
  // Beside a test, fewer than a page of the component that drives the read
  // may pass it, and the walk then reads the whole index to learn so: 6 s for
  // the box's live sessions, `.session !session.ended`, among 3.5 million
  // moments (T-149664). Where the owners are few (`sorts`), the newest few of
  // them, a page of the component alone, are tested first, each as a finite
  // root (`bounded`), and only a page they cannot fill reads and sorts every
  // owner. A derived test, `.session.status=stopped`, then probes a few
  // hundred sessions rather than selecting every one: 109 ms, from 5.7 s.
  let driven = presence(ctx, ast.clauses)
  // A test of a property names its component as surely as `.session` does.
  // Unnamed, the page walked every moment for the few sessions that pass
  // `.session.operator=true !session.ended`: 34 s (bug e48e7967). Named, it
  // is the tested page of a component below.
  let unnamed = driven ? undefined : subject(ctx, filters, comp)
  if (unnamed) {
    let named: Pred = { kind: 'pred', path: [unnamed], op: '!', value: null }
    return inOrder({ ...ast, clauses: [named, ...ast.clauses] }, ctx)
  }
  let pending = pendingPresence(ctx, filters, comp, limit.n)
  let sparse = (ordered: Frag): Frag => {
    let presence = pending ?? indexedPresence(ctx, filters, comp, limit.n)
    if (!presence) return ordered
    let { walk, crowded } = presence
    return render(
      select({
        from: from({
          t: 'compound',
          op: 'union all',
          parts: [
            page({ walk }, [], crowded),
            select({
              from: from(select({
                from: raw(`(${ordered.sql})`, ordered.params),
                limit: { t: 'case', arms: [[crowded, lit(-1)]], else: lit(0) },
              })),
            }),
          ],
        }),
      }),
      ctx.v,
    )
  }
  // A path equality few rows hold, `.call.to.tool.name=X`, is read from its
  // far end (`reaching`) and those rows sorted, where the walk passes every
  // moment newer than the tool's last call: 440 MB off the box's disk for an
  // agent's two newest calls of a tool last called long ago (bug d811e007).
  // A path many rows hold, counted to `TALLIED`, keeps the walk, which fills
  // its page soon. Only an open walk is replaced: one that ends at a bound,
  // or a page the few owners make first, reads less than a few thousand
  // reached rows (bug d6f349d5).
  let sought = flattened(filters).flatMap((c) => {
    // Owners few enough to sort whole are read ahead of a join's, whose
    // own page then seeks it (`indexedRelation`).
    if (c.kind == 'join') {
      return driven && ctx.sorts?.(driven, limit.n)
        ? []
        : joinSeek(ctx, c)?.seek?.() ?? []
    }
    let hops = c.kind == 'pred' ? pathSeek(ctx, c) : undefined
    return hops ? [reaching(ctx, hops, c as Pred).owners] : []
  })[0]
  // A few required owners already bound the page. Read their paths by key
  // instead of measuring every entry the reference reaches.
  if (
    sought && driven &&
    ctx.crowded?.(driven, Math.min(Math.max(64, limit.n * FEW), PREFIX)) ===
      false
  ) {
    return render(page({ walk: null, bounded: true }, [], limit.n), ctx.v)
  }
  let seeking = (walked: Frag): Frag => {
    if (!sought) return walked
    let reached = render(sought, ctx.v)
    let many = exists(select({
      cols: [lit(1)],
      from: raw(`(${reached.sql}) as "__reached"`, reached.params),
      limit: lit(1),
      offset: lit(ctx.tallied),
    }))
    return render(
      select({
        from: from({
          t: 'compound',
          op: 'union all',
          parts: [
            page({ walk: null }, [], many),
            select({
              from: from(select({
                from: raw(`(${walked.sql})`, walked.params),
                limit: { t: 'case', arms: [[many, lit(-1)]], else: lit(0) },
              })),
            }),
          ],
        }),
      }),
      ctx.v,
    )
  }
  let tests = (c: Clause) =>
    c.kind != 'pred' || c.not || c.where || opOf(c) != 'want' &&
      !(c.path.length == 1 && c.path[0] == driven && opOf(c) == EXISTS)
  let tested = flattened(filters).some(tests)
  // A page of the component alone fills at the rate its owners come, which
  // the census tells (`walks`), and a sparse one reads and sorts its owners.
  if (driven && !tested && ctx.walks?.(driven, limit.n) === false) return
  // A bound on the ordered value at the end the walk runs toward,
  // `.used.at>=T` under `-used.at`, ends the walk there: it reads the rows the
  // bound admits and never the whole index, which is all the owners' road
  // spares it. Read from the owners, the directory's apps used in the last
  // hour read and sorted every app for 24 of them (bug 73244693). A bound
  // need not be narrow, though, and owners no more than the newest few the
  // owners' road tests first are read whole for less than any walk: two
  // comments under `.created.at>2025-01-01` walked every moment (bug
  // a2106b4d).
  let ends = flattened(filters).some((c) =>
    c.kind == 'pred' && !c.not && !c.where &&
    c.path.join('.') == path.join('.') &&
    (desc ? ['>', '>='] : ['<', '<=']).includes(opOf(c))
  )
  let stops = ends && !!driven &&
    ctx.crowded?.(driven, limit.n * FEW) !== false
  // A path seek already checks how many owners it reaches. Only reads
  // without that road need a prefix of the whole component first.
  if (
    driven && tested && !sought && !pending && !stops &&
    ctx.sorts?.(driven, limit.n)
  ) {
    // Finding the newest few in another component's order reads and sorts every
    // owner. Where archetypes answer every test, the owners passing them are
    // read by shape, which is never more: the box's 2,669 open tasks, not its
    // 19,848 tasks.
    let plain = flattened(
      filters.filter((c) => !wanted(c)).map((c) => rungs(ctx, c) ?? c),
    )
    if (driven != comp && answering(ctx, plain)?.none.length) {
      return sparse(render(page({ walk: null }, [], limit.n), ctx.v))
    }
    let few = lower(
      {
        kind: 'and',
        clauses: [
          { kind: 'pred', path: [driven], op: '!', value: null },
          order,
          { kind: 'limit', n: limit.n * FEW },
        ],
      },
      { ...ctx, tables: new Set() },
      [],
    )
    let newest = render({
      ...few,
      cols: [raw(`${ctx.d.ownerKey('entity')} as "id"`)],
    }, ctx.v)
    return sparse(ahead(
      ctx,
      page(
        { bounded: true, candidates: { ...newest, test: TRUE } },
        [],
        limit.n,
      ),
      page({ walk: null }, [], limit.n),
      limit.n,
    ))
  }
  if (required) {
    let walked = render(page({ walk: { comp, index } }, [], limit.n), ctx.v)
    return sparse(ends ? walked : seeking(walked))
  }
  let holding: Pred = { kind: 'pred', path, op: '!', value: null }
  // Blank, so it holds an empty text too, which the holding half may also read.
  let lacking: Pred = {
    kind: 'pred',
    path,
    op: '=',
    value: { kind: 'scalar', raw: '' },
  }
  // The rows lacking the value are those whose component is missing, which
  // the archetypes answer, and those holding it blank, each point of which
  // (null, and empty text) the property's index seeks. Read as one test
  // beside the component that drives the read, they were found by reading
  // every owner: 750,705 of the platform tracker's requests for none, to
  // learn that its oldest (`.request .order=created.at .limit=1`) was the
  // first the index walked. Whether they are read at all is asked once, of
  // all three.
  let column = ctx.d.col(comp, prop, ctx.v)
  let points = p.affinity == 'text' ? ['is null', "= ''"] : ['is null']
  let pinned = (point: string): Partial<Ctx> => ({
    walk: { comp, index },
    d: {
      ...ctx.d,
      eq: (c, v, tag, affinity) =>
        c == column && blank(v)
          ? { sql: `${c} ${point}`, params: [] }
          : ctx.d.eq(c, v, tag, affinity),
    },
  })
  let blanks = (n: Cond | number): Query =>
    column
      ? select({
        from: from(select({
          from: from({
            t: 'compound',
            op: 'union all',
            parts: [
              lacks(ctx, comp, filters, limit, limit.n),
              ...points.map((point) => page(pinned(point), [lacking], limit.n)),
            ],
          }),
          // Each part is its own first page in the whole order, and the
          // statement around them sorts and cuts. Cut here, before any sort,
          // the page kept whichever part SQLite read first: the rows lacking
          // the component ahead of earlier ones holding it blank.
          limit: typeof n == 'number'
            ? val(-1)
            : { t: 'case', arms: [[n, val(0)]], else: val(-1) },
        })),
      })
      : page({ walk: null }, [lacking], n)
  let halves = [
    (n: Cond | number) => page({ walk: { comp, index } }, [holding], n),
    blanks,
  ]
  let [first, rest] = desc || order.last ? halves : halves.reverse()
  // A backlink page walks the index only for an entity with many referrers
  // (`MANY`, as `lower`'s backlink page chooses). For one with few, the walk
  // passes every entity holding the property, and then every one lacking it,
  // to find so few: 102 s on a copy of the box's graph for a task's two
  // (T-148995). Those seek their referrers and sort them instead, a road of
  // its own whose limit is 0 where the walk runs, and the walk's where it
  // does not.
  let backlink = filters.find((c): c is Refs =>
    c.kind == 'refs' && c.op == '=' && !!c.value
  )
  // A component's population cannot tell how far down another component's
  // order its owners occur. When the owners are few, try a bounded index
  // prefix and sort the owners if it cannot fill the page. The directory's
  // newest app was behind enough unrelated use marks to cost 464,173 reads
  // (bug 1a79ec0453).
  if (
    driven && driven != comp && !sought && !backlink && (desc || order.last) &&
    ctx.crowded?.(driven, PREFIX) === false &&
    column &&
    resolveField({ ...ctx, tables: new Set() }, path.join('.')).expr ==
      column
  ) {
    let prefix = orderPrefix(ctx, comp, index, column, desc, limit.n)
    if (prefix) {
      return sparse(ahead(
        ctx,
        page(
          { bounded: true, candidates: { ...prefix, test: TRUE } },
          [],
          limit.n,
        ),
        page({ walk: null }, [], limit.n),
        limit.n,
      ))
    }
  }
  let held = backlink && referrers(ctx, [backlink.value!])
  let few = held && raw(
    `not exists (${held.sql} limit 1 offset ${MANY})`,
    held.params,
  )
  let lead = first(few ?? limit.n)
  let led = render(lead, ctx.v)
  let full = raw(
    `exists (${led.sql} limit 1 offset ${limit.n - 1})`,
    led.params,
  )
  let parts = [lead, rest(few ? or(few, full) : full)]
  if (few) parts.push(page({ walk: null }, [], not(few)))
  return sparse(seeking(render(
    select({
      from: from({ t: 'compound', op: 'union', parts }),
    }),
    ctx.v,
  )))
}

// A page in the order of a property no index keeps, where the filter admits
// rows without its component (`.videoqueue.status!=done
// .order=videoqueue.rank .limit=20`). Read as one statement it sorted every
// entity in the store: 208,546 rows of an app's store for a page of 20 (bug
// a8d82d0a). The rows are two parts. Those lacking the component hold no
// value, so their order is the page's own tie-break, the default order of a
// page, which reads about a page of them; those holding it are the
// component's own rows, read and sorted. A page of each, in the whole order,
// holds the whole order's page, which the statement around it sorts and cuts.
let parted = (
  ctx: Ctx,
  comp: string,
  filters: Clause[],
  limit: Limit,
  after: After | undefined,
  page: (road: Partial<Ctx>, has: Pred[], n: Cond | number) => Query,
): Frag | undefined => {
  // A filter that needs the component already reads only its rows.
  if (after || filters.some((c) => requiredOwners(ctx, c).includes(comp))) {
    return
  }
  let holding: Pred = { kind: 'pred', path: [comp], op: '!', value: null }
  return render(
    select({
      from: from({
        t: 'compound',
        op: 'union',
        parts: [
          lacks(ctx, comp, filters, limit, limit.n),
          page({ walk: null }, [holding], limit.n),
        ],
      }),
    }),
    ctx.v,
  )
}

// The first `n` rows lacking `comp` that `filters` admit, in a page's default
// order. Every one of them holds no value of the ordered property, so the
// whole order puts them in its tie-break's order, which this one is: read
// in the ordered property's order, SQLite sorted every row the store holds
// to learn they all tie. A test of the component's property that holds
// without it (`!=`, an absence) holds for each of them, and is left out.
let lacks = (
  ctx: Ctx,
  comp: string,
  filters: Clause[],
  limit: Limit,
  n: Cond | number,
): Query => {
  let lacking: Pred = {
    kind: 'pred',
    path: [comp],
    op: '=',
    value: { kind: 'scalar', raw: '' },
  }
  let kept = filters.filter((c) =>
    !(c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
      c.path[0] == comp && !needs(opOf(c), c.value))
  )
  return arm(ctx, [...kept, lacking, limit], limit.n, { walk: null }, n)
}

// Only rows strictly ahead of the prefix's last value can make a page.
// The index can cut through a tie whose entity numbers sort differently.
let orderPrefix = (
  ctx: Ctx,
  comp: string,
  index: string,
  column: string,
  desc: boolean,
  n: number,
): Frag | undefined => {
  let src = ctx.d.indexed?.(comp, index)
  let cap = Math.min(PREFIX, Math.max(64, n * FEW))
  if (!src || src == ctx.d.table(comp) || n >= cap) return
  let value = col('value')
  let prefix = share(
    ctx,
    select({
      cols: [as(raw(ctx.d.ownerKey(comp)), 'id'), as(raw(column), 'value')],
      from: raw(src),
      where: notNull(raw(column)),
      order: [raw(column + (desc ? ' desc' : ''))],
      limit: lit(cap),
    }),
    true,
  )
  return render(
    select({
      cols: [col('id')],
      from: prefix,
      where: (desc ? gt : lt)(
        value,
        sub(select({ cols: [fn(desc ? 'min' : 'max', value)], from: prefix })),
      ),
    }),
    ctx.v,
  )
}

// A reference can be far sparser than the component holding it. Probe its
// non-null index range before walking an unrelated order index. If the range
// is short, sort all its matches, so even an underfilled page needs no walk.
let indexedPresence = (ctx: Ctx, cs: Clause[], ordered: string, n: number) => {
  if (ctx.d.scoped || ctx.visibility?.entity || !ctx.d.refCol) return
  for (let c of flattened(cs)) {
    if (c.kind != 'pred' || c.path.length != 2 || opOf(c) != EXISTS) continue
    let comp = needOf(ctx, c), prop = c.path[1]
    if (
      !comp || comp == ordered || !spined(ctx, comp) ||
      ctx.v.prop(comp, prop)?.category != 'ref'
    ) continue
    let index = leading(ctx, comp, prop)
    let src = index && ctx.d.indexed?.(comp, index)
    if (!index || !src || src == ctx.d.table(comp)) continue
    let crowded = exists(select({
      cols: [lit(1)],
      from: raw(src),
      where: notNull(raw(ctx.d.refCol(comp, prop))),
      limit: lit(1),
      offset: lit(Math.min(Math.max(64, n * FEW), PREFIX)),
    }))
    return { walk: { comp, index }, crowded }
  }
}

// The archetypes that alone answer every one of `clauses`, each a presence or
// an absence, or undefined where a row must be read to test one.
let answering = (
  ctx: Ctx,
  clauses: Clause[],
): { all: string[]; none: string[]; shape: Cond } | undefined => {
  if (
    ctx.d.scoped || ctx.archetypes?.pending || !ctx.d.archetypeSource ||
    ctx.visibility
  ) return
  let all: string[] = [], none: string[] = []
  for (let c of clauses) {
    let facet = facetOf(ctx, c)
    if (!facet) return
    let named = facet.present ? all : none
    named.push(facet.comp)
  }
  let shape = byArchetype(ctx, { all, none })
  return shape ? { all, none, shape } : undefined
}

// An ordered page of pending work can seek the shapes that still wear it.
// Test the size of that set, not the history already marked as finished.
let pendingPresence = (
  ctx: Ctx,
  filters: Clause[],
  ordered: string,
  n: number,
) => {
  let found = answering(ctx, flattened(filters))
  if (!found?.all.includes(ordered) || !found.none.length) return
  let { shape } = found
  let crowded = exists(select({
    cols: [lit(1)],
    from: raw(ctx.d.archetypeSource!(ctx.v)),
    where: and(shape, cond(ctx.d.live())),
    limit: lit(1),
    offset: lit(Math.min(Math.max(64, n * FEW), PREFIX)),
  }))
  return { walk: null, crowded }
}

// One arm of a page read in parts: the ids of the rows `clauses` admit, in
// their order, read along `road`. At most `n` of them, or where `n` is a
// condition, none while it holds and `limit` otherwise.
let arm = (
  ctx: Ctx,
  clauses: Clause[],
  limit: number,
  road: Partial<Ctx>,
  n: Cond | number,
): Query => {
  let q = lower({ kind: 'and', clauses }, {
    ...ctx,
    ...road,
    tables: new Set(),
  }, [])
  let read = render({
    ...q,
    cols: [raw(`${ctx.d.ownerKey('entity')} as "id"`)],
    limit: typeof n == 'number'
      ? val(n)
      : { t: 'case', arms: [[n, val(0)]], else: val(limit) },
  }, ctx.v)
  return select({
    from: from(raw(read.sql, read.params, read.table, read.origin)),
  })
}

// A page read from a few candidates first, and from every row only where they
// do not make it. Both arms are lowered before the first is shared, so that
// only the statement's own WITH holds it, read once for the page and for
// whether it is made: `n` rows of it, which `made` (when given) also accepts.
// A page that is made stops the rest at LIMIT 0.
let ahead = (
  ctx: Ctx,
  first: Query,
  rest: Query,
  n: number,
  made?: (lead: Source) => Cond,
): Frag => {
  let lead = share(ctx, first, true)
  let full = exists(select({
    cols: [lit(1)],
    from: lead,
    limit: lit(1),
    offset: lit(n - 1),
  }))
  let stop = made ? and(full, made(lead)) : full
  return render(
    select({
      from: from({
        t: 'compound',
        op: 'union',
        parts: [
          select({ cols: [col('id')], from: lead }),
          select({
            from: from(select({
              from: from(rest),
              limit: { t: 'case', arms: [[stop, val(0)]], else: val(n) },
            })),
          }),
        ],
      }),
    }),
    ctx.v,
  )
}

// A page in the order of a ranking that says where its page lies (./extend.ts
// `Lead`), `.order=hot&.limit=400`. Read as one statement it ranks every
// entity the query admits to cut the page: 15.8 s over the box's 6.3 million.
// The lead's rows are ranked first, as a finite root, and every row only when
// fewer than a page of them pass the query, or the last of that page ranks no
// better than the lead's floor, which no other row ranks above. Coldest first
// (`.order=-hot`) has no lead.
let led = (ast: And, ctx: Ctx): Frag | undefined => {
  let limit = find<Limit>(ast.clauses, 'limit')
  let order = find<Order>(ast.clauses, 'order')
  if (
    !limit || limit.n <= 0 || !Number.isSafeInteger(limit.n) || !order ||
    order.value.startsWith('-') || ctx.walk !== undefined || ctx.half ||
    ctx.unordered || ctx.storageOrder || ctx.spine || ctx.correlated ||
    ctx.row || ctx.owner || ctx.eids || ctx.candidates || !ctx.d.owned ||
    !(ctx.d.scoped || ctx.d.spine == '"entity"') ||
    ast.clauses.some((c) =>
      ['after', 'count', 'tally', 'distinct'].includes(c.kind)
    )
  ) return
  let value = order.value, n = limit.n
  // Only the extension ranking a value leads it, so the first lead answers.
  let lead: ReturnType<Lead> = null
  for (let e of ctx.ext) lead ??= e.lead?.(value, site(ctx), n) ?? null
  if (!lead) return
  let floor = lead.floor
  let clauses = [...ast.clauses.filter((c) => !directive(c)), order]
  let rows = render(lead.rows, ctx.v)
  return ahead(
    ctx,
    arm(ctx, clauses, n, {
      bounded: true,
      candidates: { ...rows, test: TRUE },
    }, n),
    arm(ctx, clauses, n, { walk: null }, n),
    n,
    (head) =>
      gt(
        floor,
        sub(select({
          cols: [raw(`max(${ranked(ctx, value, '"__last"."id"')})`)],
          from: from(select({ cols: [col('id')], from: head }), '__last'),
        })),
      ),
  )
}

// The component a mandatory test of one of its stored properties needs, when
// its rows can drive a statement.
let spun = (ctx: Ctx, c: Pred): string | undefined => {
  let [comp] = implied(ctx, c)
  return comp && !computed(ctx.v, comp) && (ctx.d.scoped ||
      readsStored(ctx.d, ctx.v, comp))
    ? comp
    : undefined
}

// The component whose texts a mandatory substring test reads in a walk, when
// its rows can drive a statement: a test's own, or the one every alternative
// of a disjunction tests, where a substring index names more than a few owners
// for each (`union` then tests them on the row walked).
// Only a lone test was walked before, so a page of
// `(.doc.body~=graph|.doc.body~=yak)&.limit=20` tested and sorted the box's
// every doc, 11 s, where either needle alone took 0.1 s (bug 5ac5ff71).
let swept = (ctx: Ctx, c: Clause): string | undefined => {
  if (c.kind == 'or') {
    let [comp, ...rest] = c.clauses.map((x) =>
      spread(ctx, x) && grams(ctx, x as Pred)?.owners
        ? swept(ctx, x)
        : undefined
    )
    return rest.every((other) => other == comp) ? comp : undefined
  }
  return c.kind == 'pred' && opOf(c) == '~' && needs('~', c.value)
    ? spun(ctx, c)
    : undefined
}

// An unscoped count in an indexed time window needs only the two stored
// components: their keys already reference the entity. The box's 14-day
// usage count read the entity table for every usage, even those outside the
// window (bug a86a27d9cf). Count on the chosen road without reading the spine.
let countInRange = (ctx: Ctx, filters: Clause[]): Select | undefined => {
  let d = ctx.d
  if (
    ctx.candidates || ctx.visibility || d.scoped || d.spine != '"entity"' ||
    !d.indexed || !d.owned || claims(ctx, 'pred')
  ) return
  let clauses = flattened(filters)
  let owner: string | undefined
  let bounds: Pred[] = []
  for (let c of clauses) {
    let facet = facetOf(ctx, c)
    if (facet?.present && (!owner || owner == facet.comp)) owner = facet.comp
    else if (
      c.kind == 'pred' && !c.not && !c.where && c.path.length == 2 &&
      ['<', '<=', '>', '>='].includes(opOf(c))
    ) bounds.push(c)
    else return
  }
  if (!owner || !bounds.length) return
  let [comp, prop] = bounds[0].path
  if (
    comp == owner ||
    !bounds.every((b) =>
      b.path[0] == comp && b.path[1] == prop && needOf(ctx, b) == comp
    ) || tagAt(ctx.v, ctx.derived, comp, prop) != 'time' ||
    !readsStored(d, ctx.v, owner) || !readsStored(d, ctx.v, comp)
  ) return
  let index = leading(ctx, comp, prop)
  if (!index) return
  let indexed = d.indexed(comp, index)
  let stored = d.owned(owner)
  let probe = { ...ctx, tables: new Set<string>(), correlated: true }
  let range = and(...bounds.map((b) => clause(probe, b)))
  let tally = (src: string, beside: string, inner: string, outer: string) =>
    sub(select({
      cols: [count()],
      from: raw(src),
      joins: [{
        how: 'cross',
        src: raw(beside),
        on: raw(d.joinOn(inner, outer)),
      }],
      where: and(range, cond(d.live(d.ownerKey(inner)))),
    }))
  return select({
    cols: [
      as(lit(''), 'value'),
      as(
        when(
          [[
            widerThan(ctx, indexed, range, owner, stored),
            tally(stored, d.owned(comp), comp, owner),
          ]],
          tally(indexed, stored, owner, comp),
        ),
        'n',
      ),
    ],
  })
}

let lower = (
  ast: And,
  ctx: Ctx,
  reads: string[],
  scope?: Scope,
): Select => {
  let vocab = ctx.v, spine = ctx.spine
  // A required indexed scalar selects component owners before the entity
  // spine. CROSS JOIN fixes that driving order even when statistics still
  // describe the tiny graph from before history grew. INDEXED BY keeps a
  // sparse/empty range a seek rather than a scan of historical component rows.
  // Only mandatory conjunctions qualify; optional and OR arms must retain
  // their outer joins, as must derived values and alternate backing sources.
  let relation = (
    from: string,
    o: Parameters<typeof rel>[1],
    page?: number,
  ): Select => indexedRelation(ctx, ast.clauses, from, o, page)
  let finished = (s: Select): Select =>
    ctx.shared.size
      ? {
        ...s,
        with: [...ctx.shared.values()].map((r) => r.cte).concat(s.with ?? []),
      }
      : s
  let cs = ast.clauses
  let bounded = limited(ast, ctx) ?? halved(ast, ctx) ?? inOrder(ast, ctx) ??
    led(ast, ctx)
  if (bounded) {
    // These ids passed the complete predicate inside this same statement.
    // Only shaping remains; repeating the filter adds joins and lowering
    // work without narrowing the answer.
    return lower(
      {
        kind: 'and',
        clauses: cs.filter(directive),
      },
      {
        ...ctx,
        candidates: {
          ...bounded,
          test: TRUE,
          within: ctx.compounds?.length ? fewOwners(ctx, cs) : undefined,
        },
      },
      reads,
      scope,
    )
  }
  if (cs.some((c) => c.kind == 'near') && !claims(ctx, 'near')) {
    throw new Unsupported('.near', 'query extension is unavailable')
  }
  let filters = cs.filter((c) => !directive(c) || claims(ctx, c.kind))
  let holds = heldBy(
    ctx,
    find<Distinct>(cs, 'distinct') ?? find<Tally>(cs, 'tally'),
  )
  if (holds) filters.push(holds)
  let counting = find<Count>(cs, 'count')
  // A count of one physical component needs its owners and their graves,
  // without loading every archetype or joining unused entity columns.
  let counted = counting && !spine && !ctx.eids && !ctx.correlated &&
      (!ctx.visibility || ctx.d.scoped) && !reads.length && filters.length == 1
    ? facetOf(ctx, filters[0])
    : null
  let stored = scope?.dialect ?? ctx.d
  if (
    counted?.present &&
    readsStored(stored, ctx.v, counted.comp)
  ) {
    return rel(ctx.d.table(counted.comp), {
      cols: [`'' as "value"`, as(count(), 'n')],
      joins: [],
      where: cond(ctx.d.live(ctx.d.ownerKey(counted.comp))),
    })
  }
  if (counting && !spine && !ctx.eids && !ctx.correlated && !reads.length) {
    let range = countInRange(ctx, filters)
    if (range) return finished(range)
  }
  // A component page (including the platform's negative listing screen)
  // already has a keyed driving table. No catalog is needed to discover it.
  if (
    !spine && !ctx.eids && !ctx.correlated && !claims(ctx, 'pred') &&
    !ctx.half && ctx.d.owned &&
    find<Limit>(cs, 'limit')
  ) {
    ctx.present = holders(ctx, filters) ?? ctx.present
  }
  // A count plans its owners too: with none, a window on an indexed stamp
  // drives alone, and the platform store counted 10 asks created since an
  // early bound by walking 274,559 stamps (bug 98bb25c886). With them, the
  // statement reads the narrower of the window and the owners.
  if (!ctx.present && !ctx.half) {
    ctx.present = presence(ctx, filters)
  }
  ctx.paged = seeksPage(ctx, cs)
  // Each statement says for itself whether it pages in storage order: one
  // lowered inside another, with an order of its own, reads no cursor of its.
  let after = find<After>(cs, 'after')
  ctx.ownerPage = ctx.storageOrder && !spine && !find<Order>(cs, 'order') &&
      (find<Limit>(cs, 'limit') || after)
    ? {
      after: after &&
        spliced(`${ctx.d.ownerKey('entity')} > `, anchor(ctx, after)),
    }
    : undefined
  ctx.rooted = ctx.eids && {
    kind: 'pred',
    path: ['entity', 'eid'],
    op: '=',
    value: {
      kind: 'list',
      items: ctx.eids.map((raw) => ({ kind: 'scalar', raw })),
    },
  }
  let where = and(
    ...conjuncts(ctx, filters),
    ...ctx.rooted ? [clause({ ...ctx, exactIds: true }, ctx.rooted)] : [],
    cond(ctx.d.live()),
  )
  // Callers that read columns beside the filter ask for their joins here. A
  // derived value can depend on another component even when no filter does.
  for (let path of reads) {
    ctx.fields?.set(path, resolveField(ctx, path, undefined, true))
  }

  let distinct = find<Distinct>(cs, 'distinct')
  let tally = find<Tally>(cs, 'tally')

  // `.count`: how many entities the filter selects, returned under an empty
  // key so that every aggregate comes back in the same value-and-count shape.
  if (counting) {
    return finished(relation(ctx.d.spine, {
      cols: [`'' as "value"`, as(count(), 'n')],
      joins: joinsOf(ctx),
      where,
    }))
  }
  // `.distinct`/`.tally`: the values of a property, or a count per value, as
  // `tallied` counts them; an absent value, and an empty text, is dropped.
  if (distinct || tally) {
    let agg = (distinct ?? tally)!
    let { expr, tag, key } = resolveField(ctx, agg.path.join('.'))
    let counted = tallied(tag)
    if (!counted) {
      throw new Unsupported('.distinct/.tally', `over a ${tag} property`)
    }
    let value = counted == 'text' ? `cast(${expr} as text)` : expr
    // Grouped by the stored reference where there is one, so each group's eid
    // is read once: counting 2.4M entities by archetype read an eid per entity,
    // four times over, in 3.5 s, and grouped by the integer takes 0.8 s, most
    // of it the tombstone check. Else grouped and ordered by the expression,
    // never by its `value` alias: a name in GROUP BY reads a source column
    // first, and a backed spine can have one of that name (`_change.value`),
    // which grouped every change apart.
    let held = key
      ? `${key} is not null`
      : counted != 'text'
      ? `${expr} is not null`
      : `${expr} is not null and ${value} != ''`
    return finished(relation(ctx.d.spine, {
      cols: [`${value} as "value"`, ...tally ? [as(count(), 'n')] : []],
      joins: joinsOf(ctx),
      where: and(cond({ sql: held, params: [] }), where),
      group: key ?? value,
      // a reference that names no entity has no eid to count under
      having: key ? `${expr} is not null` : undefined,
      order: [value],
    }))
  }

  // An ordinary query. Ordering, then the window within it. `.order=-field` is descending, and an
  // explicit order survives a `.limit`/`.after` window: a window states how much
  // of a sequence to return, never which sequence — so a page of
  // `.order=book.price&.limit=5` is the five cheapest, not the five newest. With no
  // `.order` the sequence is newest first by entity num, as it has always been.
  // @yaks/match applies a window the same way (its parity_test pins the two
  // together). The ordered property is resolved before the joins are read off:
  // ordering by a property no filter mentions is what pulls its table in, and a
  // join list taken any earlier would not have it.
  let order = find<Order>(cs, 'order')
  let sort = order ? sortOf(ctx, order) : null
  // Shape selection happens below, after ordinary sort hooks have resolved.
  // Registered rankers may decline number order; a claimed rank retains its
  // own path, without moving the hook before this query's clauses compile.
  ctx.numberedShapePage = !!ctx.v.prop('entity', 'num') &&
    order?.value == '-entity.num' &&
    (find<Limit>(cs, 'limit')?.n ?? 0) > 0 &&
    !find<Fields>(cs, 'fields') && !find<After>(cs, 'after') &&
    !ctx.v.prop('entity', 'num')?.computed && !ctx.derived['entity.num'] &&
    !sort?.ranked
  let limit = find<Limit>(cs, 'limit')
  // Whether this store numbers its entities: @yaks/id's document declares the
  // property, so a vocabulary that loaded it has numbers and one that did not
  // has none (the spine table holds the column either way).
  let unordered = ctx.unordered && !after
  let physical = ctx.storageOrder && !sort && !!(limit || after)
  let numbered = !unordered && !physical && !ctx.spine &&
    !!ctx.v.prop('entity', 'num')
  // The cursor names its anchor by that entity's number, so a store which
  // mints none has nothing for it to name: `num < n` over a column of NULLs
  // answers with an empty page instead of saying so.
  if (after && 'n' in after && !numbered) {
    throw new Unsupported(
      '.after',
      ctx.spine
        ? `${ctx.spine} entities have no number`
        : 'this store does not number its entities',
    )
  }
  // SQLite reads `nulls last` ascending from the same index in two passes,
  // the valued rows and then the NULLs, so the order still stops at a page.
  let ordered = sort
    ? [
      `${sort.row}${sort.desc ? ' desc' : sort.last ? ' nulls last' : ''}`,
    ]
    : []
  // A window is newest first, which is what makes taking a prefix meaningful
  // and lets a `.after` cursor continue it. A complete result is oldest first:
  // it is not a page of anything, and the order the rows were written in is the
  // one sequence a caller can predict — a list reads down in the order it was
  // made. Either way the order is stated, never left to the query planner: two
  // engines, or one engine with a different index, must not return a bare
  // `.doc` in two different orders.
  //
  // The number says it where a store has one (@yaks/id is opt in, and one that
  // adopted its numbers from an export may hold them out of insert order), and
  // the spine's own id — the row order every store has — breaks its ties and
  // stands alone where there is no number at all. Left to the num column, a
  // store that mints none would be ordering by the same NULL in every row,
  // which is to say by whatever the planner chose.
  //
  // Where no entity a window can hold has a number, the number is the same
  // NULL in every row, and the id alone is its order. The box numbers no edge,
  // effect or file (none declares a prefix, @yaks/id), and sorted by a number
  // they lack, a page of `.edge.to=<eid>` read every edge to the entity (up
  // to 3,156 there), and a page of `.edge` every one of 984,053. Ordered by
  // the id, which the index the filter seeks keeps, a page reads its rows and
  // stops. An ordering and a cursor keep the number: a cursor's anchor need
  // not be one of the rows. A complete result reads every match whatever its
  // order, and asks nothing.
  let down = !physical && (sort || limit || after) ? ' desc' : ''
  // A cursor by eid keeps that order: no row has a number, so the number puts
  // them in the order of their ids alone, and a page past the anchor is the
  // rows with a smaller id (`pastById`). Kept sorting by the number, every
  // page of the directory's 3,769 apps read and sorted all of them (bug
  // 73244693).
  let byId = !sort && !!(limit || after) && !(after && 'n' in after) &&
    (ctx.half == 'unnumbered' || filters.some((c) => unnumbered(ctx, c)))
  let counts = numbered && ctx.half != 'unnumbered' && !byId
  // An order by the number already says it, in its own direction: a second
  // term saying it again in the other is noise in every page's statement.
  if (counts && sort?.row != '"entity"."num"') {
    ordered.push(`"entity"."num"${down}`)
  }
  let owner = ctx.d.ownerKey('entity')
  if (!unordered) ordered.push(`${owner}${down}`)
  // Each statement says for itself whether it pages by id, as `ownerPage`.
  ctx.idPage = numbered && byId && !!after && 'eid' in after
  let windowed = after
    ? and(
      where,
      cond(
        ctx.idPage
          ? pastById(ctx, after)
          : keyset(ctx, sort, after, numbered, physical, seekOf(ctx, cs, sort)),
      ),
    )
    : where
  // The joins the selection itself reads, taken before a projection adds its
  // own.
  let paged = joinsOf(ctx)
  // Then the projected columns, if `.fields` asked for any.
  let fields = find<Fields>(cs, 'fields')
  // A projection wider than a row is packed (./wide.ts).
  let cols: (string | Cond)[] = [
    ctx.d.membership,
    ...packed(
      1,
      (fields?.fields ?? []).map((f) => {
        let name = f.path.join('.')
        let { expr, tag } = resolveField(ctx, name, undefined, true)
        return { name, expr: raw(ctx.d.project(expr, tag)), tag }
      }),
    ),
  ]
  // A numbered component page need not sort that component's whole history.
  // Try a bounded prefix in the exact requested order. Only when it holds a
  // complete page can later entities be excluded; a sparse recent prefix takes
  // the original component-driven road instead. Population density alone says
  // nothing about where a component's newest numbered owners lie. A window in
  // the default order is the same page: newest number first, then the owner.
  // Either road selects the page's ids alone, and `.fields` projects only the
  // rows on it: the Operator's 1,000 newest of each held series, each with its
  // number and letter, sorted every belief its store held (bug 945f4afd).
  // Oldest first reads the same roads from the index's other end: the
  // platform's 250 oldest `created` read and sorted all 921,119 of its owners
  // (bug 9b5413f0).
  let numberOrder = order
    ? order.value == '-entity.num' || order.value == 'entity.num'
    : counts
  // What decides the page's rows: a projection request admits every row.
  let sifted = filters.filter((c) => !wanted(c))
  let paging = (page: Frag, ...with_: Cte[]): Select =>
    finished({
      ...rel(ctx.d.spine, { cols, joins: [], where: TRUE, order: ordered }),
      with: with_.length ? with_ : undefined,
      from: raw(`(${page.sql}) as "__number_page"`, page.params),
      joins: [
        {
          how: 'cross',
          src: raw(ctx.d.spine, [], 'entity'),
          on: raw(`"__number_page"."id" = ${owner}`),
        },
        ...fields ? linked(narrowJoins(ctx, cs, joinsOf(ctx))) : [],
      ],
    })
  // A first page of one component's owners in number order, which the roads
  // below read without sorting the component's whole history.
  let present = limit && Number.isSafeInteger(limit.n) && limit.n > 0 &&
      numberOrder && numbered && !after &&
      !vocab.prop('entity', 'num')?.computed && !ctx.derived['entity.num'] &&
      !sort?.ranked &&
      !ctx.spine && !ctx.eids && !ctx.correlated &&
      !cs.some((c) => claims(ctx, c.kind)) &&
      !reads.length && sifted.length == 1 && ctx.present &&
      facetOf(ctx, sifted[0])?.present &&
      !computed(vocab, ctx.present) && ctx.d.owned &&
      (ctx.d.scoped || ctx.d.spine == '"entity"')
    ? ctx.present
    : undefined
  if (limit && present) {
    // Ascending, every entity without a number stands first in the number
    // index as one tie, in the order of its ids, which the page breaks newest
    // first: SQLite sorted the whole tie for a page. The platform's 250
    // oldest `created` read 757,166 rows (bug 32cc435e). Read in two halves,
    // the ones without a number and the ones with, each half walks its own
    // stretch of the index in the page's order and stops at the page.
    let rising = !ordered[0].includes(' desc')
    let halves = (where: Cond): Cond[] =>
      rising
        ? [
          and(where, cond({ sql: '"entity"."num" is null', params: [] })),
          and(where, cond({ sql: '"entity"."num" is not null', params: [] })),
        ]
        : [where]
    // Each arm a page of its own, and the page the first of all of them in
    // its own order, said of the arms' columns.
    let arm = (source: string, where: Cond): Query => {
      let a = render({
        ...rel(source, {
          cols: [owner + ' as "id"', '"entity"."num" as "num"'],
          joins: paged,
          where,
          order: ordered,
        }),
        limit: val(limit.n),
      }, ctx.v)
      return select({
        cols: [raw('"id"'), raw('"num"')],
        from: raw(`(${a.sql})`, a.params),
      })
    }
    let first = (source: string, wheres: Cond[]): Select => {
      let all = render(unionAllWithin(wheres.map((w) => arm(source, w))), ctx.v)
      return paging(render({
        ...select({
          cols: [raw('"id"')],
          from: raw(`(${all.sql})`, all.params),
        }),
        order: [
          raw(ordered[0].replace('"entity"."num"', '"num"')),
          raw('"id" desc'),
        ],
        limit: val(limit.n),
      }, ctx.v))
    }
    // Where the catalog names the shapes wearing the component, each shape's
    // owners stand in its number index in the page's order: a page of each
    // shape's newest live owners is read off that index, and the page is the
    // newest of them, about a page a shape however far back the component's
    // newest owners lie. The prefix below finds a page only among the newest
    // entities: on the platform, a component none of them wore sorted its
    // whole history, 735,051 rows for 12.
    let shapes = shaped(ctx, present)
    if (shapes) {
      let key = ctx.d.archetype!()
      return first(
        ctx.d.archetypeSource!(ctx.v),
        shapes.flatMap((id) =>
          halves(and(windowed, cond({ sql: `${key} = ?`, params: [id] })))
        ),
      )
    }
    // Owners dense among the entities fill a page walking the number index
    // from the newest, each entity probed for the component, and the walk
    // stops at the page. The platform's `updated`, worn by 832 shapes and a
    // quarter of its entities but fewer of its newest 1,000, came up short in
    // the prefix below, which then sorted every one of its owners: 221,884
    // rows for 250 (bug afdb0b0d). A walk that never fills reads the whole
    // index where the owners' road reads only the owners, so it is taken where
    // it expects to read fewer rows than there are owners: `walks` of twice
    // the page. The directory's 250 newest of its 631 apps sort them.
    if (ctx.walks?.(present, 2 * limit.n)) {
      let walked = and(windowed, probed(ctx, present))
      return rising ? first(ctx.d.spine, halves(walked)) : paging(render({
        ...rel(ctx.d.spine, {
          cols: [owner + ' as "id"'],
          joins: paged,
          where: walked,
          order: ordered,
        }),
        limit: val(limit.n),
      }, ctx.v))
    }
  }
  let cap = Math.max(64, (limit?.n ?? 0) * 4)
  // The prefix is the newest entities. Ascending, the first in number order
  // are every entity without a number, sorted newest first to cut the prefix:
  // 50,000 of them cost a page of 13 a million steps. A page of owners too few
  // to walk reads them.
  if (
    limit && present && cap <= PREFIX &&
    ordered[0].includes(' desc') &&
    // If reading every owner costs less than even the prefix, seek the
    // component directly. The directory's 631 apps and 354 spaces each
    // read 1,000 recent, unrelated entities before reading their owners.
    ctx.crowded?.(present, cap) !== false
  ) {
    let prefix = fresh(ctx, [], '__number_prefix_')
    let hits = fresh(ctx, [], '__number_hits_')
    let recent = rel(ctx.d.spine, {
      cols: ['"entity".*'],
      joins: [],
      where: TRUE,
      order: [...new Set(ordered)],
    })
    let matching = rel(`${q(prefix)} as "entity"`, {
      cols: [owner + ' as "id"'],
      joins: paged,
      // Presence was elided when its component became the planned spine.
      // The prefix must test it again, through the same visibility relation.
      where: and(windowed, probed(ctx, present)),
      order: ordered,
    })
    let full = raw(`exists (select 1 from ${q(hits)} limit 1 offset ?)`, [
      limit.n - 1,
    ])
    let fallback = relation(ctx.d.spine, {
      cols: [owner + ' as "id"'],
      joins: paged,
      where: windowed,
      order: ordered,
    })
    // LIMIT, unlike WHERE, gates the whole fallback before its driving scan.
    fallback.limit = { t: 'case', arms: [[full, val(0)]], else: val(limit.n) }
    let slow = render(fallback, ctx.v)
    let selected = render({
      t: 'compound',
      op: 'union all',
      parts: [
        select({ cols: [raw('"id"')], from: raw(`${q(hits)}`), where: full }),
        select({
          cols: [raw('"id"')],
          from: raw(`(${slow.sql})`, slow.params),
        }),
      ],
    }, ctx.v)
    return paging(
      selected,
      { name: prefix, q: { ...recent, limit: val(cap) }, materialized: true },
      {
        name: hits,
        q: { ...matching, limit: val(limit.n) },
        materialized: true,
      },
    )
  }
  // SQLite computes a result column before its sorter cuts the window, so a
  // projection is read for every row the filter selects, not just the page.
  // A window with projections therefore selects its page by id first, and
  // projects only the rows on it: a 50-row page of an entity's 36,994 changes,
  // each change's transaction projected, took 200 ms read the other way and
  // takes 11 this way.
  // Identity columns already belong to the selection's entity spine. Keep
  // them on that road: paging by id and reopening both entity and the order's
  // component only repeats reads (notably for transcript shape hints). A
  // backed spine or a derived identity value still needs deferred projection.
  let identityFields = !ctx.spine && ctx.d.owned &&
    fields?.fields.every((f) =>
      f.path.length == 2 && f.path[0] == 'entity' &&
      ['eid', 'num', 'archetype'].includes(f.path[1]) &&
      !vocab.prop('entity', f.path[1])?.computed &&
      !ctx.derived[f.path.join('.')]
    )
  if (limit && fields && !identityFields) {
    let page = render({
      ...relation(ctx.d.spine, {
        cols: [owner],
        joins: paged,
        where: windowed,
        order: ordered,
      }, limit.n),
      limit: val(limit.n),
    }, ctx.v)
    // The page drives the projection, a scoped spine's too (the entity table
    // read through a visibility policy): re-selected through the selection's
    // own joins, the page's rows are found by walking its seek's whole index.
    if (
      !ctx.spine && ctx.d.owned && (ctx.d.spine == '"entity"' || ctx.d.scoped)
    ) {
      let projected = rel(ctx.d.spine, {
        cols,
        joins: narrowJoins(ctx, cs, joinsOf(ctx)),
        where: cond({ sql: '1', params: [] }),
        order: ordered,
      })
      return finished({
        ...projected,
        with: [{
          name: '__page',
          q: page,
          materialized: true,
        }],
        from: table('__page'),
        joins: [
          {
            how: 'cross',
            src: raw(ctx.d.spine, [], 'entity'),
            on: raw(`${owner} = "__page"."id"`),
          },
          ...projected.joins ?? [],
        ],
      })
    }
    return finished(relation(ctx.d.spine, {
      cols,
      joins: joinsOf(ctx),
      where: cond({ sql: `${owner} in (${page.sql})`, params: page.params }),
      order: ordered,
    }))
  }
  // A backlink page need not read every referrer. Its window is the newest
  // first, the order the number's index (or the spine's own key) already
  // keeps, so for an entity with many referrers it walks that index from the
  // newest and keeps what the referrers hold, stopping at a full page. For one
  // with few it seeks each and sorts them, as any filter does: the walk over
  // so few would pass every entity the store holds (2 s on the box's 6.9
  // million), and the seek over many reads the number of every one of them (a
  // model's 557,859, 30 s). The statement reads up to `MANY` of the referrers
  // to choose, and runs one road; the other's limit is 0, which stops it
  // before its first row. The list is read where it is used, not kept: kept,
  // it was written whole and then read whole again into the lookup.
  let [backlink, ...beside] = filters.filter((c) =>
    !(c.kind == 'pred' && c.op == '?')
  )
  let target = !beside.length && backlink?.kind == 'refs' && backlink.op == '='
    ? backlink.value
    : ''
  let held = target && limit && limit.n > 0 && Number.isSafeInteger(limit.n) &&
      !order && !after && !fields && !unordered && !physical &&
      !ctx.spine && !ctx.eids && !ctx.correlated && !reads.length &&
      !claims(ctx, 'refs') && (ctx.d.scoped || ctx.d.spine == '"entity"')
    ? referrers(ctx, [target])
    : undefined
  if (limit && held && copied(ctx, held, 4)) {
    let list = fresh(ctx, [held.sql], '__backlinks_')
    let many = raw(
      `exists (select 1 from ${q(list)} limit 1 offset ${MANY})`,
    )
    let listed = (walk: boolean) =>
      cond({
        sql: `${walk ? '+' : ''}${owner} in (select * from ${q(list)})`,
        params: [],
      })
    // The walk reads the store's own entity rows where a scoped spine lets
    // it (`admitted`), and asks the spine's relation to admit only the
    // referrers it finds. Walked through the spine, each entity's visibility
    // was tested before the list was: 3.4 s for a walk that takes 0.7 this
    // way. `+` keeps the list from driving the walk instead.
    let admits = source(ctx, 'entity')
    let walked = ctx.d.spine == `${admits} as "entity"`
      ? ctx.d.admitted
      : undefined
    let walk = rel(walked ?? ctx.d.spine, {
      cols: [owner + ' as "id"'],
      joins: [],
      where: and(
        listed(true),
        walked
          ? exists(select({
            cols: [val(1)],
            from: raw(`${admits} as "__admitted"`),
            where: eq(raw('"__admitted"."id"'), raw(owner)),
          }))
          : cond(ctx.d.live()),
      ),
      order: ordered,
    })
    let seek = rel(ctx.d.spine, {
      cols: [owner + ' as "id"'],
      joins: [],
      where: and(listed(false), cond(ctx.d.live())),
      order: ordered,
    })
    let road = (s: Select, on: boolean): Select => {
      let ran = render({
        ...s,
        limit: {
          t: 'case',
          arms: [[many, val(on ? limit.n : 0)]],
          else: val(on ? 0 : limit.n),
        },
      }, ctx.v)
      return select({
        cols: [raw('"id"')],
        from: raw(`(${ran.sql})`, ran.params),
      })
    }
    let page = render({
      t: 'compound',
      op: 'union all',
      parts: [road(walk, true), road(seek, false)],
    }, ctx.v)
    return finished({
      ...rel(ctx.d.spine, { cols, joins: [], where: TRUE, order: ordered }),
      with: [{
        name: list,
        q: raw(held.sql, held.params),
        materialized: false,
      }],
      from: raw(`(${page.sql}) as "__backlink_page"`, page.params),
      joins: [{
        how: 'cross',
        src: raw(ctx.d.spine, [], 'entity'),
        on: raw(`"__backlink_page"."id" = ${owner}`),
      }],
    })
  }
  return finished({
    ...relation(ctx.d.spine, {
      cols,
      joins: joinsOf(ctx),
      where: windowed,
      order: ordered,
    }, limit?.n),
    limit: limit ? val(limit.n) : undefined,
  })
}

// One scope's screen begun: the ids `ast` admits, lowered correlated so every
// relation the screened statement reads is the same scoped one.
export let screening = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  d: Dialect,
  heard?: Heard,
): Prepared => {
  let p = prepared(ast, vocab, opts, d, [], { correlated: true }, heard)
  return {
    ...p,
    lower: () => ({
      ...p.lower(),
      cols: [raw('"entity"."id" as "id"')],
      order: [],
    }),
  }
}

/** How a screen's statement is rendered from its scopes' clauses, the options
 * it lowers under, and the dialect: the live one or, for `ghost`, the one that
 * reads the deleted. ./kept.ts keeps it by shape. */
export type Screener = (
  ast: And,
  opts: BindOpts,
  d: Dialect,
  ghost: boolean,
) => Raw

// Visibility is a relation, not a predicate appended to the outer selection:
// every dereference, association, backlink and walk reads the same scoped
// tables. CTE values remain bound parameters, including owner identities.
export let sourceScreen = (
  vocab: Vocab,
  opts: BindOpts,
  components: string[] = [],
  lower: Screener = (ast, o, d) =>
    render(screening(ast, vocab, o, d).lower(), vocab),
): Raw | null => {
  let scopes = [
    opts.visibility?.entity,
    ...components.map((comp) => opts.visibility?.components?.[comp]),
  ].filter((q): q is string | And => !!q)
  if (!scopes.length) return null
  let clauses = scopes.flatMap((q) =>
    (typeof q == 'string' ? parse(q) : q).clauses
  )
  let d: Dialect = {
    ...dialectOf(opts),
    indexed: undefined,
    owned: undefined,
    archetype: undefined,
  }
  let screened = (dialect: Dialect, ghost = false) =>
    lower(
      { kind: 'and', clauses },
      {
        ...opts,
        exactIds: true,
        eids: undefined,
        visibility: undefined,
        archetypes: undefined,
        extend: [],
        graves: undefined,
      },
      dialect,
      ghost,
    )
  let alive = screened(d)
  // With `graves`, the deleted the scopes would have seen as they last were.
  let ghost = opts.graves ? ghostly(d, vocab, opts.backed ?? {}) : undefined
  if (!ghost) return { ...alive, closed: true }
  let dead = screened(ghost, true)
  return {
    ...raw(
      `select "id" from (${alive.sql}) union all ` +
        `select "id" from (${dead.sql})`,
      [...alive.params, ...dead.params],
    ),
    closed: true,
  }
}

// The row a derived property's owner is read through under an entity scope
// (`visibleDerived`).
let OWNER = '__derived_owner'

let scopedDerived = new WeakMap<
  Vocab,
  WeakMap<Derived, Map<string, Derived>>
>()

/** Derived expressions read relations of their own. Scope those sources even
 * when a storage gather runs outside a query's scoped CTEs. */
export let visibleDerived = (
  vocab: Vocab,
  opts: BindOpts,
  screenOf: typeof sourceScreen = sourceScreen,
): Derived => {
  let derived = derivedOf(vocab, opts.derived)
  if (!Object.keys(derived).length) return derived
  // Compile permissions with this read's inputs before sharing a gather plan.
  // The rendered screens include time bounds and resolved references, so a
  // changed scope or compilation option cannot reuse another caller's plan.
  let entity = screenOf(vocab, opts)
  let screens = new Map(
    Object.keys(opts.visibility?.components ?? {}).sort().map((name) =>
      [name, screenOf(vocab, opts, [name])] as const
    ),
  )
  let key = JSON.stringify([
    entity && inline(entity, vocab),
    ...[...screens].map((
      [name, screen],
    ) => [name, screen && inline(screen, vocab)]),
  ])
  let byVocab = scopedDerived.get(vocab)
  if (!byVocab) scopedDerived.set(vocab, byVocab = new WeakMap())
  let cache = byVocab.get(derived)
  let held = cache?.get(key)
  if (held) return held
  let allowed = new Set<Cte>()
  let relations = new Map<string, Cte>()
  let shared = (screen: Raw): string => {
    let key = inline(screen, vocab)
    let relation = relations.get(key)
    if (!relation) {
      let name = `__derive_allowed${relations.size}`
      while (vocab.comp(name)) name += '_'
      relation = {
        name,
        q: select({
          from: from(raw(screen.sql, screen.params), '__screen'),
        }),
        materialized: false,
        shared: true,
      }
      relations.set(key, relation)
    }
    allowed.add(relation)
    return relation.name
  }
  let source = (name: string, alias = name): Source => {
    if (!vocab.comp(name)) return table(name, alias)
    let screen = screens.has(name) ? screens.get(name) : entity
    let row = col(name == 'entity' ? 'id' : 'entity', alias)
    return screen
      ? from(
        select({
          cols: [star(alias)],
          from: table(name, alias),
          where: exists(select({
            cols: [lit(1)],
            from: table(shared(screen), '__allowed'),
            where: eq(col('id', '__allowed'), row),
          })),
        }),
        alias,
      )
      : table(name, alias)
  }
  // An owner read through a row the scope admits needs no screen (`ownerReads`).
  let policy = opts.visibility?.entity
  let keyed = policy && !screens.size && ownerKeyed(vocab, opts, parsed(policy))
  let scoping = <T extends Cond | Select>(node: T): T => {
    let owned = entity
      ? ownerReads(vocab, node, {
        shapes: !!keyed,
        plain: (name) => !screens.has(name),
      })
      : new Set()
    return sources(
      node,
      (name, alias, src) =>
        gated(src)
          ? src
          : owned.has(src)
          ? table(name, alias)
          : source(name, alias),
    )
  }
  // Name each permission screen once per expression. A whole read with
  // several derived properties can share the closed screen across them.
  let expression = (expr: Cond): Cond => {
    allowed = new Set()
    let scoped = scoping(expr)
    return allowed.size
      ? sub(select({ with: [...allowed], cols: [scoped] }))
      : scoped
  }
  // Under an entity scope, a derived property that reads what the scope
  // screens is read of its owner's row, screened once: each component of the
  // owner is then read through that row (`ownerReads`) rather than screened
  // at every read, and an owner the scope hides has no value at all. One that
  // reads nothing screened stays as it was written.
  let ofOwner = <T extends Cond | undefined | null>(
    owner: Cond,
    read: (owner: Cond) => T,
  ): Cond | T => {
    let c = read(owner)
    if (!c) return c
    let direct = expression(c)
    if (!entity || !allowed.size) return direct
    return sub(selection(select({
      cols: [read(col('id', OWNER))!],
      from: table('entity', OWNER),
      where: eq(col('id', OWNER), owner),
    })))
  }
  let selection = (query: Select): Select => {
    allowed = new Set()
    let scoped = scoping(query)
    return allowed.size
      ? { ...scoped, with: [...allowed, ...scoped.with ?? []] }
      : scoped
  }
  let scope = { masked: [...screens.keys()] }
  let made = Object.fromEntries(
    Object.entries(derived).map(([path, prop]) => [
      path,
      {
        ...prop,
        expr: (owner: Cond) => ofOwner(owner, (o) => prop.expr(o, scope)),
        ...prop.test
          ? {
            test: (owner: Cond, values: Cond[]) =>
              ofOwner(owner, (o) => prop.test!(o, values, scope)),
          }
          : {},
        ...prop.select
          ? {
            select: (values: Cond[]) => {
              let set = prop.select!(values, scope)
              return set && selection(set)
            },
          }
          : {},
      },
    ]),
  )
  if (!cache) byVocab.set(derived, cache = new Map())
  if (cache.size >= 128) cache.delete(cache.keys().next().value!)
  cache.set(key, made)
  return made
}

/** Each backing as a scoped read sees it (./derived.ts `Backing`). A row is
 * seen when the scope admits an entity the row tells of, under the scope of
 * the component it tells where that component has one; a deleted entity, when
 * the scope would have seen it as it last was (`ghostly`). A backing that
 * tells of no entity is seen by no scoped read. Its rows are bound when first
 * read, so a scoped read that reads no backing never binds the screens. */
export let visibleBacked = (vocab: Vocab, opts: BindOpts): Backings => {
  let backed = opts.backed ?? {}
  let names = Object.keys(opts.visibility?.components ?? {})
  if (
    !Object.keys(backed).length || !opts.visibility?.entity && !names.length
  ) return backed
  let sees: Cond | undefined
  let seen = () => {
    let within = (components: string[] = []) => {
      let screen = sourceScreen(vocab, { ...opts, graves: true }, components)
      return screen
        ? exists(select({
          cols: [lit(1)],
          from: from(screen, '__seen'),
          where: eq(col('id', '__seen'), col('about', '__about')),
        }))
        : TRUE
    }
    let entity = within()
    return names.length
      ? when(
        names.map((name) => [
          eq(col('component', '__about'), lit(name)),
          within([name]),
        ]),
        entity,
      )
      : entity
  }
  let rows = (b: Backing): Select =>
    select({
      cols: [star('__backed')],
      from: from(b.rows, '__backed'),
      where: b.about
        ? exists(select({
          cols: [lit(1)],
          from: from(b.about, '__about'),
          where: and(
            eq(col('entity', '__about'), col('entity', '__backed')),
            sees ??= seen(),
          ),
        }))
        : FALSE,
    })
  return Object.fromEntries(
    Object.entries(backed).map(([comp, b]) => {
      let held: Select | undefined
      return [comp, {
        ...b,
        get rows() {
          return held ??= rows(b)
        },
      }]
    }),
  )
}

/** `d` with the deleted for its entities, each read as it was when last
 * alive: every component as the store's history last told the entity held it
 * (the backing with `held`), or undefined where the store keeps no history. A
 * scope bound through it sees a deleted entity it would have seen as it last
 * was: a person's deleted draft is seen by its author and by no one else, a
 * deleted memory by whoever saw it. A deleted entity whose history tells of
 * nothing it held, born before the history or holding only what it leaves
 * out, could have been anything, and is seen by no scope. */
let ghostly = (
  d: Dialect,
  vocab: Vocab,
  backed: Backings,
  owner?: string,
): Dialect | undefined => {
  let history = Object.values(backed).find((b) => b.held && b.about)
  if (!history) return undefined
  let held = history.held!
  let tellers = [history.about!, ...history.told ? [history.told] : []]
  let rel = (comp: string): string => {
    if (comp == 'entity' || computed(vocab, comp)) {
      return d.source?.(comp) ?? q(comp)
    }
    let props = vocab.props(comp).flatMap((name) => {
      let p = vocab.prop(comp, name)
      return p && !p.computed
        ? [{ name, as: field(name), ref: p.category == 'ref' }]
        : []
    })
    return inline(sub(held(comp, props)), vocab)
  }
  let past = (c: string) => col(c, '__past')
  let told = (at: string) =>
    or(...tellers.map((teller) =>
      exists(select({
        cols: [lit(1)],
        from: from(teller, '__past'),
        where: and(
          eq(past('about'), raw(at)),
          notNull(past('component')),
          not(eq(past('component'), lit('entity'))),
        ),
      }))
    ))
  return {
    ...d,
    indexed: undefined,
    owned: undefined,
    archetype: undefined,
    archetypeSource: undefined,
    live: (at = owner) => {
      let alive = d.live(at)
      return {
        sql: `(not ${alive.sql} and ${
          inline(told(at ?? '"entity"."id"'), vocab)
        })`,
        params: alive.params,
      }
    },
    source: rel,
    table: (comp) =>
      comp == 'entity' ? d.table(comp) : `${rel(comp)} ${q(comp)}`,
  }
}

let scopedTally = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  base: Dialect,
  scoped: Dialect,
  reads: string[],
  visibility: NonNullable<BindOpts['visibility']>,
  ctes: Map<string, () => Cte>,
  screening: boolean,
): Select | undefined => {
  // A complete archetype tally groups the covering spine index before it
  // screens private owners. Presence-only policy arms are constant for one
  // shape; property arms read only the sparse component that owns them.
  let plain = { ...opts, visibility: undefined }
  let tally = ast.clauses.length == 1 && ast.clauses[0].kind == 'tally' &&
    ast.clauses[0].path.join('.') == 'entity.archetype'
  if (
    tally && !opts.archetypes?.pending && !reads.length && !opts.eids &&
    !opts.backed?.entity && !screening &&
    !Object.keys(visibility.components ?? {}).length &&
    !opts.extend?.some((e) =>
      ['tally', 'pred', 'and', 'or'].some((k) =>
        e.compile[k as keyof typeof e.compile]
      )
    ) && base.name == 'sqlite' && opts.archetypes
  ) {
    let policy = typeof visibility.entity == 'string'
      ? parse(visibility.entity)
      : visibility.entity
    let valid = (c: Clause): boolean => {
      if (c.kind == 'and' || c.kind == 'or') return c.clauses.every(valid)
      if (c.kind != 'pred' || c.not || c.where || c.path[0] == 'kind') {
        return false
      }
      let hops = vocab.aim(c.path.join('.'), bare(c)), h = hops[0]
      if (hops.length != 1 || h.comp == 'entity' || computed(vocab, h.comp)) {
        return false
      }
      if (!h.prop) return [EXISTS, '~', '!', ''].includes(opOf(c))
      let prop = vocab.prop(h.comp, h.prop)
      if (
        !prop || prop.computed || plain.derived?.[h.comp] ||
        plain.backed?.[h.comp] || plain.derived?.[`${h.comp}.${h.prop}`]
      ) return false
      // A reference reads through its target's visibility, which an
      // exception arm (read without one) cannot; only naming an eid holds.
      if (prop.category == 'ref') {
        return opOf(c) == '' && c.value?.kind == 'scalar' && c.value.raw != ''
      }
      return opOf(c) == EXISTS && !c.value ||
        ['', '!'].includes(opOf(c)) && c.value?.kind == 'scalar'
    }
    // What a property clause says of an entity without its component: only
    // its absence (`!x.p`) or an inequality (`.x.p!=v`) holds.
    let lacking = (p: Pred): boolean =>
      operand(p) == '' ? opOf(p) == '' : opOf(p) == '!'
    let operand = (p: Pred) => p.value?.kind == 'scalar' ? p.value.raw : ''
    if (!policy || valid(policy)) {
      let catalog = opts.archetypes
      let ids = catalog({})
      if (ids) {
        let held = new Map<string, Set<number>>()
        let needed = new Set(['tombstone'])
        let visit = (c: Clause): void => {
          if (c.kind == 'and' || c.kind == 'or') c.clauses.forEach(visit)
          else if (c.kind == 'pred') {
            needed.add(vocab.aim(c.path.join('.'), bare(c))[0].comp)
          }
        }
        if (policy) visit(policy)
        for (let name of needed) {
          let subset = catalog({ all: [name] })
          if (!subset) return
          held.set(name, new Set(subset))
        }
        let wearing = (name: string, id: number) => held.get(name)!.has(id)
        let reduced = (c: Clause, id: number): Clause => {
          if (c.kind == 'and' || c.kind == 'or') {
            let children = c.clauses.map((x) => reduced(x, id))
            let decisive = children.some((x) =>
              x.kind == (c.kind == 'and' ? 'or' : 'and') && !x.clauses.length
            )
            return decisive
              ? { kind: c.kind == 'and' ? 'or' : 'and', clauses: [] }
              : {
                kind: c.kind,
                clauses: children.filter((x) =>
                  !(x.kind == (c.kind == 'and' ? 'and' : 'or') &&
                    !x.clauses.length)
                ),
              }
          }
          let p = c as Pred, h = vocab.aim(p.path.join('.'), bare(p))[0]
          if (!h.prop) {
            return {
              kind: wearing(h.comp, id) == (opOf(p) == EXISTS || opOf(p) == '~')
                ? 'and'
                : 'or',
              clauses: [],
            }
          }
          // Its owners all wear the component, so the arm reads from that
          // component's rows, never every entity an absence would admit.
          return wearing(h.comp, id)
            ? { kind: 'and', clauses: [present(h.comp), p] }
            : { kind: lacking(p) ? 'and' : 'or', clauses: [] }
        }
        // Sets whose residual is the same test share one arm, which reads
        // only their owners.
        let groups: number[] = [],
          residuals = new Map<string, {
            residual: Clause
            ids: number[]
          }>()
        for (let id of ids) {
          if (wearing('tombstone', id)) continue
          let residual = policy
            ? reduced(policy, id)
            : { kind: 'and' as const, clauses: [] }
          if (residual.kind == 'or' && !residual.clauses.length) continue
          if (residual.kind == 'and' && !residual.clauses.length) {
            groups.push(id)
          } else {
            let key = JSON.stringify(residual)
            let same = residuals.get(key)
            if (same) same.ids.push(id)
            else residuals.set(key, { residual, ids: [id] })
          }
        }
        if (residuals.size > ARMS) return
        let exceptions = [...residuals.values()].map(({ residual, ids }) => {
          let q: And = {
            kind: 'and',
            clauses: [residual, {
              kind: 'tally',
              path: ['entity', 'archetype'],
            }],
          }
          let read = bound(
            q,
            vocab,
            { ...plain, archetypes: undefined, extend: [] },
            base,
            [],
          )
          return {
            ...read,
            where: and(
              read.where ?? TRUE,
              cond(base.among('"entity"."archetype"', ids)),
            ),
          }
        })
        let publicRows = opts.population && !plain.derived?.['entity.archetype']
          ? select({
            cols: [as(col('eid', 'entity'), 'value'), col('n', '__population')],
            from: table(opts.population, '__population'),
            joins: [{ how: 'cross', src: table('entity') }],
            where: and(
              eq(col('id', 'entity'), col('archetype', '__population')),
              gt(col('n', '__population'), lit(0)),
              cond(base.among('"__population"."archetype"', groups)),
            ),
          })
          : bound(
            ast,
            vocab,
            { ...plain, archetypes: undefined, extend: [] },
            {
              ...base,
              live: () => base.among('"entity"."archetype"', groups),
            },
            [],
          )
        let parts: Query[] = [publicRows, ...exceptions].map((q) => ({
          ...q,
          order: undefined,
        }))
        while (parts.length > ARMS) {
          parts = cut(parts, ARMS).map((parts) =>
            select({ from: from({ t: 'compound', op: 'union all', parts }) })
          )
        }
        return select({
          with: [...[...ctes.values()].map((cte) => cte()), {
            name: '__tally_groups',
            materialized: true,
            q: { t: 'compound', op: 'union all', parts },
          }],
          cols: [raw('"value"'), raw('"n"')],
          from: table('__tally_groups'),
          where: exists(
            select({
              cols: [lit(1)],
              from: raw(`${scoped.source!('entity')} as "__shape"`),
              where: eq(raw('"__shape"."eid"'), raw('"value"')),
            }),
          ),
          order: [raw('"value"')],
        })
      }
    }
  }
}

// Whether every clause reads one stored component of the owner, so a scope
// can be asked of an owner in hand rather than joined to the spine.
let ownerKeyed = (vocab: Vocab, opts: BindOpts, c: Clause): boolean => {
  if (c.kind == 'and' || c.kind == 'or') {
    return c.clauses.every((d) => ownerKeyed(vocab, opts, d))
  }
  if (c.kind != 'pred' || c.where || c.path[0] == 'kind') return false
  // A reverse association reads the entities pointing at the owner.
  if (vocab.assoc(c.path[0]) || vocab.turn(c.path) > 0) return false
  let hops = vocab.aim(c.path.join('.'), bare(c)), h = hops[0]
  return hops.length == 1 && h.comp != 'entity' &&
    !vocab.comp(h.comp)?.computed &&
    (!h.prop || !vocab.prop(h.comp, h.prop)?.computed &&
        !opts.derived?.[`${h.comp}.${h.prop}`])
}

let parsed = (scope: string | And): And =>
  typeof scope == 'string' ? parse(scope) : scope

// Whether the entity `owner` is one `scope` admits, read through `base`, with
// `opts` naming no visibility of its own.
let admitting = (
  vocab: Vocab,
  opts: BindOpts,
  scope: string | And,
  owner: Cond,
  base: Dialect,
): Cond => {
  let query = parsed(scope)
  let direct = ownerKeyed(vocab, opts, query)
  // Keyed to the owner, each component the scope reads is joined on the owner
  // in hand, held by the one row standing for the spine. Its joins are named
  // as their components are, so they never name the row they screen: one
  // read as `"text"` (a derived property's alias for `content`) would be the
  // scope's own `text` table there, joined to its right.
  let key = direct ? '"__owner"."id"' : inline(owner, vocab)
  let keyedTo: Dialect = {
    ...base,
    indexed: undefined,
    owned: undefined,
    archetype: undefined,
    ...direct
      ? {
        live: () => base.live(key),
        ownerKey: (comp: string) =>
          comp == 'entity' ? key : base.ownerKey(comp),
        joinOn: (comp: string, at: string) =>
          at == 'entity'
            ? `${base.ownerKey(comp)} = ${key}`
            : base.joinOn(comp, at),
      }
      : {},
  }
  let owners = bound(
    query,
    vocab,
    {
      ...opts,
      exactIds: true,
      eids: undefined,
      references: undefined,
      archetypes: undefined,
      extend: [],
      graves: undefined,
    },
    keyedTo,
    [],
    { correlated: true },
  )
  return exists({
    ...owners,
    ...direct
      ? { from: raw(`(select ${inline(owner, vocab)} as "id") as "__owner"`) }
      : {},
    cols: [val(1)],
    where: direct
      ? owners.where
      : and(owners.where ?? TRUE, eq(raw(base.ownerKey('entity')), owner)),
    order: [],
  })
}

// A component's rows belong to live entities, since a deleted one keeps only
// its `entity` row. So an entity scope keyed to the owner is asked of a row's
// owner where the row is read, sparing a seek of the owner's identity and its
// grave for every row: a derived property reads thousands. Undefined for any
// other scope, which a row passes through the entities it admits.
let rowAdmits = (
  vocab: Vocab,
  scope: string | And | undefined,
  plain: BindOpts,
  base: Dialect,
): ((owner: Cond) => Cond) | undefined => {
  if (!scope || !ownerKeyed(vocab, plain, parsed(scope))) return undefined
  let alive = { ...base, live: () => ({ sql: '1', params: [] }) }
  return (owner) => admitting(vocab, plain, scope, owner, alive)
}

// A source read only to choose a plan, which no scope screens (./ast.ts
// `gate`).
let gated = (src: Source): boolean => src.t == 'table' && !!src.gate

// A row joined or probed by an owner already in scope needs no second read
// of the same owner policy. A peer is spared only where its component is
// `plain`, screened by the entity's policy alone: one a component's own scope
// also screens is read through that scope whatever row it is tied to, while a
// row such a scope admits passed the entity's policy too, and vouches for its
// peers. A gate (./ast.ts `gate`) is read unscreened, so it vouches for none.
// An owner-keyed policy also admits the archetype an admitted entity names:
// its shape is read through that entity (T-148077).
let ownerReads = (
  vocab: Vocab,
  node: unknown,
  { shapes, plain }: {
    shapes: boolean
    plain: (comp: string) => boolean
  },
): Set<Source> => {
  let found = new Set<Source>()
  let required = new Set<Source>()
  let named = (src: Source) =>
    !isRaw(src) && src.t == 'table' && !src.args ? src : undefined
  let keyOf = (name: string) => name.replace(/[A-Z]/g, (c) => c.toLowerCase())
  // Whether `on` equates `alias`'s `key` with a column `of` names.
  let joined = (on: Cond | undefined, alias: string, key: string) => {
    if (on?.t != 'op' || on.op != '=' || on.parts.length != 2) return
    let [a, b] = on.parts
    if (a.t != 'col' || b.t != 'col') return
    let [mine, theirs] = a.of == alias && a.name == key ? [a, b] : [b, a]
    if (mine.of != alias || mine.name != key || !theirs.of) return
    return theirs
  }
  // What each alias in scope vouches for: the columns of it that hold the id
  // of an entity a row the query reads was admitted as. A component's row
  // vouches for its owner; a subquery or a common table expression, for each
  // column it selects as such an id, by itself or as the first of several
  // (`coalesce`).
  type Vouched = Map<string, ReadonlySet<string>>
  let NONE: ReadonlySet<string> = new Set()
  let alias = (src: Source) =>
    isRaw(src) ? undefined : src.as ?? (src.t == 'table' ? src.name : undefined)
  // What a source vouches for, among `ctes`, the relations named in scope.
  let vouching = (src: Source, outer: Vouched, ctes: Vouched) => {
    let t = named(src)
    if (t) {
      if (gated(t) || t.name == 'archetype') return NONE
      if (vocab.comp(t.name)) {
        return new Set([t.name == 'entity' ? 'id' : 'entity'])
      }
      return ctes.get(t.name) ?? NONE
    }
    return !isRaw(src) && src.t == 'from' ? selected(src.q, outer, ctes) : NONE
  }
  // The columns a query selects that hold an admitted entity's id.
  let selected = (
    q: Query,
    outer: Vouched,
    ctes: Vouched,
  ): ReadonlySet<string> => {
    if (q.t != 'select') return NONE
    // A star or raw projection can supply the same label as another column.
    // Only an explicit, unambiguous output name can carry an admitted id.
    if (!q.cols?.length || q.cols.some((c) => c.t == 'star' || isRaw(c))) {
      return NONE
    }
    let { scope } = scoped(q, outer, ctes)
    let ids = (e: Cond): boolean =>
      e.t == 'col'
        ? !!e.of && !!scope.get(keyOf(e.of))?.has(e.name)
        : e.t == 'fn' && e.name == 'coalesce' && e.args.length > 0 &&
          e.args.every(ids)
    let names = new Map<string, string | undefined>()
    for (let c of q.cols) {
      if (c.t != 'as' && c.t != 'col') continue
      let name = keyOf(c.name)
      names.set(
        name,
        !names.has(name) && ids(c.t == 'as' ? c.e : c) ? c.name : undefined,
      )
    }
    return new Set([...names.values()].filter((name) => name != null))
  }
  // A select's scope: the aliases it inherits, less those its own sources
  // hide, and what each of its own sources vouches for; and the relations
  // its common table expressions name.
  let scoped = (q: Select, outer: Vouched, ctes: Vouched) => {
    let sources = [[q.from ?? []].flat(), (q.joins ?? []).map((j) => j.src)]
      .flat()
    // A raw source can introduce an alias of its own, so only known local
    // owners are used in that query.
    let inherited: Map<string, ReadonlySet<string>> = new Map(
      sources.some(isRaw) ? undefined : outer,
    )
    for (let src of sources) {
      let a = alias(src)
      if (a) inherited.delete(keyOf(a))
    }
    let named = new Map(ctes)
    for (let c of q.with ?? []) {
      named.set(c.name, selected(c.q, inherited, named))
    }
    let scope = new Map(inherited)
    for (let src of sources) {
      let a = alias(src)
      if (a) scope.set(keyOf(a), vouching(src, inherited, named))
    }
    return { inherited, scope, named }
  }
  let walk = (value: unknown, outer: Vouched, ctes: Vouched): void => {
    if (Array.isArray(value)) return value.forEach((v) => walk(v, outer, ctes))
    if (!value || typeof value != 'object' || isRaw(value)) return
    let obj = value as Record<string, unknown>
    if (obj.t == 'select') {
      let q = obj as Select
      let joins = q.joins ?? []
      let from = [q.from ?? []].flat()
      let sources = [...from, ...joins.map((j) => j.src)]
      let { inherited, named: here } = scoped(q, outer, ctes)
      let scope: Map<string, ReadonlySet<string>> = new Map(inherited)
      let owned = new Set<Source>()
      // Each source in turn, admitted into the scope of those after it.
      let admit = (src: Source, on?: Cond) => {
        let a = alias(src)
        let t = named(src)
        if (
          t && t.name != 'archetype' && vocab.comp(t.name) &&
          !gated(t) && plain(t.name)
        ) {
          let key = t.name == 'entity' ? 'id' : 'entity'
          let tied = (p?: Cond): boolean => {
            if (p?.t == 'op' && p.op == 'and') return p.parts.some(tied)
            let col = joined(p, a!, key)
            return !!col && !!scope.get(keyOf(col.of!))?.has(col.name)
          }
          if (tied(on)) owned.add(src)
        }
        if (a) scope.set(keyOf(a), vouching(src, inherited, here))
      }
      for (let src of from) admit(src, q.where)
      // A joined row is tied by its ON or by the WHERE every row the select
      // keeps meets: the status of a session read each entry's text through a
      // cross join tied to the entry below it, and screened it again.
      for (let { src, on } of joins) {
        admit(src, on && q.where ? and(on, q.where) : on ?? q.where)
      }
      if (shapes) {
        let rows = new Set<string>()
        for (let src of sources) {
          let t = named(src)
          if (
            t && t.name != 'entity' && t.name != 'archetype' &&
            vocab.comp(t.name)
          ) rows.add(t.as ?? t.name)
        }
        let ids = new Set<string>()
        for (let { src, on } of joins) {
          let t = named(src)
          if (t?.name != 'entity') continue
          let row = joined(on, t.as ?? t.name, 'id')
          if (row?.name == 'entity' && rows.has(row.of!)) {
            owned.add(src)
            ids.add(t.as ?? t.name)
          }
        }
        for (let { src, on } of joins) {
          let t = named(src)
          if (t?.name != 'archetype') continue
          let owner = joined(on, t.as ?? t.name, 'entity')
          if (owner?.name == 'archetype' && ids.has(owner.of!)) owned.add(src)
        }
      }
      for (let src of sources) {
        // An AST node can be used in several selects. All its occurrences
        // must prove the same screen is redundant before replacing it.
        let reads = owned.has(src) ? found : required
        reads.add(src)
        walk(src, inherited, here)
      }
      walk(q.with, inherited, here)
      for (let { on } of joins) walk(on, scope, here)
      for (
        let part of [
          q.cols,
          q.where,
          q.group,
          q.having,
          q.order,
          q.limit,
          q.offset,
        ]
      ) {
        walk(part, scope, here)
      }
      return
    }
    Object.values(obj).forEach((v) => walk(v, outer, ctes))
  }
  walk(node, new Map(), new Map())
  for (let src of required) found.delete(src)
  return found
}

let visible = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  base: Dialect,
  reads: string[],
  screening = false,
  correlated = false,
  heard: Heard,
  fields?: Map<string, Field>,
): Prepared => {
  let visibility = opts.visibility!
  let plain = {
    ...opts,
    visibility: undefined,
    backed: opts.backed && visibleBacked(vocab, opts),
  }
  // Each scoped relation is named as the dialect asks for it and written when
  // the statement is lowered: a caller that keeps the statement (./kept.ts)
  // never writes them again.
  let ctes = new Map<string, () => Cte>()
  let aspects = Object.entries(visibility.components ?? {})
  let masked = !!vocab.prop('entity', 'archetype') && aspects.length > 0
  // The deleted as they last were (`ghostly`), where a backing keeps history.
  let ghost = ghostly(base, vocab, opts.backed ?? {})
  // With `graves`, the deleted the scope would have seen too.
  let permits = (scope: string | And, owner: Cond, graves = false): Cond => {
    let alive = permitted(scope, owner, base)
    return graves && ghost ? or(alive, permitted(scope, owner, ghost)) : alive
  }
  let permitted = (scope: string | And, owner: Cond, base: Dialect): Cond =>
    admitting(vocab, plain, scope, owner, base)
  let ownerAdmitted = rowAdmits(vocab, visibility.entity, plain, base)
  let source = (comp: string): string => {
    let scope = comp == 'entity'
      ? visibility.entity
      : visibility.components?.[comp]
    if (
      !scope && !(comp != 'entity' && visibility.entity) &&
      !(comp == 'entity' && masked)
    ) {
      return base.source?.(comp) ?? q(comp)
    }
    let name = `__visible_${comp}`
    if (!ctes.has(name)) {
      if (comp != 'entity' && visibility.entity) source('entity')
      let cte: Cte | undefined
      ctes.set(name, () => cte ??= admits(comp, name, scope))
    }
    return q(name)
  }
  // The rows of `comp` the visibility admits, as the relation named `name`,
  // the deleted among them where `graves` asks.
  let admits = (
    comp: string,
    name: string,
    scope: string | And | undefined,
    graves = false,
  ): Cte => {
    let query = typeof scope == 'string' ? parse(scope) : scope
    let predicates = (c: Clause): boolean =>
      c.kind == 'and' || c.kind == 'or'
        ? c.clauses.every(predicates)
        : c.kind == 'pred'
    if (comp == 'entity' && query && predicates(query) && !masked && !graves) {
      // An iterable screen can let a sparse policy component drive it
      // (T-1227). A keyed screen already has its driver. Lower the policy
      // against that key so a disjunction doesn't enumerate its candidate
      // union before testing the key.
      let ids = screening && !correlated && !opts.eids &&
        !flattened(ast.clauses).some((c) =>
          c.kind == 'pred' && !c.not && c.path.join('.') == 'entity.eid'
        )
      let selected = bound(
        query,
        vocab,
        {
          ...plain,
          exactIds: true,
          eids: undefined,
          references: undefined,
          archetypes: undefined,
          extend: [],
          graves: undefined,
        },
        base,
        [],
        { correlated: !ids },
      )
      return {
        name,
        materialized: false,
        shared: true,
        q: { ...selected, cols: [raw('"entity".*')], order: [] },
      }
    }
    let where = []
    if (comp != 'entity' && visibility.entity) {
      where.push(
        ownerAdmitted
          ? ownerAdmitted(raw('"__visible"."entity"'))
          : exists(select({
            cols: [val(1)],
            from: raw(`${source('entity')} as "__owner"`),
            where: eq(raw('"__owner"."id"'), raw('"__visible"."entity"')),
          })),
      )
    }
    if (scope) {
      where.push(permits(
        scope,
        raw(`"__visible"."${comp == 'entity' ? 'id' : 'entity'}"`),
        graves,
      ))
    }
    let cols: Cond[] | undefined
    if (comp == 'entity' && masked) {
      let hidden = aspects.map(([name, policy]) =>
        and(
          exists(select({
            cols: [val(1)],
            from: raw(`${base.source?.(name) ?? q(name)} as "__aspect"`),
            where: eq(raw('"__aspect"."entity"'), raw('"__visible"."id"')),
          })),
          not(permits(policy, raw('"__visible"."id"'))),
        )
      )
      // Every spine column but the archetype, which the mask stands in for:
      // a lettered id reads `prefix` beside `num`.
      cols = [
        ...['id', 'eid', 'num', 'prefix'].map((p) =>
          raw(`"__visible".${q(p)}`)
        ),
        raw('"__visible"."archetype" as "__stored_archetype"'),
        as(
          when([[or(...hidden), lit(null)]], raw('"__visible"."archetype"')),
          'archetype',
        ),
      ]
    }
    return {
      name,
      materialized: false,
      shared: true,
      q: select({
        cols,
        from: raw(`${base.source?.(comp) ?? q(comp)} as "__visible"`),
        where: and(...where),
      }),
    }
  }
  let entity = source('entity')
  // The entities a reference names: those the scope admits, and the deleted
  // it would have seen as they last were (`ghostly`), as @yaks/sqlite's
  // gather and reference operands name them. Without history to read, those
  // are the scoped entities themselves.
  let named = (): string => {
    if (!visibility.entity || !ghost) return entity
    let name = '__visible_named'
    if (!ctes.has(name)) {
      let cte: Cte | undefined
      ctes.set(
        name,
        () => cte ??= admits('entity', name, visibility.entity, true),
      )
    }
    return q(name)
  }
  let scoped: Dialect = {
    ...base,
    // A read asking for graves selects the deleted the scope admits too.
    spine: `${opts.graves ? named() : entity} as "entity"`,
    admitted: !masked ? base.spine : undefined,
    unmasked: masked ? base.spine : undefined,
    joined: (comp, cols) =>
      visibility.components?.[comp]
        ? `${source(comp)} as ${q(comp)}`
        : base.table(comp, cols),
    source,
    unscoped: (comp) => base.source?.(comp) ?? q(comp),
    scoped: true,
    // The scoped entity relation already excludes graves, including every
    // referenced target. Its outer selector need not probe them again.
    live: visibility.entity ? () => ({ sql: '1', params: [] }) : base.live,
    table: (comp) => `${source(comp)} as ${q(comp)}`,
    // A driving component's owner joins the scoped entity spine, so its
    // whole-entity restriction is already enforced there. Other component
    // sources, and aspect-owned drivers, still read the scoped relation.
    indexed: (comp, index) =>
      visibility.components?.[comp]
        ? `${source(comp)} as ${q(comp)}`
        : base.indexed?.(comp, index) ?? base.table(comp),
    owned: (comp) =>
      visibility.components?.[comp]
        ? `${source(comp)} as ${q(comp)}`
        : base.owned?.(comp) ?? base.table(comp),
    // A shape names unmasked components only (the catalog declines the rest),
    // so the stored archetype answers it exactly. The candidates it seeks
    // still join the scoped spine, which keeps the reader's visibility.
    archetypeSource: masked && base.archetypeSource
      ? (v, keyed) =>
        `(select "id", "archetype" as "__stored_archetype" from ${
          base.archetypeSource!(v, keyed)
        }) as "entity"`
      : base.archetypeSource,
    archetype: masked
      ? (owner) =>
        owner == null
          ? '"entity"."__stored_archetype"'
          : `(select "__a"."__stored_archetype" from ${entity} as "__a" where "__a"."id" = ${owner})`
      : base.archetype,
    col: (comp, prop, v) =>
      v.prop(comp, prop)?.category == 'ref'
        ? `(select "__re"."eid" from ${named()} as "__re" where "__re"."id" = ${
          q(comp)
        }.${q(field(prop))})`
        : base.col(comp, prop, v),
    refEq: (c, eids, negate) => refEqAt(named(), opts.stable)(c, eids, negate),
  }
  let tally = scopedTally(
    ast,
    vocab,
    heard === opts ? opts : { ...opts, ...heard },
    base,
    scoped,
    reads,
    visibility,
    ctes,
    screening,
  )
  if (tally) return { opts, lower: () => tally }
  let catalog = heard.archetypes
  let hidden = new Set(Object.keys(visibility.components ?? {}))
  let archetypes: ArchetypeSet | undefined = catalog
    ? Object.defineProperties(
      (p: Presence) =>
        [...p.all ?? [], ...p.none ?? []].some((name) => hidden.has(name))
          ? undefined
          : catalog(p),
      {
        held: { get: () => catalog.held },
        masked: { value: hidden },
        pending: { get: () => catalog.pending },
      },
    )
    : undefined
  let scope = { masked: [...hidden] }
  // A derived property's relations, each read through the scope, but for an
  // owner read through a row it admits (`ownerReads`).
  let scoping = <T extends Cond | Select>(node: T): T => {
    let owned = ownerAdmitted && !masked
      ? ownerReads(vocab, node, {
        shapes: true,
        plain: (name) => !visibility.components?.[name],
      })
      : new Set()
    return sources(
      node,
      (name, alias, src) =>
        gated(src) ? src : !vocab.comp(name) ? table(name, alias) : raw(
          `${
            owned.has(src) ? base.source?.(name) ?? q(name) : source(name)
          } as ${q(alias ?? name)}`,
        ),
    )
  }
  let inner = prepared(
    ast,
    vocab,
    {
      ...plain,
      archetypes,
      derived: Object.fromEntries(
        Object.entries(derivedOf(vocab, opts.derived)).map(([path, prop]) => [
          path,
          {
            ...prop,
            ...prop.test
              ? {
                test: (owner: Cond, values: Cond[]) => {
                  let test = prop.test!(owner, values, scope)
                  return test && scoping(test)
                },
              }
              : {},
            ...prop.select
              ? {
                select: (values: Cond[]) => {
                  let set = prop.select!(values, scope)
                  return set && scoping(set)
                },
              }
              : {},
            expr: (owner: Cond) => scoping(prop.expr(owner, scope)),
          },
        ]),
      ),
    },
    scoped,
    reads,
    {
      visibility,
      dialect: base,
      derived: derivedOf(vocab, opts.derived),
      screening,
      correlated,
    },
    {
      archetypes,
      extend: heard.extend,
      walks: heard.walks,
      crowded: heard.crowded,
      numbered: heard.numbered,
      rarest: heard.rarest,
      counts: heard.counts,
    },
    fields,
  )
  return {
    ...inner,
    lower: () => {
      let out = inner.lower()
      return {
        ...out,
        with: [...[...ctes.values()].map((cte) => cte()), ...out.with ?? []],
      }
    },
  }
}

// One `.order=` value, read two ways: over the selected row (through the joins
// the binder already made) and over the `.after` anchor row (a correlated read
// on its owner id). Both come from one place, so a cursor can never page down a
// different sequence from the one being ordered.
//
// A leading '-' means descending; the rest is offered to the extensions first —
// a ranking (`.order=similar`) names no property, so only the package holding
// the ranks can express it — and routes to a property when no extension claims
// it. (An in-memory matcher would sort these in JavaScript; compiling them into
// the statement is what this representation adds.)
//
// `last` (`.order[last]=`) puts the rows with no value after the rest either
// way. Descending already does, so it changes only an ascending order.
type Sort = {
  row: string
  at: (owner: string) => string
  desc: boolean
  last: boolean
  ranked?: boolean
  // The property it orders by, as `comp.prop`, where a ranking claims none.
  field?: string
}
let sortOf = (ctx: Ctx, { value, last }: Order): Sort => {
  let desc = value.startsWith('-')
  let field = desc ? value.slice(1) : value
  let rank = ranked(ctx, field)
  if (rank) {
    return {
      row: rank,
      at: (o) => ranked(ctx, field, o)!,
      desc,
      last: desc,
      ranked: true,
    }
  }
  let row = resolveField(ctx, field).expr
  let hops = ctx.v.aim(field)
  let leaf = hops[hops.length - 1]
  return {
    row,
    at: (o) => resolveField(ctx, field, o).expr,
    desc,
    last: desc || !!last,
    field: hops.length == 1 ? `${leaf.comp}.${leaf.prop}` : undefined,
  }
}

let ranked = (ctx: Ctx, field: string, owner?: string): string | null => {
  for (let e of ctx.ext) {
    let expr = e.order?.(field, site(ctx, owner))
    if (expr) return inline(expr, ctx.v)
  }
  return null
}

// The anchor's own row, found by its number or eid. The cursor is bound like
// any other value, so every page of one query is the same statement, prepared
// once: a pool passing a backlog pages one handler's runs at a time.
let anchorWhere = (after: After): Frag =>
  'n' in after
    ? { sql: `"__cur"."num" = ?`, params: [after.n] }
    : { sql: `"__cur"."eid" = ?`, params: [after.eid] }
let anchor = (ctx: Ctx, after: After, field = 'id'): Frag => {
  let where = anchorWhere(after)
  return {
    sql: `(select "__cur".${q(field)} from ${
      source(ctx, 'entity')
    } as "__cur" where ${where.sql})`,
    params: where.params,
  }
}

// Text and fragments in order, as one fragment whose parameters follow its
// text.
let spliced = (...parts: (string | Frag)[]): Frag => ({
  sql: parts.map((p) => typeof p == 'string' ? p : p.sql).join(''),
  params: parts.flatMap((p) => typeof p == 'string' ? [] : p.params),
})

// An order's value at the anchor. The order hook takes the anchor's owner as
// text and writes it into an expression as many times as it needs it, so the
// anchor's parameters come once for every time it did.
let atAnchor = (sort: Sort, owner: Frag): Frag => {
  let sql = sort.at(owner.sql)
  let times = sql.split(owner.sql).length - 1
  return {
    sql,
    params: Array.from({ length: times }, () => owner.params).flat(),
  }
}

// `.after` as a keyset condition over the effective order: the rows strictly
// past the anchor's own place in it, with the spine breaking ties
// (descending, so that an unordered window still reads newest first). Absent
// values sort first when ascending — SQLite puts NULLs first, and @yaks/match
// does the same — unless the order puts them last (`.order[last]=`, and every
// descending order), where a row with no value is past any anchor with one.
// Comparing anything to NULL yields NULL rather than a boolean, so each null
// case is written out.
//
// The fallbacks follow from the keyset rather than being special cases: an
// anchor that no longer matches the query still has an order value to page
// from, one with no value pages by its num alone (the tie branch), and one that
// names no entity leaves the condition true, which is the first page.
let keyset = (
  ctx: Ctx,
  sort: Sort | null,
  after: After,
  numbered: boolean,
  physical = false,
  seek: Seek | null = null,
): Frag => {
  if (ctx.spine && 'eid' in after) {
    return backedKeyset(ctx, sort, after.eid, seek)
  }
  let owner = anchor(ctx, after)
  if (physical) return spliced(`${ctx.d.ownerKey('entity')} > `, owner)
  let exists = spliced(
    `exists (select 1 from ${source(ctx, 'entity')} as "__cur" where `,
    anchorWhere(after),
    ')',
  )
  let num = () => anchor(ctx, after, 'num')
  let tie: Frag = 'n' in after
    ? { sql: `"entity"."num" < ?`, params: [after.n] }
    : numbered
    ? spliced(
      '("entity"."num" < ',
      num(),
      ' or ("entity"."num" is null and ',
      num(),
      ' is not null) or ("entity"."num" is ',
      num(),
      ' and "entity"."id" < ',
      owner,
      '))',
    )
    : spliced('"entity"."id" < ', owner)
  if (!sort) {
    if ('n' in after) return tie
    let open = spliced('(not ', exists, ' or ', tie, ')')
    return seek && numbered
      ? spliced(
        seekFrom(seek, '"entity"."num"', true, num(), exists),
        ' and ',
        open,
      )
      : open
  }
  return past(sort, atAnchor(sort, owner), exists, tie, seek)
}

// `.after` over rows none of which has a number, in a store that numbers
// others: past an anchor with no number either, the rows with a smaller id;
// past one with a number, every row, since descending puts the rows with
// none after every number; and past an anchor that names nothing, every row,
// the first page. One bound on the id, never an OR of cases, so the index
// that orders the page starts its walk there.
let pastById = (ctx: Ctx, after: After): Frag =>
  spliced(
    `${ctx.d.ownerKey('entity')} < coalesce((select case when ` +
      `"__cur"."num" is null then "__cur"."id" end from ${
        source(ctx, 'entity')
      } as "__cur" where `,
    anchorWhere(after),
    `), ${Number.MAX_SAFE_INTEGER})`,
  )

// A shape's arms, each read in its owners' order `dir` and begun at the
// page's cursor: one bound on the owner's id that each archetype's index
// seeks. The keyset still decides the page; past an anchor that names nothing,
// the bound is open, as the keyset is on the first page.
let armsPast = (
  ctx: Ctx,
  arms: Frag[],
  clauses: Clause[],
  dir: 'asc' | 'desc',
): Frag[] => {
  let after = find<After>(clauses, 'after')
  if (
    !ctx.shapeCandidates || ctx.spine || !after || !('eid' in after) ||
    find<Order>(clauses, 'order')
  ) return arms
  let bound = spliced(
    `${ctx.d.ownerKey('entity')} ${dir == 'desc' ? '<' : '>'} coalesce(`,
    anchor(ctx, after),
    `, ${dir == 'desc' ? Number.MAX_SAFE_INTEGER : -1})`,
  )
  return arms.map((arm) => spliced(arm, ' and ', bound))
}

// The order's column, where every row the query admits holds a value in it:
// a test of the property beside the rest that no row without one passes
// (`.entity.num`, `.created.at>…`). Only then can the keyset say where the
// page starts in a way SQLite seeks to, below. A column read through an
// expression has no index to seek, and asks nothing.
type Seek = { affinity: string }
let seekOf = (ctx: Ctx, cs: Clause[], sort: Sort | null): Seek | null => {
  let field = sort ? sort.field : 'entity.num'
  if (!field || (sort && !/^"[^"]+"\."[^"]+"$/.test(sort.row))) return null
  let [comp, prop] = field.split('.')
  let p = ctx.v.prop(comp, prop)
  if (
    !p || p.computed || ctx.derived[field] || p.category == 'ref' ||
    !['text', 'integer', 'real'].includes(p.affinity)
  ) return null
  let tests = flattened(cs).some((c) => {
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length != 2 ||
      !needs(opOf(c), c.value)
    ) return false
    try {
      let hops = ctx.v.aim(c.path.join('.'), bare(c))
      let leaf = hops[hops.length - 1]
      return hops.length == 1 && `${leaf.comp}.${leaf.prop}` == field
    } catch {
      return false // a name that does not route: clause() owns the refusal
    }
  })
  return tests ? { affinity: p.affinity } : null
}

// The keyset's own condition is an OR of null cases, which SQLite reads by
// walking the order's index from its start, past every row the cursor has
// already passed: a store mover's 50-row page on yak/git read one row for
// every row its rule had moved (T-166061). Where the query holds a value in
// the order's column, no row past the anchor lies beyond the anchor's own
// value, and that bound, beside the rest, is a range SQLite starts the walk
// at. An anchor that names nothing bounds nothing, the first page: the value
// past every other stands in (a blob sorts above any number or text, and
// nothing sorts below the empty text in a text column or below -Infinity in a
// numeric one). So does an anchor with no value where the absent sort first,
// since every row with one is past it. Where they sort last (`none`), no row
// with a value is past it, and the bound is NULL, a range SQLite reads no row
// of: the directory's meter paged its 3,769 apps, nearly none numbered, and
// each page past an unnumbered app walked every numbered entity, 4,359 rows,
// to find none (bug 73244693).
//
// The query's own test may bound the same side, as `.thing.rank>-1000` does
// an ascending page, and SQLite starts a walk at only one bound of a side: of
// two it judges alike, the one written first, which is the query's. That walk
// read every row before the cursor (T-166104). `likelihood` tells SQLite this
// bound is the narrow one, wherever it stands.
let seekFrom = (
  seek: Seek,
  v: string,
  desc: boolean,
  a: Frag,
  none: Frag | null,
): Frag => {
  let edge = desc ? "x'ff'" : seek.affinity == 'text' ? "''" : '-9e999'
  return spliced(
    `likelihood(${v} ${desc ? '<=' : '>='} coalesce(`,
    a,
    ', ',
    ...none ? ['case when ', none, ` then null else ${edge} end`] : [edge],
    '), 0.001)',
  )
}

// Past the anchor in an explicit order: its value first, the tie after.
let past = (
  sort: Sort,
  a: Frag,
  exists: Frag,
  tie: Frag,
  seek: Seek | null = null,
): Frag => {
  let v = sort.row
  let to = sort.desc ? '<' : '>'
  let beyond = sort.last
    ? spliced(`(${v} is null and `, a, ` is not null) or ${v} ${to} `, a)
    : spliced('(', a, ` is null and ${v} is not null) or ${v} ${to} `, a)
  let open = spliced(
    '(not ',
    exists,
    ' or ',
    beyond,
    ` or (${v} is `,
    a,
    ' and ',
    tie,
    '))',
  )
  let none = sort.last ? exists : null
  return seek
    ? spliced(seekFrom(seek, v, sort.desc, a, none), ' and ', open)
    : open
}

// The same keyset on a backed spine, whose eid is its id written out: the
// anchor is that id, and there is no number to page by. An eid that is not
// one of the spine's names nothing, which is the first page.
let backedKeyset = (
  ctx: Ctx,
  sort: Sort | null,
  eid: string,
  seek: Seek | null,
): Frag => {
  let id = idOf(backingOf(ctx.backed, ctx.tags, ctx.spine!).tag, eid)
  if (id == null) return { sql: '1', params: [] }
  let key = ctx.d.ownerKey('entity')
  let exists = spliced(
    `exists (select 1 from ${source(ctx, ctx.spine!)} as "__cur" where `,
    { sql: `"__cur"."entity" = ?`, params: [id] },
    ')',
  )
  // Written so an order hook's expression can be searched for it.
  let owner: Frag = { sql: 'cast(? as integer)', params: [id] }
  let tie = spliced(`${key} < `, owner)
  return sort
    ? past(sort, atAnchor(sort, owner), exists, tie, seek)
    : spliced('(not ', exists, ' or ', tie, ')')
}

export { tallied } from './sqlite.ts'
