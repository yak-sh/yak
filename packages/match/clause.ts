// One clause of a query to one test over a bundle. This is the routing half:
// where ./value.ts knows how a value compares, this knows what a dotted path
// names — a property on this entity, a component it either has or does not, a
// reference followed to another entity, the children pointing back at it, the
// kind it displays as, or a search term to look for in its text.
//
// Every route is resolved through the vocabulary, never guessed, and the tests
// are built once, when the query is compiled: a path that names no property, a
// comparison a property's type cannot answer, or a directive that needs an
// index is refused there and then, before any bundle is read.

import {
  BACKLINKS,
  bare,
  type Clause,
  compares,
  idFragment,
  listed,
  type Pred,
  type Range,
  type Refs,
  type Value,
  type Walk,
  WALK_LIMIT,
} from '@yaks/query/core'
import { holds, identity, literals, Unsupported } from '@yaks/sql/operands'
import { type Assoc, type Hop, jsonValued, type Vocab } from '@yaks/vocab'
import { Unknown, valueless } from '@yaks/vocab/runtime'
import {
  type Bundle,
  comp,
  type Computed,
  follow,
  type Index,
  reader,
  wears,
} from './read.ts'
import { check, EXISTS, numeric } from './value.ts'
import { search } from './text.ts'

/** The package name an `Unsupported` error carries, so a refusal reports which
 * of the two evaluators refused. */
export let BY = '@yaks/match'

/**
 * A compiled test: does this bundle satisfy the clause? The whole bundle array
 * is passed along with it, because a reference, a backlink and a reverse hop
 * are questions about other entities.
 */
export type Test = (bundle: Bundle, among: Index) => boolean

/**
 * What a run needs besides the clause: the vocabulary, the reference moment,
 * and the rules that read the vocabulary's computed properties.
 */
export type Ctx = {
  v: Vocab
  now: number
  computed: Computed
  storageOrder?: boolean
  /** Accept any matching rows when no order or cursor is requested. */
  unordered?: boolean
  exactIds?: boolean
  eids?: readonly string[]
  /** Select tombstoned entities too. */
  graves?: boolean
}

/**
 * A set every entity a clause can select is inside of: the entities wearing a
 * component, the ones whose property files under one of some keys, the ones
 * whose number lies between two bounds (an open end is infinite), or a list of
 * ids. A compiled clause states these as it builds its test, from the test
 * itself, so a store with an index reads one of them rather than scanning
 * everything — and still runs the test on each, so a need only ever narrows
 * what is read.
 */
export type Need =
  | { comp: string }
  | { comp: string; prop: string; keys: string[] }
  | { comp: string; prop: string; range: [number, number] }
  | { eids: string[] }

/** A compiled clause: its test, the sets its matches must lie inside, and
 * whether it is a question about the entity alone — false when it follows a
 * reference, reads a backlink or walks, so its answer can change when another
 * entity does. */
export type Arm = { test: Test; needs: Need[]; alone: boolean }

let YES: Test = () => true
let NO: Test = () => false
let arm = (test: Test, needs: Need[] = [], alone = true): Arm => ({
  test,
  needs,
  alone,
})
let wearing = (comp: string): Need[] => comp == 'entity' ? [] : [{ comp }]

// Display text for route decisions. Scalar tests and keyed candidates retain
// the structured operand, so punctuation in a literal cannot become syntax.
let flat = (val: Value | null): string => {
  if (val == null) return ''
  if (val.kind == 'scalar' || val.kind == 'time') return val.raw
  if (val.kind == 'list') return val.items.map(flat).join(',')
  let r = val as Range
  return `${flat(r.lo)}..${r.exclusiveEnd ? '.' : ''}${flat(r.hi)}`
}

// The operator name ./value.ts switches on: '' equals (and, with an empty
// operand, absence), '!' not-equals, '~' contains, the comparisons unchanged,
// 'exists' presence, 'want' the value-less projection request.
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

// The keys an equality files under, where a keyed index can answer it: a text,
// enum or eid property compared to one value or a list of them. `eq` in
// ./value.ts reads a range before a list and an empty item as absence, and
// neither files under a key.
let KEYED = ['text', 'enum', 'eid']
let keys = (op: string, value: Value | null, tag: string): string[] | null => {
  if (op != '' || !KEYED.includes(tag)) return null
  let out = literals(value)
  return out ? [...new Set(out)] : null
}

// The bounds a number property's value lies within when a comparison, a range
// or one number holds, where an index over the property's numbers can answer
// it. Anything else (a list, an absence, an operand that is not a number) has
// no bounds.
let BANDED = ['number', 'priority']
let band = (
  op: string,
  value: Value | null,
  tag: string,
): [number, number] | null => {
  if (!BANDED.includes(tag)) return null
  let raw = flat(value)
  let n = (s: string) => numeric(s) ? Number(s) : NaN
  let r = op == '' && value?.kind == 'range'
    ? [flat(value.lo), flat(value.hi)]
    : null
  let [lo, hi] = op == '<' || op == '<='
    ? [-Infinity, n(raw)]
    : op == '>' || op == '>='
    ? [n(raw), Infinity]
    : op != ''
    ? [NaN, NaN]
    : r
    ? [n(r[0]), n(r[1])]
    : [n(raw), n(raw)]
  return Number.isNaN(lo) || Number.isNaN(hi) ? null : [lo, hi]
}

// A test over a property read off one entity, or a refusal naming the
// predicate. A test that fails on an absent value can only pass on an entity
// wearing the component, which is its need; an equality a keyed index answers
// needs those keys too.
let scalar = (
  ctx: Ctx,
  hop: Hop,
  p: Pred,
): { hit: (b: Bundle | undefined, among: Index) => boolean; needs: Need[] } => {
  let read = reader(ctx.v, hop.comp, hop.prop, ctx.computed)
  if (!read) {
    throw new Unsupported(
      'a computed property',
      `.${hop.comp}.${hop.prop} has no registered rule`,
      BY,
    )
  }
  // A JSON value is compared by nothing yet: presence is the one question
  // asked of it, as @yaks/sql answers it.
  if (read.tag == 'jsonb' && opOf(p) != EXISTS) {
    throw new Unsupported(
      'a filter on it',
      jsonValued(`${hop.comp}.${hop.prop}`),
      BY,
    )
  }
  let op = opOf(p)
  // The moment is asked for only by a time phrase: reading it ties the compiled
  // form to that moment (./match.ts `once`).
  let hit = check(
    op,
    p.value ?? { kind: 'scalar', raw: '' },
    read.tag,
    () => ctx.now,
  )
  if (!hit) {
    throw new Unsupported(
      'this predicate',
      `.${hop.comp}.${hop.prop} ${p.op}`,
      BY,
    )
  }
  let needs: Need[] = []
  if (read.bound && !hit(null)) {
    needs.push({ comp: hop.comp })
    let ks = read.stored && keys(op, p.value, read.tag)
    if (ks) needs.push({ comp: hop.comp, prop: hop.prop, keys: ks })
    let range = read.stored && band(op, p.value, read.tag)
    if (range) needs.push({ comp: hop.comp, prop: hop.prop, range })
  }
  return { hit: (b, among) => hit(b ? read.read(b, among) : null), needs }
}

// A single-hop predicate: a direct property, or a test for the component itself
// (an empty leaf prop, which is the presence form). `.review` and `.review~=`
// ask for entities that have the component, `!review` for those that do not; a
// value compared with a component never reaches here (`compile`, `valueless`).
let single = (ctx: Ctx, hop: Hop, p: Pred): Arm => {
  let op = opOf(p)
  if (op == 'want') return arm(YES) // a projection request, not a filter
  if (!hop.prop) {
    let present = op == '~' || op == EXISTS
    return arm(
      (b) => wears(b, hop.comp) == present,
      present ? wearing(hop.comp) : [],
    )
  }
  // On the identity component, `=` names entities instead of comparing a
  // property, so it is a set lookup — the same operand list @yaks/sql compiles
  // to `in (?, …)`.
  if (hop.comp == 'entity' && op == '') {
    let set = identity(hop.prop, p.value, ctx.exactIds)
    if (set) {
      let eids = new Set(set.eids)
      return arm(
        (b) =>
          eids.has(b.entity.eid) ||
          set.numbered.some((id) => holds(b.entity, id)),
        set.numbered.length ? [] : [{ eids: [...eids] }],
      )
    }
  }
  let { hit, needs } = scalar(ctx, hop, p)
  return arm((b, among) => hit(b, among), needs)
}

let isRef = (v: Vocab, hop: Hop) =>
  v.prop(hop.comp, hop.prop)?.category == 'ref'

/** Refuses a path that has a hop before its leaf that is not a reference
 * property, the one thing a path can follow. */
export let chained = (v: Vocab, hops: Hop[]): void => {
  for (let h of hops.slice(0, -1)) {
    if (!isRef(v, h)) {
      throw new Unsupported(
        'a path',
        `.${h.comp}.${h.prop} is not a reference`,
        BY,
      )
    }
  }
}

// A dereference path: a chain of one-to-one lookups through reference
// properties, ending in a leaf property tested against the operator. Every hop
// but the last must be a reference, and every step is looked up in the bundle
// array — an entity the array does not hold reads as an absent value, exactly
// as a missing row does.
let path = (ctx: Ctx, hops: Hop[], p: Pred): Arm => {
  let op = opOf(p)
  if (op == 'want') return arm(YES)
  let root = hops[0]
  chained(ctx.v, hops)
  let reach = follow(hops)
  let leaf = hops[hops.length - 1]
  // The leaf is a component rather than a property: does the target have it?
  if (!leaf.prop) {
    let present = op == '~' || op == EXISTS
    return arm(
      (b, among) => {
        let t = reach(b, among)
        return (!!t && wears(t, leaf.comp)) == present
      },
      present ? wearing(root.comp) : [],
      false,
    )
  }
  let { hit } = scalar(ctx, leaf, p)
  // For the operators only a present value can satisfy, the entity must also
  // have the path's root component. The absent forms skip that check on
  // purpose, so `!maker.title` selects rows with no maker as well as rows
  // whose maker has no title. @yaks/sql narrows the same predicates the same
  // way (bind.ts, `needsRoot`).
  let rooted = op == EXISTS || ['<', '<=', '>', '>='].includes(op) ||
    ((op == '' || op == '~') && flat(p.value) != '')
  return arm(
    (b, among) =>
      (!rooted || wears(b, root.comp)) && hit(reach(b, among), among),
    rooted ? wearing(root.comp) : [],
    false,
  )
}

// `.kind=K`: the entity has every component K is, and no kind ordered before
// it has all of its own — that is, K is the most specific kind the entity is.
// A plural folds to the singular (`.kind=reviews` reads as `.kind=review`).
let kindScope = (ctx: Ctx, value: string): Arm => {
  let kinds = ctx.v.kinds
  let k = kinds.includes(value)
    ? value
    : value.endsWith('s') && kinds.includes(value.slice(0, -1))
    ? value.slice(0, -1)
    : null
  if (!k) throw new Unsupported('.kind', `${value} names no kind`, BY)
  let is = (kind: string) => ctx.v.kind(kind)!.is
  let mine = is(k)
  let earlier = kinds.slice(0, kinds.indexOf(k)).map(is)
  let all = (b: Bundle, comps: string[]) => comps.every((c) => wears(b, c))
  return arm(
    (b) => all(b, mine) && !earlier.some((e) => all(b, e)),
    mine.flatMap(wearing),
  )
}

// `.refs=X`: the backlinks of X — every entity holding a reference to it, over
// every reference property the vocabulary declares. The presence and absence
// forms are refused: "references anything" is a different question, and
// answering it as a union over all reference properties would not be what the
// query means.
let refs = (ctx: Ctx, r: Refs): Test => {
  if (r.op != '=' || !r.value) {
    throw new Unsupported('.refs', BACKLINKS, BY)
  }
  let props = ctx.v.refProps()
  return (b, among) =>
    !!among.of(r.value) &&
    props.some(([c, p]) => comp(b, c)?.[p] === r.value)
}

// The walk, in memory: `.cites[<=3]->p1` selects the bundles that reach the
// target in at most `depth` hops; `<-` selects the bundles the target reaches.
// A hop is one (from, to) pair, and a bundle can supply one in three ways — an
// edge entity, which has the relation's tag component alongside `edge{from,to}`
// (`cites {}` beside `edge`); an entity's own reference property (`fork.from`
// reads as this entity → the entry); or a chain of reference properties
// composed into one pair (`fork.from.entry.session` reads as this entity → the
// session of the entry it forked from). All three are resolved through the same
// vocabulary
// @yaks/edge and @yaks/sql read. The closure is one breadth-first traversal per
// bundle array, capped at the same row count as the recursive CTE @yaks/sql
// emits, then a set lookup per candidate; the target itself is selected only
// when a cycle leads back to it.
let relation = (v: Vocab, name: string): string | undefined =>
  v.comp('edge') && v.all.find((tag) => {
    let said = v.comp(tag)?.keywords?.edge
    return said === true ? tag == name : said === name
  })

type Step = (b: Bundle, among: Index) => [string, string] | undefined
let stepOf = (ctx: Ctx, w: Walk): Step => {
  let spelled = `.${w.path.join('.')}`
  let tag = w.path.length == 1 ? relation(ctx.v, w.path[0]) : undefined
  if (tag) {
    return (b) => {
      let e = wears(b, tag) ? comp(b, 'edge') : undefined
      return typeof e?.from == 'string' && typeof e?.to == 'string'
        ? [e.from, e.to]
        : undefined
    }
  }
  let hops: Hop[] = []
  try {
    hops = ctx.v.aim(w.path.join('.'))
  } catch { /* an unknown word: refused below */ }
  if (!hops.length || !hops.every((h) => h.prop && isRef(ctx.v, h))) {
    throw new Unsupported(
      'a walk',
      `${spelled} is neither a relation nor a chain of reference properties`,
      BY,
    )
  }
  // A chain follows one reference to the next, each link read off the bundle
  // the previous one named: a link the array does not hold produces no pair,
  // exactly as a missing join row drops it from the set of hops.
  return (b, among) => {
    let eid = comp(b, hops[0].comp)?.[hops[0].prop]
    for (let h of hops.slice(1)) {
      if (typeof eid != 'string') return undefined
      let next = among.of(eid)
      eid = next && comp(next, h.comp)?.[h.prop]
    }
    return typeof eid == 'string' ? [b.entity.eid, eid] : undefined
  }
}

let walk = (ctx: Ctx, w: Walk): Test => {
  let step = stepOf(ctx, w)
  let [here, there] = w.dir == '->' ? [1, 0] : [0, 1]
  let id = identity('eid', w.target)
  let reached = new WeakMap<Index, Set<string>>()
  let closure = (among: Index): Set<string> => {
    let out = new Set<string>()
    let t = among.of(w.target) ??
      among.list.find((b) => !!id?.numbered.some((n) => holds(b.entity, n)))
    if (!t) return out
    let pairs = among.list.flatMap((b) => {
      let p = step(b, among)
      return p ? [p] : []
    })
    if (w.depth == null) {
      let adj = new Map<string, string[]>()
      for (let p of pairs) {
        let next = adj.get(p[here])
        if (!next) adj.set(p[here], next = [])
        next.push(p[there])
      }
      let queue = [t.entity.eid]
      let seen = new Set(queue)
      for (let i = 0; i < queue.length; i++) {
        for (let e of adj.get(queue[i]) ?? []) {
          if (seen.has(e)) continue
          seen.add(e)
          queue.push(e)
          out.add(e)
          if (out.size == WALK_LIMIT) return out
        }
      }
      return out
    }
    let frontier = new Set([t.entity.eid])
    for (let d = 0; d < w.depth && frontier.size; d++) {
      let next = new Set<string>()
      for (let p of pairs) {
        if (frontier.has(p[here]) && !out.has(p[there])) next.add(p[there])
      }
      for (let e of next) out.add(e)
      frontier = next
    }
    return out
  }
  return (b, among) => {
    let hit = reached.get(among)
    if (!hit) reached.set(among, hit = closure(among))
    return hit.has(b.entity.eid)
  }
}

// The operators a cardinality test compares its count with.
let COUNTS: Record<string, string> = {
  '=': '=',
  '!=': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
}
let counted = (n: number, op: string, m: number): boolean =>
  op == '='
    ? n == m
    : op == '!='
    ? n != m
    : op == '<'
    ? n < m
    : op == '<='
    ? n <= m
    : op == '>'
    ? n > m
    : n >= m

// A reverse hop: the entities whose child rows point back at them, named by the
// vocabulary's derived association (`.reviews` = the reviews whose `product` is
// this entity). `.reviews` tests for at least one, `!reviews` for none,
// `.reviews>=5` counts them, and `.reviews.stars=5` asks whether any child
// matches. A child predicate goes through the same clause compiler, over the
// child bundle, so anything refused there refuses the whole hop.
let reverse = (ctx: Ctx, name: string, a: Assoc, p: Pred): Test => {
  // The children of one entity: from the source's keyed index where it keeps
  // one, else from one pass over the bundles per run, grouped by the entity
  // they point at — never a scan per entity tested.
  let grouped = new WeakMap<Index, Map<string, Bundle[]>>()
  let points = (k: Bundle, eid: string) => comp(k, a.comp)?.[a.prop] === eid
  let kids = (b: Bundle, among: Index): Bundle[] => {
    let eid = b.entity.eid
    if (among.keyed) {
      return [...among.keyed(a.comp, a.prop, eid).values()]
        .filter((k) => points(k, eid))
    }
    let by = grouped.get(among)
    if (!by) {
      grouped.set(among, by = new Map())
      for (let k of among.list) {
        let to = comp(k, a.comp)?.[a.prop]
        if (typeof to != 'string') continue
        let at = by.get(to)
        if (!at) by.set(to, at = [])
        at.push(k)
      }
    }
    return by.get(eid) ?? []
  }
  let rest = p.path.slice(1)
  let value = flat(p.value)
  if (!rest.length && !p.where) {
    if (p.op == '!' || (p.op == '~=' && !value)) {
      return (b, among) => kids(b, among).length > 0
    }
    if (p.op == '=' && !value) return (b, among) => kids(b, among).length == 0
    let op = COUNTS[p.op]
    if (!op || !/^\d+$/.test(value)) {
      throw new Unsupported(
        'a reverse hop',
        `.${name}${p.op}${value} is neither a count nor a child filter`,
        BY,
      )
    }
    let n = Number(value)
    return (b, among) => counted(kids(b, among).length, op, n)
  }
  // Inside the hop the identity component names the child, not the entity being
  // tested, so a child predicate that reached it would silently ask a different
  // question. A child path that turns back again is aimed as far as it goes
  // forward, and its own reverse hop is read from the child.
  let back = ctx.v.turn(rest)
  if (
    rest.length && !ctx.v.assoc(rest[0]) &&
    ctx.v.aim((back > 0 ? rest.slice(0, back) : rest).join('.'))
      .some((h) => h.comp == 'entity')
  ) {
    throw new Unsupported(
      'a reverse hop through the spine',
      `.${name}.${rest.join('.')}`,
      BY,
    )
  }
  let inner = clause(ctx, p.where ?? { ...p, path: rest, not: undefined })
  return (b, among) => kids(b, among).some((k) => inner(k, among)) != !!p.not
}

// A bare word: a search over the entity's text. Every stored text property of
// every component the entity has is searched — the same fields a full-text
// index covers by default.
let words = (ctx: Ctx, value: string): Test => {
  let hit = search(value)
  if (!hit) return NO
  let fields = ctx.v.all.flatMap((c) =>
    ctx.v.props(c)
      .map((p) => ctx.v.prop(c, p)!)
      .filter((prop) =>
        !prop.computed && prop.category == 'scalar' && prop.scalar == 'text'
      )
      .map((prop) => [c, prop.prop] as [string, string])
  )
  return (b) =>
    fields.some(([c, p]) => {
      let v = comp(b, c)?.[p]
      return typeof v == 'string' && hit(v)
    })
}

// A conjunction as one test: a loop rather than `every`, since it runs once
// per candidate, and the sets its matches lie inside are every clause's, since
// each clause has to hold.
let all = (arms: Arm[]): Arm => {
  let ts = arms.map((a) => a.test)
  let n = ts.length
  return arm(
    (b, among) => {
      for (let i = 0; i < n; i++) if (!ts[i](b, among)) return false
      return true
    },
    arms.flatMap((a) => a.needs),
    arms.every((a) => a.alone),
  )
}

/**
 * Compile one filter clause into a test and the sets its matches lie inside.
 * Directives are read off the query before this runs; anything left that this
 * package cannot answer exactly throws {@link Unsupported} here, at compile
 * time.
 */
export let compile = (ctx: Ctx, c: Clause): Arm => {
  if (c.kind == 'never') return arm(NO, [{ eids: [] }])
  if (c.kind == 'text') return arm(words(ctx, c.value))
  if (c.kind == 'and') return all(c.clauses.map((x) => compile(ctx, x)))
  if (c.kind == 'or') {
    let arms = c.clauses.map((x) => compile(ctx, x))
    let ts = arms.map((a) => a.test)
    return arm(
      (b, among) => ts.some((t) => t(b, among)),
      [],
      arms.every((a) => a.alone),
    )
  }
  // A removal is about the batch under evaluation, not about a row: the
  // source says what the batch took off (@yaks/sql's `gone` extension says it
  // to SQL).
  if (c.kind == 'gone') {
    let comp = c.comp
    return arm(
      (b, among) => among.gone?.(comp)?.has(b.entity.eid) ?? false,
      [],
      false,
    )
  }
  if (c.kind == 'refs') return arm(refs(ctx, c), [], false)
  if (c.kind == 'walk') return arm(walk(ctx, c), [], false)
  if (c.kind == 'pred') {
    // A piece of an id asks for the eids starting with it, as SQL reads it.
    let fragment = idFragment(c)
    if (fragment) return compile(ctx, fragment)
    if (c.path[0] == 'kind' && c.path.length == 1) {
      return kindScope(ctx, flat(c.value))
    }
    // A plural at the head of the path is a reverse association, read from the
    // far side of a reference; anything else is resolved forward through the
    // vocabulary.
    let assoc = ctx.v.assoc(c.path[0])
    if (assoc) return arm(reverse(ctx, c.path[0], assoc, c), [], false)
    let back = ctx.v.turn(c.path)
    if (back > 0) {
      let hops = ctx.v.aim(
        [...c.path.slice(0, back), 'entity', 'eid'].join('.'),
      )
      chained(ctx.v, hops)
      let reach = follow(hops)
      let hit = reverse(ctx, c.path[back], ctx.v.assoc(c.path[back])!, {
        ...c,
        path: c.path.slice(back),
      })
      return arm(
        (b, among) => {
          let target = reach(b, among)
          return !!target && hit(target, among)
        },
        wearing(hops[0].comp),
        false,
      )
    }
    if (c.where && !c.not && c.op == '!') {
      let hops = ctx.v.aim([...c.path, 'entity', 'eid'].join('.'))
      chained(ctx.v, hops)
      let reach = follow(hops)
      let hit = clause(ctx, c.where)
      return arm(
        (row, index) => {
          let target = reach(row, index)
          return !!target && hit(target, index)
        },
        wearing(hops[0].comp),
        false,
      )
    }
    if (c.not || c.where) {
      throw new Unsupported('a reverse association', c.path.join('.'), BY)
    }
    let hops = ctx.v.aim(c.path.join('.'), bare(c))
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
  throw new Unsupported(`the ${(c as Clause).kind} directive`, '', BY)
}

/** One filter clause compiled to its test alone. */
export let clause = (ctx: Ctx, c: Clause): Test => compile(ctx, c).test
