// A graph made of graphs. An entity is one eid wherever it is kept, so the
// recipe one member holds and the loan another holds about it are one entity
// wearing two components. A read that names no member is therefore one
// question asked of every member, answered as one bundle per eid; a write is
// split by component and each part sent to the member that word lives in.
//
// A member is a value: it reads a line, applies bundles, and says its own
// words. Where it is (a Durable Object, a remote host, a graph in memory) is
// the caller's business; everything here is the fan-out, the split a mixed
// filter needs, the merge, and the routing of a write.
//
// The split is here and not in a member: a member refuses a word it never
// planted ("no component called book"), so `.recipe&.book` cannot be asked of
// either whole. The line is cut on its own `&` seams, one part per component
// named, each part asked of every member that speaks it, and the eids in
// common are the answer. For a disjunction, the alternatives contribute
// their union of eids. Every member reads ordinary filter lines.
//
// Two things this does that no single member can. An order over a spanning
// answer is settled over the merged bundles, with @yaks/match: each member can
// only order what it holds. And the vocabulary is the union of what the
// members declare, the language a merged bundle is written in.
import { aliases as names } from '@yaks/alias'
import { archetypes } from '@yaks/archetype'
import { edges, stated as statedEdges } from '@yaks/edge'
import type { Bundle, Entity, Projection } from '@yaks/graph'
import { callerAlias, dead } from '@yaks/graph/bundle'
import { status } from '@yaks/graph/errors'
import { derivedEid, identities, isAlias, resolve } from '@yaks/graph/identity'
import { flat, projection } from '@yaks/graph/read'
import { keys } from '@yaks/key'
import { matcher, materialized, rows } from '@yaks/match'
import {
  and,
  bareLine,
  type Clause,
  conjoin,
  directive,
  parse,
  stringify,
  tokens,
  windowOf,
} from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import {
  loadVocab,
  type PropSchema,
  unknownName,
  type Vocab,
  type VocabDoc,
} from '@yaks/vocab'

/** One graph in the composition. */
export type Member = {
  /** What a merged bundle names as a component's home (`_stores`). */
  at: string
  /** What a caller calls it when asked to choose one. Defaults to `at`. */
  name?: string
  /** The members whose words agree on their shapes: a word two spaces
   * declare with different properties is two words (`apartIn`). Defaults to
   * `at`. */
  space?: string
  /** The bundles a filter line selects, or a reduction (`{count}`). `said`
   * is the line the caller asked, which this member's answer is shaped by
   * when it was asked only a part of it. Throws to refuse. */
  read: (
    line: string,
    opts?: { said?: string; live?: boolean },
  ) => Promise<unknown>
  /** The batch as applied; `check` rehearses it and keeps nothing. */
  apply: (bundles: Bundle[], check: boolean) => Promise<Bundle[]>
  /** The words this member declares as its own. */
  vocab: () => Promise<VocabDoc>
  /** Watch a line live: `sink` is sent each frame the answer moves by, in
   * the frames @yaks/api's subscriptions speak. Returns what stops it. A
   * member without one is read, and never heard from again. */
  watch?: (line: string, sink: (frame: Frame) => void) => () => void
  /** A copy that takes only the writes aimed at it. */
  sandboxed?: boolean
  /** A graph other than the caller's own, such as another host: a bundle
   * wearing any piece of it says so in `_stores`, and names it as the home of
   * `entity` when the spine came from it, since a `num` is its store's own. */
  remote?: boolean
  /** Who this member reads as, where two callers may see different rows of
   * it: where an eid was found for one caller is never where another looks
   * (`homes`). */
  asker?: string
  /** Whether this member may answer a read of an id (`.entity.eid=`), where
   * it can say so and the saying is current (./filter.ts): false only where
   * neither the id nor anything the member's own addressing reads it as is
   * held there, so a read by eid leaves it out. Undefined, or a member
   * without one, is asked. */
  holds?: () => Promise<((eid: string) => boolean) | undefined>
}

export { homeOf } from './home.ts'

/** A frame of a live watch, as @yaks/api's subscriptions send one: rows
 * (all of them with `reset`) and the eids `gone`, a reduction (`count`,
 * `tally`, `distinct`), or the error the line was refused with. `revision`
 * is the store's revision the rows were read at, and `since` the one the
 * frame before it said: one number from a member, and from a watch, each
 * member's under its `at` ({@link named}). */
export type Frame = {
  bundles?: Bundle[]
  gone?: string[]
  reset?: boolean
  refused?: unknown
  revision?: number | Record<string, number>
  since?: number | Record<string, number>
  [more: string]: unknown
}

/** A member's frame as a watch says it: its revisions under the member's
 * `at`, since a revision orders one store's frames and no other's.
 *
 * ```ts
 * import { named } from '@yaks/reach'
 * import { assertEquals } from '@std/assert'
 *
 * assertEquals(
 *   named({ bundles: [], revision: 7, since: 6 }, 'home/books'),
 *   { bundles: [], revision: { 'home/books': 7 }, since: { 'home/books': 6 } },
 * )
 * ```
 */
export let named = (frame: Frame, at: string): Frame => {
  let out = { ...frame }
  if (typeof frame.revision == 'number') out.revision = { [at]: frame.revision }
  if (typeof frame.since == 'number') out.since = { [at]: frame.since }
  return out
}

/** The language every member shares, and how the composition reports. */
export type Words = {
  /** The words every member speaks. A word outside it was declared by a
   * member, which makes it the most specific thing said about a row. */
  core: Vocab
  /** The members' own words as one vocabulary: `defs` is each word once,
   * from its first declarer, and `docs` is every member's document. Defaults
   * to `core` with `defs` beneath it. */
  union?: (defs: Record<string, PropSchema>, docs: VocabDoc[]) => Vocab
  /** Whether a member's answer to `line` leaves `comp` off (a listing rule's
   * stamps), so a component fetched only to order by leaves with it. */
  hidden?: (comp: string, line: string) => boolean
  /** A member left out of a read because it refused or failed. */
  silent?: (error: unknown, member: Member) => void
  /** Whether a member's failure fails the whole read rather than leaving the
   * member out: it holds rows it could not send, such as a page over its
   * read budget, so an answer without them would be short. */
  stops?: (error: unknown) => boolean
  /** The clock `homes` notes are aged by. Defaults to `Date.now`. */
  now?: () => number
}

// How long a note of where an eid lives is trusted, and how many are kept.
let KEPT = 60_000
let HOMES = 4096

/** A refusal of the caller's own line. */
let refuse = (text: string) => new CallError('arguments', text)

// A member answering 503 is not one with nothing to say: the caller is told,
// and asks again.
let down = (e: unknown) =>
  e != null && typeof e == 'object' && 'status' in e && e.status === 503

// An error a vocabulary raised reading the caller's line is that line refused.
let refusing = (e: unknown) =>
  status(e) < 500 ? refuse((e as Error).message) : e

// The words a dotted segment can open with that belong to the whole line: the
// grammar's own riders, its aggregates, and the spine every member's entities
// share (`.entity.eid=`, which is what `id=` becomes). `.edges`, a retired
// rider that parses to nothing, is still the line's rather than a component.
// Everything else after a dot is a component, and it is the segment's part.
let RIDERS = ['order', 'near', 'limit', 'after', 'edges', 'kind', 'fields']
let AGGS = ['count', 'distinct', 'tally']
let LINE = ['entity', ...RIDERS, ...AGGS]

let firstWord = (seg: string) => /^[.!?]([a-z0-9_]+)/i.exec(seg)?.[1] ?? ''

// The part a segment belongs to: the component it names, or '' for a segment
// that is the whole line's business — `id=`, `limit=`, a bare word, a rider.
let partOf = (seg: string) => {
  if (!/^[.!?]/.test(seg)) return ''
  let word = firstWord(seg)
  return LINE.includes(word) ? '' : word
}

// Groups and quoted values stay whole. An OR run also stays one part: its
// alternatives are asked together, rather than intersected as separate parts.
let segsOf = (line: string): string[] => {
  let segs: string[] = []
  for (let tok of tokens(bareLine(line))) {
    let last = segs.length - 1
    if (last >= 0 && (tok == '|' || segs[last].endsWith('|'))) {
      segs[last] += tok
    } else segs.push(tok)
  }
  return segs
}

let aggOf = (line: string) =>
  segsOf(line).map(firstWord).find((w) => AGGS.includes(w))

let limitOf = (line: string) =>
  Number(
    segsOf(line).map((s) => /^\.?limit[=:(]\s*(\d+)/.exec(s)?.[1]).find(
      Boolean,
    ),
  ) || undefined

// Does this line ask for every component? `*` is a directive in the grammar
// (@yaks/query), not a word cut out of the line, so this asks the parser
// rather than the text, the same question @yaks/graph `wanted` asks. A line
// handed over in pieces need not parse; one that does not asks for nothing
// wider than what it named.
let every = (line: string) => {
  try {
    return parse(line).clauses.some((c) => c.kind == 'every')
  } catch {
    return false
  }
}

// The directives that settle a sequence rather than a set. An `.order=` moves
// that decision past the merge: the property it names may be a word only
// another member speaks, so no member can be asked to sort by it, and none may
// cut its answer short, or the rows the order wanted would be gone before the
// merge saw them. So when the caller asks for an order, these leave the
// per-member lines and @yaks/match settles them once, over the merged bundles.
let ORDERS = ['order', 'limit', 'after']

let orderWord = (seg: string) => {
  let w = /^\.([a-z0-9_]+)(?:\[last\])?=/i.exec(seg)?.[1] ?? ''
  return ORDERS.includes(w) ? w : ''
}

type Window = { segs: string[]; order: boolean }

let window = (line: string): Window => {
  let segs = segsOf(line).filter(orderWord)
  return { segs, order: segs.some((s) => orderWord(s) == 'order') }
}

let orderPath = (orders: Window) => {
  let seg = orders.segs.find((s) => orderWord(s) == 'order')
  return seg?.slice(seg.indexOf('=') + 1).replace(/^-/, '')
}

// The order and its window, over the merged bundles, in the union's words.
// @yaks/match evaluates the same grammar a store compiles to SQL, so a line
// ordered here and one ordered in one member agree. A directive this
// vocabulary cannot answer exactly refuses the caller's line, as a single
// member would: an answer quietly in some other order would be worse.
let sorting = (
  orders: Window,
  vocab: Vocab,
): (bundles: Bundle[]) => Bundle[] => {
  if (!orders.order) return (bundles) => bundles
  try {
    // Sorting sees the matched rows. Projection gathers reference targets later.
    let direct = orderPath(orders)?.split('.').length == 2
    return matcher(orders.segs.join('&'), vocab, {
      computed: direct ? materialized(vocab) : undefined,
    })
  } catch (e) {
    throw refusing(e)
  }
}

let projectionFields = (p: Projection | null) =>
  p?.query.clauses.filter((c) => c.kind == 'fields') ?? []

// A whole read may leave out a computed value that needs to be asked for
// explicitly. Request these properties from the members during the same
// gather that supplies the rest of the row.
let computedPaths = (vocab: Vocab, p: Projection | null, order?: string) => {
  if (!p && !order) return []
  let reads = materialized(vocab)
  let paths = projectionFields(p).flatMap(({ fields }) =>
    fields.map(({ path }) => path.join('.'))
  )
  if (order) paths.push(order)
  return [
    ...new Set(
      paths.flatMap((path) =>
        vocab.aim(path).map(({ comp, prop }) => `${comp}.${prop}`)
      ),
    ),
  ].filter((path) => Object.hasOwn(reads, path))
}

/** A filter line cut into parts: the segments that name each component, and
 * the ones that ride with every part. A part whose every segment is a request
 * (`?loan`) narrows nothing: it asks for the component, so it is fetched and
 * never intersected.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { parts, global } = split('.book&?loan&.limit=5')
 * assertEquals([...parts.keys()], ['book', 'loan'])
 * assertEquals(parts.get('loan')?.asks, true)
 * assertEquals(global, ['.limit=5'])
 * ```
 */
export let split = (line: string): {
  parts: Map<string, { segs: string[]; asks: boolean }>
  global: string[]
} => {
  let parts = new Map<string, { segs: string[]; asks: boolean }>()
  let global: string[] = []
  for (let seg of segsOf(line)) {
    let key = partOf(seg)
    if (!key) global.push(seg)
    else {
      let one = parts.get(key) ?? { segs: [], asks: true }
      one.segs.push(seg)
      one.asks &&= seg.startsWith('?')
      parts.set(key, one)
    }
  }
  return { parts, global }
}

// Only the head of a path is in the store being asked. A reverse clause's
// child condition is about a different row, not another top-level filter.
let head = (c: Clause): string | undefined => {
  if (c.kind != 'pred' && c.kind != 'walk') return
  let name = c.path[0]
  if (!LINE.includes(name)) return name
}

let namesIn = (c: Clause): string[] => {
  if (c.kind == 'or' || c.kind == 'and') return c.clauses.flatMap(namesIn)
  let name = head(c)
  return name ? [name] : []
}

// A line whose parts are not one per component it names: an OR, or a
// backlink (`.refs=X`), which any member's reference may answer.
let compound = (line: string) => {
  if (!/\||refs/.test(line)) return
  let q = parse(bareLine(line))
  if (q.clauses.some((c) => c.kind == 'or' || c.kind == 'refs')) return q
}

/** The words a line names that another member keeps (`uses`, word → its
 * home), in the line's order.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(borrowed('.fire&?doc&.ash', { ash: 'a', fire: 'b' }), [
 *   'fire',
 *   'ash',
 * ])
 * assertEquals(borrowed('.constructor', {}), [])
 * ```
 */
export let borrowed = (
  line: string,
  uses: Record<string, string>,
): string[] => {
  let q
  try {
    q = compound(line)
  } catch {
    // Syntax refusals still come from the read door.
  }
  let names = q ? new Set(namesIn(q)) : split(line).parts.keys()
  return [...names].filter((name) => Object.hasOwn(uses, name))
}

/** Whether a line names a word another member keeps, which one member cannot
 * answer alone.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(borrows('.fire&?doc', { fire: 'probe' }), true)
 * assertEquals(borrows('.doc&.limit=5', { fire: 'probe' }), false)
 * ```
 */
export let borrows = (
  line: string,
  uses: Record<string, string>,
): boolean => borrowed(line, uses).length > 0

/** A page speaks each borrowed component as its home declares it. A draft's
 * own documents can still carry the declaration from its source manifest. */
export let withBorrowedDocs = (
  own: VocabDoc[],
  homes: VocabDoc[],
): VocabDoc[] => {
  if (!homes.length) return own
  let borrowed = new Set(
    homes.flatMap((doc) =>
      Object.entries(doc.$defs ?? {}).filter(([, def]) =>
        def.component === true
      )
        .map(([name]) => name)
    ),
  )
  return [
    ...own.map((doc) => {
      let defs = Object.entries(doc.$defs ?? {})
      let local = defs.filter(([name, def]) =>
        def.component !== true || !borrowed.has(name)
      )
      return local.length == defs.length
        ? doc
        : { ...doc, $defs: Object.fromEntries(local) }
    }),
    ...homes,
  ]
}

let eidOf = (b: Bundle) => b.entity?.eid ?? ''

// A member as `homes` knows it: its address, and who reads it there.
let seat = (m: Member) => m.asker ? `${m.at} ${m.asker}` : m.at

type Heard = { at: string; bundles: Bundle[] }

// The ranking a text query painted on its hits (a query-only `rank`), kept
// off the candidate rows: the composing read addresses eids and carries no
// text pred, so the snippet and the score would be lost between the two
// halves of one search.
let ranksIn = (heard: Heard[]) => {
  let ranks = new Map<string, unknown>()
  for (let h of heard) {
    for (let b of h.bundles) {
      if (b.rank && !ranks.has(eidOf(b))) ranks.set(eidOf(b), b.rank)
    }
  }
  return ranks
}

// The eids one fan-out selects, in the order the answer keeps. Ranked hits
// interleave: a score is one member's own measure and means nothing beside
// another's, so the merge takes each member's best, then each one's second,
// the only ordering they all agree with. Everything else is member by member,
// each in its own order.
let ordered = (heard: Heard[]) => {
  let lists = heard.map((h) => h.bundles)
  let ranked = lists.some((bundles) => bundles.some((b) => 'rank' in b))
  let out: string[] = []
  if (ranked) {
    for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
      for (let bundles of lists) if (bundles[i]) out.push(eidOf(bundles[i]))
    }
  } else for (let bundles of lists) for (let b of bundles) out.push(eidOf(b))
  return [...new Set(out.filter(Boolean))]
}

// One component's properties as its schema declares them: property → the type
// word, which is all a disagreement is read out of.
let propsOf = (schema: PropSchema): Record<string, string> =>
  Object.fromEntries(
    Object.entries(schema.properties ?? {}).map((
      [prop, p],
    ) => [prop, p.enum ? p.enum.join('|') : String(p.type ?? '?')]),
  )

let spaceOf = (m: Member) => m.space ?? m.at

// Where one name means two things: the same word declared in two spaces with
// a property they spell differently. Within a space a word has one home and
// the other members use it, so a disagreement can only be across spaces, and
// there the name is two words. Properties only one side declares agree by
// construction: a vocabulary only ever grows.
let apartIn = (vocabs: { m: Member; doc: VocabDoc }[]): Set<string> => {
  let seen = new Map<string, Map<string, Record<string, string>>>()
  for (let { m, doc } of vocabs) {
    for (let [name, schema] of Object.entries(doc.$defs ?? {})) {
      let by = seen.get(name) ?? new Map()
      seen.set(name, by)
      by.set(spaceOf(m), { ...by.get(spaceOf(m)), ...propsOf(schema) })
    }
  }
  let apart = new Set<string>()
  for (let [name, by] of seen) {
    let sides = [...by.values()]
    for (let i = 0; i < sides.length; i++) {
      for (let j = i + 1; j < sides.length; j++) {
        for (let [prop, type] of Object.entries(sides[i])) {
          if (sides[j][prop] && sides[j][prop] != type) apart.add(name)
        }
      }
    }
  }
  return apart
}

type Held = {
  // The spine as the first member that answered gave it: the eid is what the
  // entity is called everywhere.
  entity: Entity
  comps: Record<string, unknown>
  // The kind each member called the row, by the member that said it.
  kinds: Record<string, string>
  // The archetype each member assigned the row: a pointer at the tables that
  // member holds, so the composition answers one of them, never a merge.
  arch: Record<string, string>
  // The member each component came from, which a write routes by.
  home: Record<string, string>
  // Where each component is said to live (`_stores`): its member, or within
  // it where a member composed of others says so in its own `_stores`. The
  // spine's is `entity`, and only when its `num` is a remote member's.
  where: Record<string, string>
  // A word two spaces mean two things by (`apartIn`), held per space instead
  // of merged: space → the member that has it and what it holds.
  split: Record<
    string,
    Record<string, { at: string; where: string; comp: unknown }>
  >
}

// `_stores`, on a bundle that must say where it lives: its pieces live in
// more than one place, or its number is a remote member's (`entity`).
let storesOf = (where: Record<string, string>) =>
  where.entity || new Set(Object.values(where)).size > 1
    ? { _stores: where }
    : {}

/** What the caller asked, which the gather would otherwise lose: the
 * components the answer keeps (`want`), the words two spaces mean two things
 * by (`apart`), the line a member's answer is shaped by (`said`), and the
 * words the filter required (`must`), which is what names the kind. */
export type Ask = {
  want?: Set<string> | null
  apart?: Set<string>
  said?: string
  must?: string[]
  live?: boolean
}

// `include` is the computed properties a whole row is asked for beside it;
// `only` is the properties read instead of the row, by member.
type Gather = Ask & {
  include?: Map<Member, string[]>
  only?: Map<Member, string[]>
}

/** Which members declare which word, the words two spaces mean two things
 * by, and the union of every member's words. */
export type Spoken = {
  words: Map<string, Member[]>
  apart: Set<string>
  vocab: Vocab
}

/** A write cut into one part per member it lands in, and the eid each
 * `$alias` was given. */
export type Routed = {
  parts: { member: Member; entities: Bundle[] }[]
  aliases: Record<string, string>
  /** The eids this batch minted for entities it creates: no member held any
   * of them before it. */
  fresh: Set<string>
}

/** The operations every set of members is asked through. */
export type Reach = {
  read: (members: Member[], line: string, live?: boolean) => Promise<unknown>
  watch: (
    members: Member[],
    line: string,
    sink: (frame: Frame) => void,
  ) => () => void
  composed: (members: Member[], eids: string[], ask?: Ask) => Promise<Bundle[]>
  /** The merged rows and the members that supplied them. */
  located: (
    members: Member[],
    eids: string[],
    ask?: Ask,
  ) => Promise<{ bundles: Bundle[]; sources: Set<string> }>
  routed: (
    members: Member[],
    named: Member | undefined,
    bundles: Bundle[],
    key?: string,
  ) => Promise<Routed>
  written: (
    members: Member[],
    named: Member | undefined,
    bundles: Bundle[],
    opts?: WriteOpts,
  ) => Promise<{
    bundles: Bundle[]
    aliases: Record<string, string>
    where: string
  }>
  spoken: (members: Member[]) => Promise<Spoken>
}

type DefaultSpace = () => Promise<string | undefined>

/** The one store beside the members that holds every one of these ids, or
 * nothing. It refuses when more than one does, naming them. */
export type Outside = (ids: string[]) => Promise<Member | undefined>
type WriteOpts = {
  key?: string
  check?: boolean
  /** The caller's own space, considered when a write has no home. */
  defaultSpace?: DefaultSpace
  /** Asked when no member holds any row a write patches. */
  outside?: Outside
}

// Keep same-component predicates together for the store, but evaluate ORs
// across homes on entity ids. Top-level text and spine filters ride every
// part, just as in an ordinary spanning conjunction. A backlink is a part of
// its own (`refs`), asked of every member: a row's reference may live in
// another member than the component beside it.
type Selection =
  | { kind: 'ask'; name?: string; line: string; no: Denial[]; refs?: boolean }
  | { kind: 'and' | 'or'; parts: Selection[] }
  | { kind: 'but'; of: Selection; no: Denial[] }

// A clause that leaves entities out (`!archived`, `.loan.to!=Ann`), and the
// one selecting what it leaves out. Asked alone it selects nearly every entity
// a member holds, and each member answers only for the pieces it holds, so it
// is never a part of its own: it rides with the asks that do select, and the
// eids they find are then asked of the members speaking its word.
type Denial = { name: string; line: string; has: string }

let denied = (c: Clause): Denial | undefined => {
  let name = head(c)
  if (!name || c.kind != 'pred' || c.where || c.not) return
  let blank = c.value?.kind == 'scalar' && c.value.raw == ''
  let has: Clause | undefined = c.op == '=' && blank
    ? { ...c, op: '!', value: null }
    : c.op == '!=' && !blank
    ? { ...c, op: '=' }
    : undefined
  return has &&
    { name, line: stringify(and(c)), has: stringify(and(has)) }
}

// A list's denials when it holds nothing else.
let denials = (clauses: Clause[]): Denial[] | undefined => {
  let no = clauses.flatMap((c) => denied(c) ?? [])
  return no.length == clauses.length ? no : undefined
}

// A conjunction's parts that select, apart from its denials. A line of
// nothing but denials has only them to select by, so they stay its parts.
let selecting = (
  parts: ReturnType<typeof split>['parts'],
  filtered: boolean,
) => {
  let need = [...parts].filter(([, part]) => !part.asks)
  let no = new Map(need.flatMap(([name, part]) => {
    let said = denials(part.segs.flatMap((seg) => parse(seg).clauses))
    return said ? [[name, said] as const] : []
  }))
  if (no.size == need.length && !filtered) no.clear()
  return {
    need: need.filter(([name]) => !no.has(name)),
    no: [...no.values()].flat(),
  }
}

// Whether a segment of the whole line's selects entities.
let filters = (seg: string) =>
  seg != '*' &&
  (firstWord(seg) == 'near' || ![...RIDERS, ...AGGS].includes(firstWord(seg)))

let optional = (c: Clause) =>
  c.kind == 'pred' && c.op == '?' &&
  c.path.length == 1 && !c.where && !c.not

let oneWord = (c: Clause): string | undefined => {
  if (c.kind != 'and' && c.kind != 'or') return head(c)
  let [first, ...rest] = c.clauses.map(oneWord)
  return first && rest.every((word) => word == first) ? first : undefined
}

let selectionOf = (
  clauses: Clause[],
  rides: Clause[] = [],
  riding: Denial[] = [],
): Selection => {
  let by = new Map<string, Clause[]>()
  let global = [...rides]
  let mixed: Clause[][] = []
  let refs: Clause[] = []
  for (let c of clauses) {
    if (optional(c)) continue
    if (c.kind == 'refs') {
      refs.push(c)
      continue
    }
    let name = oneWord(c)
    if (name) by.set(name, [...by.get(name) ?? [], c])
    else if (c.kind == 'or') mixed.push(c.clauses)
    else global.push(c)
  }
  let no = [...by].flatMap(([name, cs]) => {
    let said = denials(cs)
    return said ? [[name, said] as const] : []
  })
  // Nothing but denials: they are all there is to select by.
  if (
    no.length == by.size && !mixed.length && !refs.length && !global.length
  ) no = []
  for (let [name] of no) by.delete(name)
  let left = no.flatMap(([, said]) => said)
  let all = [...riding, ...left]
  let ask = (cs: Clause[], name?: string, refs = false): Selection => ({
    kind: 'ask',
    name,
    line: stringify(and(...cs)),
    no: all,
    refs,
  })
  let but = (of: Selection): Selection =>
    left.length ? { kind: 'but', of, no: left } : of
  let parts = [...by].map(([name, cs]) => ask([...cs, ...global], name))
  for (let c of refs) parts.push(ask([c, ...global], undefined, true))
  for (let arms of mixed) {
    parts.push({
      kind: 'or',
      parts: arms.map((c) =>
        selectionOf(c.kind == 'and' ? c.clauses : [c], global, all)
      ),
    })
  }
  if (parts.length == 1) return but(parts[0])
  if (parts.length) return but({ kind: 'and', parts })
  return but(ask(global.length ? global : parse('.entity').clauses))
}

let selectors = (clauses: Clause[]) =>
  selectionOf(clauses.filter((c) => !directive(c) || c.kind == 'near'))

// The eids a line's top-level `.entity.eid=` names, when it names them.
let eidsIn = (line: string): string[] | undefined => {
  let clauses: Clause[]
  try {
    clauses = parse(bareLine(line)).clauses
  } catch {
    return
  }
  for (let c of clauses) {
    if (
      c.kind != 'pred' || c.op != '=' || c.path.join('.') != 'entity.eid'
    ) continue
    let v = c.value as {
      kind: string
      raw?: string
      items?: { raw?: string }[]
    }
    let raws = v.kind == 'list' ? (v.items ?? []).map((i) => i.raw) : [v.raw]
    if (raws.every((r): r is string => typeof r == 'string' && r != '')) {
      return [...new Set(raws)]
    }
  }
}

let intersect = ([first, ...rest]: string[][]): string[] =>
  rest.reduce((kept, set) => {
    let have = new Set(set)
    return kept.filter((e) => have.has(e))
  }, first ?? [])

// Whether a selection finds only what points at the entities it names.
let backlinks = (s: Selection): boolean =>
  s.kind == 'ask'
    ? !!s.refs
    : s.kind == 'but'
    ? backlinks(s.of)
    : s.kind == 'or'
    ? s.parts.every(backlinks)
    : s.parts.some(backlinks)

// The eids a selection finds, among `within` when it is given. A
// conjunction's backlinks are read first and the rest asked only of what they
// found, so `.task&.refs=X` never lists every task.
let selected = async (
  selection: Selection,
  ask: (
    name: string | undefined,
    line: string,
    no: Denial[],
    within?: string[],
  ) => Promise<string[]>,
  without: (eids: string[], no: Denial[]) => Promise<string[]>,
  within?: string[],
): Promise<string[]> => {
  if (selection.kind == 'ask') {
    return ask(selection.name, selection.line, selection.no, within)
  }
  if (selection.kind == 'but') {
    return without(
      await selected(selection.of, ask, without, within),
      selection.no,
    )
  }
  let each = (parts: Selection[]) =>
    Promise.all(parts.map((p) => selected(p, ask, without, within)))
  if (selection.kind == 'or') {
    return [...new Set((await each(selection.parts)).flat())]
  }
  let first = selection.parts.filter(backlinks)
  let rest = selection.parts.filter((p) => !backlinks(p))
  if (first.length) {
    within = intersect(await each(first))
    if (!within.length || !rest.length) return within
  }
  return intersect(await each(rest))
}

/** A composition over a shared language: the operations every set of
 * members is asked through. */
export let reach = (words: Words): Reach => {
  let { core, hidden = () => false, silent = () => {}, stops = () => false } =
    words
  let union = words.union ??
    ((defs: Record<string, PropSchema>) =>
      loadVocab([...core.docs, { title: 'space', $defs: defs }]))
  let now = words.now ?? Date.now

  // Where each eid was found the last time it was asked of a set of members:
  // the members that answered a piece of it (`ats`), and the members asked
  // (`of`). A read by eid goes to those members alone while every one of
  // them is among the members now asked, every member now asked was asked
  // then, and the note is younger than `KEPT`, rather than to every member,
  // most of which hold nothing of it and may have to start to say so (a cold
  // Durable Object each). An eid one of them no longer answers is asked of
  // every member again. A write through here adds the member it landed in,
  // and a death forgets the eid. An entity a write here minted is noted
  // where it landed with no `of`: its id is new, so no member, asked or not,
  // holds a piece of it elsewhere, and the read that follows a write (the
  // Operator's check of who wrote what it answers) asks its home alone
  // rather than waking every store in the space (bug f76bbfe5). A piece
  // written past this composition (another process) into a member that held
  // none of the entity is missed until the note is `KEPT` old.
  let homes = new Map<
    string,
    { ats: string[]; of: Set<string> | null; at: number }
  >()
  let homesOf = (key: string, asking: Set<string>) => {
    let h = homes.get(key)
    if (!h || now() - h.at > KEPT) return undefined
    if (h.of) { for (let a of asking) if (!h.of.has(a)) return undefined }
    return h.ats.length && h.ats.every((a) => asking.has(a)) ? h.ats : undefined
  }
  let learn = (key: string, ats: string[], of: Set<string> | null) => {
    homes.delete(key)
    if (!ats.length) return
    homes.set(key, { ats, of, at: now() })
    if (homes.size > HOMES) homes.delete(homes.keys().next().value!)
  }

  // One line, asked of every member at once, or each member's own (`line`
  // as a function, where null asks that member nothing). One that refuses
  // contributes nothing (the word is another's, or this one is not the
  // caller's to read), but a line every member refuses is a line nobody can
  // answer, and then the first member's refusal is what the caller reads. A
  // member that is down, or that `stops` the read, fails it: its rows exist
  // and were not sent.
  let asked = async (
    members: Member[],
    line: string | ((m: Member, i: number) => string | null),
    said?: string,
    live = false,
  ): Promise<Heard[]> => {
    let lines = members.flatMap((m, i) => {
      let mine = typeof line == 'string' ? line : line(m, i)
      return mine == null ? [] : [{ m, mine }]
    })
    let tried = await Promise.all(lines.map(async ({ m, mine }) => {
      try {
        let out = await m.read(mine, { said, live })
        return {
          at: m.at,
          bundles: (Array.isArray(out) ? out : []) as Bundle[],
        }
      } catch (e) {
        // A member left out of the merge is a quieter answer, never a silent
        // one; one answering 503 is not left out at all.
        silent(e, m)
        return { at: m.at, why: e }
      }
    }))
    let gone = tried.find((t) => 'why' in t && (down(t.why) || stops(t.why))) as
      | { why: unknown }
      | undefined
    if (gone) throw gone.why
    let heard = tried.filter((t) => 'bundles' in t) as Heard[]
    if (!heard.length && tried.length) {
      throw (tried[0] as { why: unknown }).why
    }
    return heard
  }

  // Every member's rows for these eids, in member order: each eid asked of
  // the members `homes` says hold it, and of every member that may hold it
  // (`holds`) when it says nothing or they no longer answer it; where an eid
  // asked so was found is noted for the next read. A member whose filter says
  // it holds none of an eid is not asked it, and counts as asked: an eid no
  // member may hold asks no member at all.
  let heardOf = async (
    members: Member[],
    eids: string[],
    { said, live = false, include, only }: Gather,
  ): Promise<Heard[]> => {
    let order = new Map(members.map((m, i) => [m.at, i]))
    let ids = new Map(members.map((m) => [m.at, seat(m)]))
    let by = new Map(members.map((m) => [seat(m), m]))
    let of = new Set(by.keys())
    let routes = new Map<string, string[]>()
    let rest: string[] = []
    for (let eid of eids) {
      let ats = homesOf(eid, of)
      if (!ats) rest.push(eid)
      for (let a of ats ?? []) {
        let list = routes.get(a)
        if (list) list.push(eid)
        else routes.set(a, [eid])
      }
    }
    let line = (who: Member, list: string[]) => {
      if (!list.length) return null
      let ids = `.entity.eid=${list.join(',')}`
      let alone = only?.get(who)
      if (alone) return `${ids}&.fields=${alone.join(',')}`
      let fields = include?.get(who)
      return fields?.length ? `${ids}&${fields.join('&')}&*` : ids
    }
    let ask = (who: Member, list: string[]): Promise<Heard[]> =>
      asked([who], () => line(who, list), said, live)
    let filters: Promise<(((eid: string) => boolean) | undefined)[]> | undefined
    let wide = async (list: string[]): Promise<Heard[]> => {
      if (!list.length) return []
      let held = await (filters ??= Promise.all(
        members.map((m) => m.holds?.().catch(() => undefined)),
      ))
      return asked(
        members,
        (who, i) => line(who, list.filter((e) => held[i]?.(e) ?? true)),
        said,
        live,
      )
    }
    let hinted = [...routes].map(([a, list]) =>
      ask(by.get(a)!, list).then(
        (h) => ({ list, h }),
        () => ({ list, h: [] as Heard[] }),
      )
    )
    let [all, ...near] = await Promise.all([wide(rest), ...hinted])
    let heard = [...all, ...near.flatMap((n) => n.h)]
    let found = new Set(heard.flatMap((h) => h.bundles.map(eidOf)))
    let missed = [
      ...new Set(near.flatMap((n) => n.list).filter((e) => !found.has(e))),
    ]
    let again = await wide(missed)
    heard.push(...again)
    // Where each eid was found, read once off the answers: a read across a
    // reach selects thousands, and asking every answer about each was
    // seconds of compute that held the requests sent meanwhile.
    let where = new Map<string, string[]>()
    for (let h of [...all, ...again]) {
      for (let eid of new Set(h.bundles.map(eidOf))) {
        let ats = where.get(eid)
        if (ats) ats.push(ids.get(h.at)!)
        else where.set(eid, [ids.get(h.at)!])
      }
    }
    for (let eid of [...rest, ...missed]) learn(eid, where.get(eid) ?? [], of)
    return heard.sort((a, b) => order.get(a.at)! - order.get(b.at)!)
  }

  // A member's own word is the most specific thing said about a row, wherever
  // it was said (@yaks/vocab kindOf), so a member's kind outranks a core kind
  // from another, and the union decides the rest. Between two members' words
  // the filter decides, and `must` names the components it required:
  // `?loan&.book` asks for books, so a book is what each answer is. `at` is
  // the member whose word won, whose archetype the composed bundle carries.
  let kindFrom = (
    kinds: [string, string][],
    comps: Record<string, unknown>,
    must: string[] = [],
  ): { kind: string; at?: string } => {
    let own = kinds.filter(([, k]) => k && !core.kinds.includes(k))
    let said = own.find(([, k]) => must.includes(k)) ?? own[0]
    return {
      kind: said?.[1] ?? core.kinds.find((k) => k in comps) ?? 'entity',
      at: said?.[0] ?? kinds[0]?.[0],
    }
  }

  // What every member holds about these eids, gathered in one fan-out: the
  // components, the kind each member called the row, and where each component
  // lives. The read composes bundles out of it; the write routes by it.
  // `apart` names the words kept per space rather than merged, because one
  // name meaning two things is two answers, not one bundle.
  let gathered = async (
    members: Member[],
    eids: string[],
    ask: Gather = {},
  ) => {
    let held = new Map<string, Held>()
    if (!eids.length) return held
    let { apart = new Set<string>() } = ask
    let spaces = new Map(members.map((m) => [m.at, spaceOf(m)]))
    let remote = new Set(members.filter((m) => m.remote).map((m) => m.at))
    let heard = await heardOf(members, [...new Set(eids)], ask)
    for (let { at, bundles } of heard) {
      for (let row of bundles) {
        let eid = eidOf(row)
        if (!eid) continue
        // The spine is held once, here: its archetype is the answering
        // member's and is chosen with the kind, so no merge of the components
        // may spell it a second time.
        let { archetype, ...spine } = row.entity
        // A member composed of others (yaks.app across its stores) says
        // where within it each piece lives, which is said here within it.
        let inner = (row._stores ?? {}) as Record<string, string>
        let within = (name: string) => inner[name] ? `${at}/${inner[name]}` : at
        let one = held.get(eid)
        if (!one) {
          one = {
            entity: spine,
            comps: {},
            kinds: {},
            arch: {},
            home: {},
            where: {},
            split: {},
          }
          if (remote.has(at) || inner.entity) {
            one.where.entity = within('entity')
          }
          held.set(eid, one)
        }
        if (archetype != null) one.arch[at] ??= archetype
        for (let [name, comp] of Object.entries(row)) {
          if (name == 'kind' || name == 'entity' || name == '_stores') continue
          if (apart.has(name)) {
            one.split[name] ??= {}
            one.split[name][spaces.get(at) ?? at] ??= {
              at,
              where: within(name),
              comp,
            }
            continue
          }
          if (name in one.comps) continue
          one.comps[name] = comp
          one.home[name] = at
          one.where[name] = within(name)
        }
        one.kinds[at] ??= String(row.kind ?? '')
      }
    }
    return held
  }

  /** One bundle per eid, out of every member that holds a piece of it. The
   * first member that answers a component owns it here; `entity` is the
   * first member's, whose archetype comes from the member whose word named
   * the kind. `_stores` says which member holds which component, and rides
   * on a bundle that spans two or wears a remote member's piece; it names
   * `entity` too when the spine, and so the `num`, is a remote member's. */
  let gatheredRows = async (
    members: Member[],
    eids: string[],
    ask: Gather = {},
  ) => {
    let { want = null, must } = ask
    let spaces = new Map(members.map((m) => [m.at, spaceOf(m)]))
    let held = await gathered(members, eids, ask)
    let keeps = (name: string) => !want || want.has(name)
    let bundle = (
      one: Held,
      extra: Record<string, unknown>,
      home: Record<string, string>,
      space?: string,
    ): Bundle => {
      let comps = Object.fromEntries([
        ...Object.entries(one.comps).filter(([n]) => keeps(n)),
        ...Object.entries(extra).filter(([n]) => keeps(n)),
      ])
      let where = Object.fromEntries(
        Object.entries({ ...one.where, ...home }).filter(([n]) =>
          n == 'entity' || keeps(n)
        ),
      )
      let said = kindFrom(
        Object.entries(one.kinds).filter(([at]) =>
          !space || spaces.get(at) == space
        ),
        comps,
        must,
      )
      let archetype = said.at ? one.arch[said.at] : undefined
      return {
        kind: said.kind,
        entity: archetype ? { ...one.entity, archetype } : one.entity,
        // Two spaces mean two things by this word, so the row says which one
        // it is answering for.
        ...(space ? { space } : {}),
        ...comps,
        ...storesOf(where),
      }
    }
    let parted = (one: Held, space?: string) => {
      let mine = Object.entries(one.split).flatMap(([n, by]) =>
        space
          ? by[space] ? [[n, by[space]] as const] : []
          : Object.values(by).map((h) => [n, h] as const)
      )
      return bundle(
        one,
        Object.fromEntries(mine.map(([n, h]) => [n, h.comp])),
        Object.fromEntries(mine.map(([n, h]) => [n, h.where])),
        space,
      )
    }
    let bundles = eids.filter((e) => held.has(e)).flatMap((eid) => {
      let one = held.get(eid)!
      // The spaces this entity wears a disputed word in. None, and the bundle
      // is one; two, and it is one per space: the same eid, answered twice,
      // because the name is not one word.
      let spaces = [
        ...new Set(
          Object.entries(one.split).filter(([n]) => keeps(n))
            .flatMap(([, by]) => Object.keys(by)),
        ),
      ]
      return spaces.length < 2
        ? [parted(one)]
        : spaces.map((space) => parted(one, space))
    })
    return { bundles, held }
  }

  let composed: Reach['composed'] = async (members, eids, ask) =>
    (await gatheredRows(members, eids, ask)).bundles

  let located: Reach['located'] = async (members, eids, ask) => {
    let { bundles, held } = await gatheredRows(members, eids, ask)
    let sources = new Set<string>()
    for (let row of held.values()) {
      for (let source of Object.keys(row.kinds)) sources.add(source)
    }
    return { bundles, sources }
  }

  // Every word in reach as one vocabulary: the core plus each member's own. A
  // word two members declare is loaded once, from its first declarer: a word
  // has one home, and @yaks/vocab refuses a name declared twice.
  let unioned = (docs: VocabDoc[]): Vocab => {
    let defs: Record<string, PropSchema> = {}
    for (let doc of docs) {
      for (let [name, schema] of Object.entries(doc.$defs ?? {})) {
        if (name in defs || core.all.includes(name)) continue
        defs[name] = schema
      }
    }
    return union(defs, docs)
  }

  let declarations = (members: Member[]) =>
    Promise.all(members.map(async (m) => ({ m, doc: await m.vocab() })))

  /** Which members declare which word, in member order, so the first
   * declarer is the word's home; the words two spaces mean two things by
   * (`apart`); and the union of every member's words (`vocab`).
   *
   * A core word is nobody's: a member that held it before the core said it
   * keeps it in its own graph, but every other member speaks the core's, so
   * it is not that member's to home. */
  let spoken = async (
    members: Member[],
    own?: Awaited<ReturnType<typeof declarations>>,
  ): Promise<Spoken> => {
    own ??= await declarations(members)
    let words = new Map<string, Member[]>()
    for (let { m, doc } of own) {
      for (let w of Object.keys(doc.$defs ?? {})) {
        if (core.all.includes(w)) continue
        words.set(w, [...(words.get(w) ?? []), m])
      }
    }
    return {
      words,
      apart: apartIn(own),
      vocab: unioned(own.map((o) => o.doc)),
    }
  }

  // The members a line's word is asked of: those that declare it, and all of
  // them for a word every member speaks, the core's. A word no member
  // declares is the caller's line refused here, once, never asked of each
  // member to refuse it.
  let speakers = (
    name: string,
    { words, vocab }: Spoken,
    members: Member[],
  ): Member[] => {
    let declared = words.get(name)
    if (declared) return declared
    if (core.all.includes(name) || vocab.all.includes(name)) return members
    throw refuse(unknownName(name, vocab.all, vocab.props))
  }

  // The line's `.fields` projection in the union's words, or none. A path
  // those words cannot read is the caller's line refused, as a member
  // refuses it.
  let planned = (line: string, vocab: Vocab): Projection | null => {
    try {
      return projection(vocab, bareLine(line))
    } catch (e) {
      throw refusing(e)
    }
  }

  let includeFrom = (
    own: Awaited<ReturnType<typeof declarations>>,
    paths: string[],
  ): Gather['include'] => {
    if (!paths.length) return
    let shared = paths.filter((path) => {
      let [comp, prop] = path.split('.')
      return core.prop(comp, prop)?.computed
    })
    let extra = paths.filter((path) => !shared.includes(path))
    return new Map(own.map(({ m, doc }) => {
      let vocab = extra.length ? unioned([doc]) : core
      let here = extra.filter((path) => {
        let [comp, prop] = path.split('.')
        return vocab.prop(comp, prop)?.computed
      })
      return [m, [...shared, ...here].map((path) => `?${path}`)]
    }))
  }

  // A `.fields` projection over the merge. The members chose the entities and
  // the merge holds them whole, so each entity a path reaches is gathered
  // here, hop by hop and from every member, and the paths are read off the
  // lot the way a store reads them off its own rows.
  let projected = async (
    members: Member[],
    vocab: Vocab,
    p: Projection,
    found: Bundle[],
    live: boolean,
    include: Gather['include'],
  ): Promise<Bundle[]> => {
    if (!found.length) return []
    let held = new Map(found.map((b) => [eidOf(b), b]))
    let read = rows(
      {
        kind: 'and',
        clauses: [
          ...parse(`.entity.eid=${[...held.keys()].join(',')}`).clauses,
          ...projectionFields(p),
        ],
      },
      vocab,
      { computed: materialized(vocab) },
    )
    let seen = new Set(held.keys())
    while (true) {
      let got = read([...held.values()])
      let more = [...new Set(got.flatMap((r) => p.reaches.map((c) => r[c])))]
        .filter((e): e is string => typeof e == 'string' && !seen.has(e))
      if (!more.length) {
        return flat(p.fold(got)).map((b) => {
          let kind = held.get(eidOf(b))?.kind
          return kind ? { kind, ...b } : b
        })
      }
      for (let e of more) seen.add(e)
      let { bundles } = await gatheredRows(members, more, { live, include })
      for (let b of bundles) held.set(eidOf(b), b)
    }
  }

  // A component off a merged bundle the caller's own line would not carry:
  // one it did not name when it named any (@yaks/graph `wanted`), or one the
  // members' answers leave off unless named (`hidden`).
  let unasked = (comp: string, want: Set<string> | null, line: string) => {
    let kept = (want ? want.has(comp) : true) && !hidden(comp, line)
    return (b: Bundle): Bundle => {
      if (kept) return b
      let out: Bundle = { ...b }
      let homes = Object.entries((b._stores ?? {}) as Record<string, string>)
        .filter(([name]) => name != comp)
      delete out[comp]
      delete out._stores
      return { ...out, ...storesOf(Object.fromEntries(homes)) }
    }
  }

  /** The read, whole. One member and this is that member's own answer,
   * untouched. Several, and the line is split, each part asked of the members
   * that speak it, the eids in common taken (a filter's `&` is an
   * intersection), and the bundles composed.
   *
   * A window is the one place the split shows: `limit=` bounds each part
   * before the parts meet. Unless the caller asked for an order, and then the
   * sequence is nobody's to cut until the bundles are one: the order and the
   * window run over the merged answer, in the union's words. */
  let read = async (
    members: Member[],
    line: string,
    live = false,
    narrowed = false,
  ): Promise<unknown> => {
    if (members.length == 1) return await members[0].read(line, { live })
    let or = compound(line)
    // A line that names its eids selects nothing from a member holding none
    // of them, so it is read from the members `homes` says hold them (asked
    // by eid, and noted for the next read) rather than from every member,
    // most of which would start cold to search for nothing.
    let ids = !or && !narrowed ? eidsIn(line) : undefined
    if (ids) {
      let heard = await heardOf(members, ids, { live })
      let holding = new Set(
        heard.filter((h) => h.bundles.length).map((h) => h.at),
      )
      let kept = members.filter((m) => holding.has(m.at))
      if (!kept.length) return aggOf(line) == 'count' ? { count: 0 } : []
      return await read(kept, line, live, true)
    }
    let shaped = or ? stringify(or) : line
    let agg = aggOf(shaped)
    if (agg && agg != 'count') {
      throw refuse(
        `a ${agg} reads one app at a time and this reads them all — ask for ` +
          'the rows and reduce them',
      )
    }
    let { parts, global } = split(shaped)
    let orders = window(shaped)
    // A projection is read off the merge (`projected`), so the members are
    // asked only which entities the filter selects.
    let plain = global.filter((s) =>
      !AGGS.includes(firstWord(s)) && !(orders.order && orderWord(s)) &&
      firstWord(s) != 'fields'
    )
    let own = await declarations(members)
    let said = await spoken(members, own)
    let { words, apart, vocab } = said
    let sorted = sorting(orders, vocab)
    let p = planned(line, vocab)
    let speak = (name: string) => speakers(name, said, members)
    let searched = plain.some(filters)
    let { need, no } = selecting(parts, searched)
    // One line per part, for a line that is not `compound`. Only its eids are
    // wanted: whole, a store answered every row it held of a word to have
    // three of them kept (bug 0f70f696). A part of nothing but denials is
    // asked whole, since a member leaves a row of bare stamps out of a whole
    // answer and not out of a projected one, and so is a search, whose hits
    // carry their rank.
    let lines = (): [Member[], string][] =>
      need.length
        ? need.map(([name, part]) => [
          speak(name),
          (searched || denials(part.segs.flatMap((seg) => parse(seg).clauses))
            ? [...part.segs, ...plain]
            : [
              ...part.segs,
              ...plain.filter((seg) => seg != '*'),
              '.fields=entity.eid',
            ]).join('&'),
        ])
        : [[members, plain.join('&')]]
    let ranks = new Map<string, unknown>()
    // The eids each member answered under a denial, by the denial: it holds
    // nothing the denial leaves them out for.
    let cleared = new Map<string, Set<string>>()
    let clearing = (d: Denial, at: string) => JSON.stringify([d.line, at])
    let matches = async (
      who: Member[],
      query: string,
      no: Denial[],
      fields = '',
    ) => {
      // A member is asked only the words it speaks: it refuses any other.
      let rides = no.map((d) => ({ d, line: d.line, by: speak(d.name) }))
      let heard = await asked(
        who,
        (m) => {
          let mine = rides.filter((d) => d.by.includes(m)).map((d) => d.line)
          return (mine.length ? conjoin(query, ...mine) : query) + fields
        },
        undefined,
        live,
      )
      for (let { d, by } of rides) {
        for (let { at, bundles } of heard) {
          if (!by.some((m) => m.at == at)) continue
          let key = clearing(d, at)
          let held = cleared.get(key) ?? new Set()
          cleared.set(key, held)
          for (let b of bundles) held.add(eidOf(b))
        }
      }
      for (let [eid, rank] of ranksIn(heard)) ranks.set(eid, rank)
      return ordered(heard)
    }
    // The eids less those a denial leaves out in any other member that may
    // hold them, since that member can hold the piece it is about.
    let without = async (eids: string[], no: Denial[]) => {
      if (!eids.length || !no.length) return eids
      let heard = await Promise.all(no.map(async (d) => {
        let { name, has } = d
        let who = speak(name)
        let held = await Promise.all(
          who.map((m) => m.holds?.().catch(() => undefined)),
        )
        return await asked(
          who,
          (m, i) => {
            let clear = cleared.get(clearing(d, m.at))
            let list = eids.filter((e) =>
              !clear?.has(e) && (held[i]?.(e) ?? true)
            )
            return list.length
              ? `.entity.eid=${list.join(',')}&${has}&.fields=entity.eid`
              : null
          },
          undefined,
          live,
        )
      }))
      let out = new Set(heard.flat().flatMap((h) => h.bundles.map(eidOf)))
      return eids.filter((e) => !out.has(e))
    }
    // A word no member declares is refused whatever the other parts find.
    if (or) namesIn(or).forEach(speak)
    let eids = or
      ? await selected(
        selectors(or.clauses),
        (name, query, no, within) =>
          matches(
            name ? speak(name) : members,
            within ? conjoin(query, `.entity.eid=${within.join(',')}`) : query,
            no,
            '&.fields=entity.eid',
          ),
        without,
      )
      : await without(
        intersect(
          await Promise.all(
            lines().map(([who, query]) => matches(who, query, no)),
          ),
        ),
        no,
      )
    let { limit, after } = or ? windowOf(or) : { limit: limitOf(line) }
    // An OR's window belongs to the union, not to any arm. An eid cursor
    // already identifies the anchor in that sequence; a numeric cursor needs
    // the composed spine. An explicit order is settled on the merged rows.
    let numeric = or && !orders.order && typeof after == 'number'
    if (or && agg == 'count') return { count: eids.length }
    if (!orders.order && !numeric) {
      let start = typeof after == 'string' ? eids.indexOf(after) + 1 : 0
      eids = eids.slice(start, limit == null ? undefined : start + limit)
    }
    if (agg == 'count') return { count: eids.length }
    // The bundle is read from the members that speak a word the line named,
    // and carries those components (@yaks/graph `wanted`). A part this cannot
    // confirm is a component asks for the whole bundle rather than guess, and
    // `*` is the grammar's widest projection. A `.fields` projection reads
    // its properties off the whole merge, wherever they live.
    let named = or ? [...new Set(namesIn(or))] : [...parts.keys()]
    let want = named.length && !every(line) && !p &&
        named.every((n) => words.has(n) || core.all.includes(n))
      ? new Set(named)
      : null
    // In reach order, whatever order the line names its words in: the first
    // member holding the entity gives its spine, and so its `num`.
    // The component an order uses rides the gather and leaves via `unasked`.
    let order = orderPath(orders)
    let by = order ? vocab.aim(order)[0]?.comp : undefined
    let include = includeFrom(own, computedPaths(vocab, p, order))
    let asks = new Set([...named, ...(by ? [by] : [])].flatMap(speak))
    let from = !or && named.length && !p
      ? members.filter((m) => asks.has(m))
      : members
    // An ordered window is chosen by its order alone: every match is read for
    // that one property, and whole only where the window keeps it. Gathered
    // whole first, a store holding thousands of long rows ran out of memory
    // answering `.limit=3` (bug 0f70f696). The rows kept are sorted and cut
    // again below, so the cursor's own row stays among them. A path through a
    // reference is sorted by rows the window may drop, and a word two spaces
    // mean two things by has a value in each, so those are read whole.
    let path = order?.split('.') ?? []
    if (
      by && limit != null && eids.length > limit && path.length == 2 &&
      !apart.has(by)
    ) {
      let speaks = new Set(speak(by))
      // The number breaks the order's ties, where a member keeps one.
      let only = new Map(own.map(({ m, doc }) => [m, [
        'entity.eid',
        ...core.prop('entity', 'num') || doc.$defs?.entity?.properties?.num
          ? ['entity.num']
          : [],
        ...speaks.has(m) ? [order!] : [],
      ]]))
      let { bundles: keyed } = await gatheredRows(from, eids, {
        live,
        only,
      })
      let sequence = sorting({
        segs: orders.segs.filter((s) => orderWord(s) == 'order'),
        order: true,
      }, vocab)(keyed)
      let { after } = windowOf(parse(orders.segs.join('&')))
      let at = after == null
        ? -1
        : sequence.findIndex(({ entity }) =>
          (typeof after == 'number' ? entity.num : entity.eid) == after
        )
      let kept = new Set(
        sequence.slice(Math.max(at, 0), at + 1 + limit).map(eidOf),
      )
      eids = eids.filter((eid) => kept.has(eid))
    }
    let { bundles } = await gatheredRows(
      from,
      eids,
      {
        want: want && by ? new Set([...want, by]) : want,
        apart,
        said: by ? `${line}&?${by}` : line,
        must: or
          ? or.clauses.flatMap((c) => !optional(c) && head(c) ? [head(c)!] : [])
          : need.map(([name]) => name),
        live,
        include,
      },
    )
    let out = sorted(
      bundles.map((b) => {
        let rank = ranks.get(eidOf(b))
        return rank ? { ...b, rank } : b
      }),
    )
    if (numeric) {
      let start = out.findIndex((b) => b.entity.num == after) + 1
      out = out.slice(start, limit == null ? undefined : start + limit)
    }
    if (p) return await projected(members, vocab, p, out, live, include)
    return by ? out.map(unasked(by, want, line)) : out
  }

  /** The batch, split by component into one part per member, with every
   * `$alias` minted once for all of them. `key` derives the mints, so the
   * same batch sent again mints the same eids. */
  let routed = async (
    members: Member[],
    named: Member | undefined,
    bundles: Bundle[],
    key?: string,
    defaultSpace?: DefaultSpace,
    outside?: Outside,
  ): Promise<Routed> => {
    // A sandboxed copy owns only writes aimed at it, and a write aimed at a
    // member stays in its space: spaces share no home, so another space's
    // declarer, holder or mate is never where a part goes. Every routing
    // decision chooses from the same eligible members.
    members = members.filter((m) =>
      (!m.sandboxed || m == named) &&
      (!named || spaceOf(m) == spaceOf(named))
    )
    let scope = await declarations(members)
    let target = scope.find(({ m }) => m === named)
    let own = target?.doc.local
      ? [target]
      : scope.filter(({ doc }) => !doc.local)
    members = own.map(({ m }) => m)
    let { words, apart, vocab } = await spoken(members, own)
    let { entities, eids, aliases, fresh } = await minted(
      bundles,
      vocab,
      key,
      async (eids) => {
        let held = await gathered(members, eids)
        return [...held.values()].map((b) => ({ entity: b.entity, ...b.comps }))
      },
    )
    // Where the entity already lives, read only when the answer depends on
    // it: a death fans out to whoever holds the eid, and a shared word with no
    // member named goes to the one that already wears it.
    let asking = entities.flatMap((e, i) =>
      eids[i] && (dead(e) ||
          (!named && Object.keys(e).some((k) => isComp(k) && !words.has(k))))
        ? [eids[i]!]
        : []
    )
    let held = await gathered(members, asking)
    // Rows the caller named that no member holds, patched in shared words
    // alone, may be another store's: it takes the write whole, rather than a
    // member keeping a second row under the same id.
    if (
      outside && !named && !held.size && asking.length &&
      asking.length == entities.length &&
      entities.every((e, i) =>
        !fresh.has(eids[i]!) && e.$alias == null &&
        !Object.keys(e).some((k) => isComp(k) && words.has(k))
      )
    ) {
      let member = await outside([...new Set(asking)])
      if (member) return { parts: [{ member, entities }], aliases, fresh }
    }
    let by = (label: string) => members.find((m) => m.at == label)
    // What `$app` takes for a member: its name, or its `at` where another
    // member answers to the same name, as two spaces' `recipes` do.
    let called = (m: Member) =>
      members.filter((o) => (o.name ?? o.at) == (m.name ?? m.at)).length > 1
        ? m.at
        : m.name ?? m.at
    let slugs = (ms = members) =>
      ms.length > 3 ? `${ms.length} candidate apps` : ms.map(called).join(', ')
    let onBundle = (m?: Member) =>
      m ? `on the bundle, as "$app": "${called(m)}"` : 'on the bundle with $app'
    let remembered: Promise<Member | undefined> | undefined
    let preferred = () =>
      remembered ??=
        (members.length > 1 ? defaultSpace?.() : undefined)?.then((space) => {
          let there = members.filter((m) => spaceOf(m) == space)
          return there.length == 1 ? there[0] : undefined
        }) ?? Promise.resolve(undefined)
    let available = () => {
      if (!members.length) throw refuse('no app in reach — deploy an app first')
    }
    // The one member a bundle that cannot be split goes to.
    let only = async () => {
      if (named) return named
      if (members.length == 1) return members[0]
      let there = await preferred()
      if (there) return there
      available()
      throw refuse(
        `name the app this goes in ${onBundle(members[0])} — ${slugs()}`,
      )
    }
    let home = async (
      name: string,
      eid: string | null,
      mates: Member[],
    ): Promise<Member> => {
      let declared = words.get(name) ?? []
      let mine = eid ? held.get(eid)?.home ?? {} : {}
      if (declared.length) {
        // A word has one home: the first member to declare it. A second
        // member declaring the same word is a use of it, and its writes land
        // in the home. Where the entity already wears the word wins over
        // birth order, and a named member wins over both when it is one of
        // the declarers, since across spaces two members may mean two things
        // by one name.
        let where = mine[name] && by(mine[name])
        if (where && declared.includes(where)) return where
        if (named && declared.includes(named)) return named
        // Across spaces the shapes may disagree, and then the name is two
        // words: nothing here can pick between them, so the caller does.
        let homes = [...new Set(declared.map(spaceOf))]
          .map((s) => declared.find((m) => spaceOf(m) == s)!)
        if (apart.has(name) && homes.length > 1) {
          let there = await preferred()
          if (there && declared.includes(there)) return there
          throw refuse(
            `${name} has different declarations across spaces; name an app ` +
              `${onBundle(homes[0])} — ${slugs(homes)}`,
          )
        }
        return declared[0]
      }
      if (named) return named
      let where = mine[name] && by(mine[name])
      if (where) return where
      let holders = [...new Set(Object.values(mine))].map(by)
        .filter((m) => m != undefined)
      if (holders.length == 1) return holders[0]
      // A title beside a recipe is the recipe's title: a shared word with
      // nowhere else to go rides with the member whose own words are in the
      // same bundle, which is what makes writing a new entity one call.
      if (mates.length == 1) return mates[0]
      if (members.length == 1) return members[0]
      if (!holders.length && !mates.length) {
        let there = await preferred()
        if (there) return there
      }
      available()
      let could = [mates, holders, members].find((ms) => ms.length)!
      throw refuse(
        `which app should ${name} go in? name it ${onBundle(could[0])} — ${
          slugs(could)
        }`,
      )
    }
    let parts = new Map<Member, Bundle[]>()
    let add = (m: Member, e: Bundle) =>
      parts.set(m, [...(parts.get(m) ?? []), e])
    for (let [i, e] of entities.entries()) {
      let eid = eids[i]
      if (!eid) {
        add(await only(), e)
        continue
      }
      // Death is the whole entity's, so it goes wherever the entity is: every
      // member holding a piece of it, and the one named when none does yet.
      if (dead(e)) {
        let holders = [...new Set(Object.values(held.get(eid)?.home ?? {}))]
          .map(by).filter(Boolean) as Member[]
        for (let m of holders.length ? holders : [await only()]) {
          add(m, { entity: { eid }, tombstone: {} })
        }
        continue
      }
      // A `$was` guard rides with the component it guards, whether or not
      // this batch also writes that component: a precondition that lost its
      // part would silently stop guarding.
      let guards = (e.$was ?? {}) as Record<string, unknown>
      let names = [
        ...new Set([...Object.keys(e).filter(isComp), ...Object.keys(guards)]),
      ]
      let mine = new Map<Member, string[]>()
      let take = (m: Member, name: string) =>
        mine.set(m, [...(mine.get(m) ?? []), name])
      // The members' own words first: they are what a shared word rides with.
      for (let name of names.filter((n) => words.has(n))) {
        take(await home(name, eid, []), name)
      }
      let mates = [...mine.keys()]
      for (let name of names.filter((n) => !words.has(n))) {
        take(await home(name, eid, mates), name)
      }
      for (let [m, keys] of mine) {
        let was = Object.fromEntries(
          Object.entries(guards).filter(([n]) => keys.includes(n)),
        )
        add(m, {
          entity: { ...e.entity, eid },
          ...Object.fromEntries(
            keys.filter((n) => n in e)
              .map((n) => [n, (e as Record<string, unknown>)[n]]),
          ),
          ...(Object.keys(was).length ? { $was: was } : {}),
          // and the alias the caller named it by, which every part carries:
          // it is how a store tells an id this picked from one the caller
          // wrote down (@yaks/alias).
          ...(typeof e.$alias == 'string' ? { $alias: e.$alias } : {}),
        } as Bundle)
      }
    }
    return {
      parts: [...parts].map(([member, entities]) => ({ member, entities })),
      aliases,
      fresh,
    }
  }

  /** The write, whole: routed, rehearsed in every member, then committed. A
   * refusal in any member leaves every other unwritten, because the rehearsal
   * went first; a single part needs no second round trip, since its commit is
   * its rehearsal. A refusal after the rehearsal may follow another part's
   * commit, so it comes back marked `partial`: the caller must not send the
   * batch again. `check` stops at the rehearsal, which is then the answer. */
  let written = async (
    members: Member[],
    named: Member | undefined,
    bundles: Bundle[],
    opts: WriteOpts = {},
  ): Promise<{
    bundles: Bundle[]
    aliases: Record<string, string>
    where: string
  }> => {
    let { key, check = false, defaultSpace, outside } = opts
    if (!bundles.length) {
      return { bundles: [], aliases: {}, where: '' }
    }
    let { parts, aliases, fresh } = await routed(
      members,
      named,
      bundles,
      key,
      defaultSpace,
      outside,
    )
    if (!parts.length) {
      throw refuse(
        'No bundle has a change to route. Send a component patch, ' +
          'a $delete, or a $was guard alongside the entity address. ' +
          'For example, bundles: [{"entity":{"eid":"<eid>"},"doc":{"title":"…"}}].',
      )
    }
    if (parts.length > 1 && !check) {
      await Promise.all(parts.map((p) => p.member.apply(p.entities, true)))
    }
    let outs = await Promise.all(
      parts.map((p) => p.member.apply(p.entities, check)),
    ).catch((e) => {
      throw parts.length > 1 && !check ? Object.assign(e, { partial: true }) : e
    })
    let applied = outs.flat()
    if (!check) {
      let born = new Map<string, string[]>()
      for (let { member, entities } of parts) {
        for (let e of entities) {
          let eid = e.entity.eid
          let h = homes.get(eid)
          if (dead(e)) homes.delete(eid)
          else if (h) {
            if (!h.ats.includes(seat(member))) h.ats = [...h.ats, seat(member)]
          } else if (fresh.has(eid)) {
            born.set(eid, [...born.get(eid) ?? [], seat(member)])
          }
        }
      }
      for (let [eid, ats] of born) learn(eid, ats, null)
    }
    // Where a `$alias` landed. A member may put a bundle somewhere other than
    // the id minted for it: one carrying a name somebody already holds is a
    // patch of that entity (@yaks/alias), and the batch as applied says so.
    for (let b of applied) {
      if (callerAlias(b.$alias)) aliases[b.$alias] = b.entity.eid
    }
    return {
      bundles: applied,
      aliases,
      where: parts.map((p) => p.member.at).join(' and '),
    }
  }

  /** The read, live. One member and this is that member's own watch. With
   * several, each member that speaks a word the line names watches its part
   * of the line, and any frame one sends is news: the line is read again,
   * whole, and its answer sent with `reset` when it moved. So a watch answers
   * exactly what the read does, its merge, order and count included. Reads
   * the news raises while one is out share the next. Each frame's revisions
   * are under their members' `at` ({@link named}); a read again says the
   * newest each member's news had said when it began, which its rows are no
   * older than. */
  let watch = (
    members: Member[],
    line: string,
    sink: (frame: Frame) => void,
  ): () => void => {
    let [one] = members
    if (members.length == 1 && one.watch) {
      return one.watch(line, (frame) => sink(named(frame, one.at)))
    }
    let closed = false, reading = false, again = false
    let said: string | undefined
    let heard: Record<string, number> = {}
    let send = (frame: Frame, key: string) => {
      if (closed || key == said) return
      said = key
      sink(frame)
    }
    let ask = async () => {
      if (reading) return void (again = true)
      reading = true
      do {
        again = false
        let at = { ...heard }
        try {
          let out = await read(members, line, true)
          let frame = Array.isArray(out)
            ? { bundles: out as Bundle[], reset: true }
            : out as Frame
          let key = JSON.stringify(frame)
          if (Object.keys(at).length) frame = { ...frame, revision: at }
          send(frame, key)
        } catch (e) {
          send({ refused: e }, `refused ${(e as Error)?.message}`)
        }
      } while (again && !closed)
      reading = false
    }
    let stops: (() => void)[] = []
    void ask()
    void news(members, line).then((lines) => {
      for (let [m, part] of lines) {
        if (closed) continue
        stops.push(m.watch!(part, (frame) => {
          let revision = named(frame, m.at).revision as
            | Record<string, number>
            | undefined
          for (let [at, n] of Object.entries(revision ?? {})) {
            heard[at] = Math.max(heard[at] ?? n, n)
          }
          void ask()
        }))
      }
    }, (e) => send({ refused: e }, `refused ${(e as Error)?.message}`))
    return () => {
      closed = true
      for (let stop of stops) stop()
    }
  }

  // Who tells a watch across members that its answer may have moved, and
  // what each watches: every member speaking a word the line names, its part
  // of the line (a request, `?loan`, as the presence of the word), with the
  // filters every part rides with. A line naming no word is watched whole by
  // every member. Riders and reductions shape an answer, not which rows
  // move it, so they stay out.
  let news = async (
    members: Member[],
    line: string,
  ): Promise<[Member, string][]> => {
    let live = members.filter((m) => m.watch)
    // What a denial leaves out moves the answer as it comes and goes.
    let leaving =
      (homes: (name: string) => Member[]) =>
      ({ name, has }: Denial): [Member, string][] =>
        homes(name).map((m) => [m, has])
    let or = compound(line)
    if (or) {
      let said = await spoken(live)
      let homes = (name?: string) => name ? speakers(name, said, live) : live
      let watch = (s: Selection): [Member, string][] =>
        s.kind == 'ask'
          ? homes(s.name).map((m) => [m, s.line])
          : s.kind == 'but'
          ? [...watch(s.of), ...s.no.flatMap(leaving(homes))]
          : s.parts.flatMap(watch)
      return [
        ...watch(selectors(or.clauses)),
        ...or.clauses.filter(optional).flatMap((c) =>
          homes(head(c)).map((m): [Member, string] => [m, `.${head(c)}`])
        ),
      ]
    }
    let { parts, global } = split(line)
    let rides = global.filter((s) =>
      ![...RIDERS, ...AGGS].includes(firstWord(s))
    )
    if (!parts.size) return live.map((m) => [m, rides.join('&') || '.entity'])
    let said = await spoken(live)
    let homes = (name: string) => speakers(name, said, live)
    let { need, no } = selecting(parts, rides.some(filters))
    let asks = [...parts].filter(([, part]) => part.asks)
    return [
      ...need.length
        ? []
        : no.length
        ? live.map((m): [Member, string] => [m, rides.join('&')])
        : [],
      ...[...need, ...asks].flatMap(([name, part]) => {
        let segs = part.asks ? [`.${name}`] : part.segs
        let one = [...segs, ...rides].join('&')
        return homes(name).map((m): [Member, string] => [m, one])
      }),
      ...no.flatMap(leaving(homes)),
    ]
  }

  return { read, watch, composed, located, routed, written, spoken }
}

// The keys of a bundle that name no component: its address and its death.
// Everything a `$` opens is the wire's own (`$was`, `$delete`, `$actor`).
let NOT_A_COMP = ['entity', 'tombstone']

let isComp = (k: string) => !NOT_A_COMP.includes(k) && !k.startsWith('$')

// Every `$alias` in the batch, minted here. A bundle that lands in two members
// must land under one eid, so content-addressed ids are derived by the same
// rules as a store (a new entity's first name, @yaks/alias, among them), the
// rest are minted, and every member gets the one answer. A bundle with no
// address at all is minted the same way.
let minted = async (
  bundles: Bundle[],
  vocab: Vocab,
  key: string | undefined,
  held: (eids: string[]) => Promise<Bundle[]>,
) => {
  let ordinal = 0
  let fresh = new Set<string>()
  let mint = () => {
    let eid = key
      ? derivedEid(JSON.stringify(['outbox', key, ordinal++]))
      : crypto.randomUUID()
    fresh.add(eid)
    return eid
  }
  let stated = bundles.map((e): Bundle => {
    let eid = e.entity?.eid
    if (typeof eid == 'string') return e
    // An eid is the only address that holds across members: a num is one
    // store's, so a bundle naming one names nothing here, and minting an eid
    // for it would write a new entity where the caller meant an existing one.
    if (e.entity?.num != null) {
      throw refuse(
        'entity.num addresses nothing here — name the entity by its eid',
      )
    }
    return { ...e, entity: { ...e.entity, eid: mint() } }
  })
  let derive = {
    ...identities(vocab),
    ...(vocab.comp('archetype') ? archetypes().derive : {}),
    ...edges(vocab).derive,
    ...keys(vocab).derive,
    ...(vocab.comp('alias') ? names().derive : {}),
  }
  // The store sees only the tombstone. Check the relation before the router
  // discards it, so an unknown relation cannot mint a fresh id for a drop.
  let drops = stated.filter((b) => dead(b) && b.edge && isAlias(b.entity.eid))
  if (drops.length) statedEdges(vocab)(drops)
  let resolved = await resolve(stated, vocab, derive, mint, held)
  let aliases = Object.fromEntries(
    resolved.flatMap((e) =>
      callerAlias(e.$alias) ? [[e.$alias, e.entity.eid]] : []
    ),
  )
  let eids = resolved.map((e) => e.entity.eid)
  // An alias stands wherever an eid goes (a ref property, an edge's end, a
  // nested bundle's address), so the swap is the whole batch's, by value.
  let swap = (v: unknown): unknown =>
    typeof v == 'string'
      ? (Object.hasOwn(aliases, v) ? aliases[v] : v)
      : Array.isArray(v)
      ? v.map(swap)
      : v && typeof v == 'object'
      ? Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map((
          [k, x],
        ) => [k, swap(x)]),
      )
      : v
  let entities = stated.map((e, i) => {
    let one = swap(resolved[i]) as Bundle
    if (!eids[i]) return one
    // The alias rides along. A store's own mint phase reads `$alias` to tell
    // an id the graph picked from one a caller wrote down, which decides
    // whether a name somebody already holds moves this entity onto theirs or
    // is refused as a clash.
    let said = e.entity?.eid
    return {
      ...one,
      entity: { ...one.entity, eid: eids[i]! },
      ...(typeof said == 'string' && said.startsWith('$')
        ? { $alias: said }
        : {}),
    }
  })
  return { entities, eids, aliases, fresh }
}
