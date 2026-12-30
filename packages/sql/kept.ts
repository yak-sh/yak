// A query compiled once per shape. Lowering a query is the expensive part of
// a read, and a read is asked again and again with only its values changed: the
// effects pool asks for each handler's due run at a new `now` every pass, a
// write scopes its effects to the entities it touched, a transcript is read
// from the line after the last one read. So `compile` keeps the statement each
// shape lowered to and binds the next call's values into it.
//
// A shape is the AST with every generated id it compares against, and every
// whole number a numeric property is compared above or below, stood in for by
// its place, as are those its scope compares (`visibility`: a reader's scope
// names the reader), plus every input the lowering reads: the options' data,
// the registries by identity, the extensions' hooks, the archetype catalog's
// answers, the file's schema, and the census's choices of road (./bind.ts
// `walks`, `sorts`, `crowded`, `numbered`, `rarest`).
// The values a kept statement binds anew are the clock, the root candidates
// (`eids`), those ids and numbers, the integer ids the ids resolve to, the
// store's tags (./derived.ts `Tags`), and the rows an open write moved
// (./archetype.ts `pending`), so one statement serves every store of a
// vocabulary, and every write that moves as many rows into the same shapes.
//
// Where each value lands is proved, never inferred from the binder's code: a
// shape seen a second time is lowered twice more, at two fixed instants, with
// stand-in ids. Each parameter must then be the same in all of them (a
// constant), or the clock plus one fixed offset in both (`now`, `1 hour ago`),
// or exactly the stand-in for one input. The instants differ in their month's
// length, day, hour, minute and second, so a phrase that does not move one for
// one with the clock (`today`, `1 month ago`) never passes for one that does,
// and its shape is lowered on every call, as is a shape an extension compiled
// any part of (a `.near` reads its neighbourhood while it lowers). A first
// call in another year than the first instant is the second instant for a
// statement that binds no clock: every time phrase moves within a year, so
// when each value of the first probe is the stand-in for an input or the
// first call's own, nothing moved with the clock, and the second probe is
// lowered only for a statement where something did. The proof ends by binding
// the first call's values into the kept statement and asking for the first
// call's statement back.
//
// Every answer for a shape carries the statement its first call lowered to as
// its `origin`, a kept one only in outline (./statement.ts `outline`): the
// observers that read it read structure (tables, verbs), never the values
// (./ast.ts `Raw`), and the structure is the shape's.
//
// The catalog, the census and the file's schema are asked again on each call,
// every question in the order the lowering asked it: a statement is kept only
// while each answer stands. The schema is asked a table or an index at a time
// (./absent.ts `Schema`), so a statement serves every store that answers alike
// for the tables it reads, however many others each has raised; and a shape
// keeps a statement for each way its stores answer (`VARIANTS`).

import { outline } from './statement.ts'
import { vacant } from './vacant.ts'
import {
  type And,
  asHeld,
  idFragments,
  map,
  type Pred,
  type Value,
} from '@yaks/query/core'
import type { Presence, Vocab } from '@yaks/vocab'
import { counted } from '@yaks/fp/census'
import { type Expr, type Param, type Raw, raw, type Stmt } from './ast.ts'
import {
  type BindOpts,
  type Census,
  type Counts,
  crowded,
  filed,
  type Heard,
  type Prepared,
  prepared,
  rarest,
  screening,
  sorts,
  sourceScreen as unkept,
  visibleDerived as unkeptDerived,
  walks,
} from './bind.ts'
import type { ArchetypeSet } from './archetype.ts'
import { original, type Schema, schemaOf } from './absent.ts'
import { type Derived, idOf } from './derived.ts'
import { type Extension, ranking, type Site } from './extend.ts'
import { render as renderIn } from './render.ts'
import { empty } from './empty.ts'
import type { Compiled } from './query.ts'

// The values one call binds into a kept statement.
type Call = {
  now: number
  roots: string[]
  operands: string[]
  refs: (number | null | undefined)[]
  /** the store's tags, in its registry's order */
  tags: string[]
  /** the rows an open write moved off their stored shapes */
  moved: readonly number[]
}
// A parameter a call supplies.
type Bind = (call: Call) => Param
// One question the lowering asked the catalog or the census, and its answer.
type Asked =
  | { held: boolean | undefined }
  | { presence: Presence; ids: readonly number[] | undefined }
  // Which of the open write's rows match, by their places in it.
  | { moving: Presence; places: readonly number[] }
  | { walks: string; page?: number; answer: boolean }
  | { sorts: string; page: number; answer: boolean }
  | { crowded: string; n: number; answer: boolean | undefined }
  | { numbered: string; answer: boolean | undefined }
  | { rarest: string[]; answer: string | undefined }
  | { counts: string | undefined }
  | { absent: string; answer: boolean }
  | { unindexed: string; answer: boolean }
type Kept = {
  sql: string
  params: (Param | Bind)[]
  table?: string
  origin?: Stmt
  asked: Asked[]
}
// A shape seen once: its statement and what that call bound. The statement
// keeps no origin: most shapes are seen once, and an origin holds the whole
// tree it was rendered from, with the text of each of its nodes
// (./render.ts `seen`). A kept statement takes its probe's (`proven`).
type Seen = { first: Raw; call: Call; asked: Asked[] }
// A shape that is lowered on every call.
type Lowered = null
// A shape's statements, one for each way the stores asking it answered,
// the last used first; or none, for a shape lowered on every call.
type Shape = (Kept | Seen)[] | Lowered
type Shelf = Map<string, Shape>
// A statement begun from its AST and options, hearing the catalog, the census
// and the extensions as `heard` relays them: a query, or a scope's screen.
type Begin = (ast: And, opts: BindOpts, heard: Heard) => Prepared

// A shelf for each of the SHELVES vocabularies compiled for last, of SHELF
// statements each. A process serves a few vocabularies, but a test runtime
// meets hundreds, one or more a file, each kept alive by its module, and kept
// a full shelf for every one of them, with the text of every statement's
// nodes (./render.ts `seen`), until it exited.
// A shelf holds more than one round of what its stores ask: an Operator's step
// asks about 200 shapes, and at 128 each was dropped before it was asked again
// and compiled anew every step. All the shelves together hold HELD, so
// an isolate of many vocabularies keeps no more for it.
let SHELF = 512
let SHELVES = 16
let HELD = 2048
let VARIANTS = 8
// The most rows an open write moves for its reads to be kept. Each count is a
// shape of its own, so a large batch, whose count seldom comes again, is
// lowered on every call rather than push the common shapes off the shelf.
let MOVED = 16
let shelves = new Map<Vocab, Shelf>()
counted('statements', shelves, shelves, (all) => {
  let shapes = 0, statements = 0, chars = 0
  for (let one of all.values()) {
    shapes += one.size
    for (let shape of one.values()) {
      for (let s of shape ?? []) {
        statements++
        chars += ('first' in s ? s.first : s).sql.length
      }
    }
  }
  return { shapes, statements, chars }
})
// Text written with the names `v` stores its words under (./render.ts).
let render = (n: Stmt | Expr, v: Vocab): Raw => renderIn(n, undefined, v)

let shelf = (v: Vocab): Shelf => {
  let found = shelves.get(v)
  if (found) {
    shelves.delete(v)
  } else {
    found = new Map()
    if (shelves.size >= SHELVES) shelves.delete(shelves.keys().next().value!)
  }
  shelves.set(v, found)
  return found
}
let put = (s: Shelf, key: string, entry: Shape) => {
  s.delete(key)
  if (s.size >= SHELF) s.delete(s.keys().next().value!)
  s.set(key, entry)
  let held = 0
  for (let one of shelves.values()) held += one.size
  // The vocabulary compiled for longest ago gives up its shelf.
  if (held > HELD) shelves.delete(shelves.keys().next().value!)
}

// A registry by identity: one the store holds is the same object every call.
let named = new WeakMap<object, number>(), names = 0
let identify = (o: object | undefined): number => {
  if (!o) return 0
  let n = named.get(o)
  if (n == null) named.set(o, n = ++names)
  return n
}

type Pending = NonNullable<ArchetypeSet['pending']>

// The places, among the rows an open write moved, of those matching.
let placed = (pending: Pending, presence: Presence): number[] => {
  let at = firsts(pending.ids)
  return pending.matching(presence).map((id) => at.get(id)!)
}

// The catalog as the lowering asks it, each question written down. The rows
// an open write moved are said as `moved` names them.
let recorded = (
  set: ArchetypeSet | undefined,
  log: Asked[],
  moved: readonly number[],
): ArchetypeSet | undefined => {
  if (!set) return
  let pending = set.pending
  return Object.defineProperties(
    (presence: Presence) => {
      let ids = set(presence)
      log.push({ presence, ids })
      return ids
    },
    {
      held: {
        get: () => {
          let held = set.held
          log.push({ held })
          return held
        },
      },
      pending: {
        value: pending && {
          ids: moved,
          matching: (presence: Presence) => {
            let places = placed(pending, presence)
            log.push({ moving: presence, places })
            return places.map((k) => moved[k])
          },
        },
      },
    },
  ) as ArchetypeSet
}

// The census's choices of road as the lowering asks them, written down: the
// choices, not the counts, which move with every entity born.
let choosing = (
  census: Census | undefined,
  log: Asked[],
): Pick<
  Heard,
  'walks' | 'sorts' | 'crowded' | 'numbered' | 'rarest' | 'counts'
> =>
  census
    ? {
      walks: (comp, page) => {
        let answer = walks(census, comp, page)
        log.push({ walks: comp, page, answer })
        return answer
      },
      sorts: (comp, page) => {
        let answer = sorts(census, comp, page)
        log.push({ sorts: comp, page, answer })
        return answer
      },
      crowded: (comp, n) => {
        let answer = crowded(census, comp, n)
        log.push({ crowded: comp, n, answer })
        return answer
      },
      numbered: (comp) => {
        let answer = census.numbered?.(comp)
        log.push({ numbered: comp, answer })
        return answer
      },
      rarest: (comps) => {
        let answer = rarest(census, comps)
        log.push({ rarest: comps, answer })
        return answer
      },
      counts: () => {
        let answer = census.counts?.()
        log.push({ counts: tablesOf(answer) })
        return answer
      },
    }
    : {}

// The options a lowering begins under: the file's schema asked a name at a
// time, each answer written down once, and the read overrides as written
// (./absent.ts `original`), so each table an expression names is asked too.
// The caller's options are read through, not copied: an extension's `begin`
// may change them, and a screen asked later reads them as it left them.
let questioned = (opts: BindOpts, log: Asked[]): BindOpts => {
  let file = schemaOf(opts)
  let ask = (q: 'absent' | 'unindexed') => {
    let answers = new Map<string, boolean>()
    return (name: string) => {
      let answer = answers.get(name)
      if (answer === undefined) {
        answers.set(name, answer = file[q](name))
        log.push(
          q == 'absent'
            ? { absent: name, answer }
            : { unindexed: name, answer },
        )
      }
      return answer
    }
  }
  let schema: Schema = { absent: ask('absent'), unindexed: ask('unindexed') }
  let own = (k: string | symbol) => k == 'schema' || k == 'derived'
  let read = (o: BindOpts, k: string | symbol) =>
    k == 'schema' ? schema : o.derived && original(o.derived)
  return new Proxy(opts, {
    get: (o, k) => own(k) ? read(o, k) : Reflect.get(o, k),
    has: (o, k) => k == 'schema' || Reflect.has(o, k),
    ownKeys: (o) => [...new Set([...Reflect.ownKeys(o), 'schema'])],
    getOwnPropertyDescriptor: (o, k) =>
      own(k)
        ? { value: read(o, k), enumerable: true, configurable: true }
        : Reflect.getOwnPropertyDescriptor(o, k),
  })
}

// Where each value first stands in a list, found once rather than searched
// for each value: a call can name thousands of ids.
let places = new WeakMap<readonly unknown[], Map<unknown, number>>()
let firsts = (xs: readonly unknown[]): Map<unknown, number> => {
  let found = places.get(xs)
  if (found) return found
  found = new Map()
  for (let [k, x] of xs.entries()) if (!found.has(x)) found.set(x, k)
  places.set(xs, found)
  return found
}

let alike = (a?: readonly number[], b?: readonly number[]) =>
  a === b || !!a && !!b && a.length == b.length && a.every((x, i) => x === b[i])

// Whether the catalog and the census still answer every question as they did.
let stands = (asked: Asked[], opts: BindOpts): boolean => {
  let file = schemaOf(opts)
  let census = filed(opts.census, file.absent)
  let pending = opts.archetypes?.pending
  return asked.every((a) =>
    'absent' in a
      ? file.absent(a.absent) === a.answer
      : 'unindexed' in a
      ? file.unindexed(a.unindexed) === a.answer
      : 'walks' in a
      ? walks(census, a.walks, a.page) === a.answer
      : 'sorts' in a
      ? sorts(census, a.sorts, a.page) === a.answer
      : 'crowded' in a
      ? crowded(census, a.crowded, a.n) === a.answer
      : 'numbered' in a
      ? census?.numbered?.(a.numbered) === a.answer
      : 'rarest' in a
      ? rarest(census, a.rarest) === a.answer
      : 'counts' in a
      ? tablesOf(census?.counts?.()) === a.counts
      : 'presence' in a
      ? !!opts.archetypes && alike(opts.archetypes(a.presence), a.ids)
      : 'moving' in a
      ? !!pending && alike(placed(pending, a.moving), a.places)
      : opts.archetypes?.held === a.held
  )
}

// The tables a census's counts name, as one comparable answer.
let tablesOf = (c: Counts | undefined) => c && `${c.population} ${c.membership}`

let agree = (a: Asked[], b: Asked[]) =>
  a.length == b.length && a.every((x, i) => {
    let y = b[i]
    return 'absent' in x
      ? 'absent' in y && x.absent == y.absent && x.answer === y.answer
      : 'unindexed' in x
      ? 'unindexed' in y && x.unindexed == y.unindexed &&
        x.answer === y.answer
      : 'walks' in x
      ? 'walks' in y && x.walks == y.walks && x.page === y.page &&
        x.answer === y.answer
      : 'sorts' in x
      ? 'sorts' in y && x.sorts == y.sorts && x.page == y.page &&
        x.answer === y.answer
      : 'crowded' in x
      ? 'crowded' in y && x.crowded == y.crowded && x.n == y.n &&
        x.answer === y.answer
      : 'numbered' in x
      ? 'numbered' in y && x.numbered == y.numbered && x.answer === y.answer
      : 'rarest' in x
      ? 'rarest' in y && x.rarest.join() == y.rarest.join() &&
        x.answer === y.answer
      : 'counts' in x
      ? 'counts' in y && x.counts === y.counts
      : 'presence' in x
      ? 'presence' in y && alike(x.ids, y.ids) &&
        JSON.stringify(x.presence) == JSON.stringify(y.presence)
      : 'moving' in x
      ? 'moving' in y && alike(x.places, y.places) &&
        JSON.stringify(x.moving) == JSON.stringify(y.moving)
      : 'held' in y && x.held === y.held
  })

// The call whose extensions are watched: whether one answered for a clause
// or an order while it prepared and lowered. A lowering inside a lowering (a
// store read an extension makes) watches its own.
let watching: { any: boolean } | undefined
let within = <T>(touched: { any: boolean }, run: () => T): T => {
  let outer = watching
  watching = touched
  try {
    return run()
  } finally {
    watching = outer
  }
}
let mark = <T>(out: T): T => {
  if (out != null && watching) watching.any = true
  return out
}

// Each extension as the binder sees it, kept per extension so a call builds
// nothing: its hooks read live, each answer noted. A probe's extensions never
// begin: only a caller's call begins a query.
let hooked = new WeakMap<object, Extension['compile']>()
let hooks = (compile: Extension['compile']) => {
  let found = hooked.get(compile)
  if (!found) {
    hooked.set(
      compile,
      found = new Proxy(compile, {
        get: (hooks, kind) => {
          let f = hooks[kind as keyof typeof hooks]
          return f && ((c: never, s: Site) => mark(f(c, s)))
        },
      }),
    )
  }
  return found
}
let viewed = [new WeakMap<Extension, Extension>(), new WeakMap()]
let view = (e: Extension, begins: boolean): Extension => {
  let views = viewed[begins ? 1 : 0], found = views.get(e)
  if (!found) {
    views.set(
      e,
      found = {
        name: e.name,
        get compile() {
          return hooks(e.compile)
        },
        get few() {
          return e.few
        },
        get order() {
          let order = e.order
          return order && ((value: string, s: Site) => mark(order(value, s)))
        },
        get lead() {
          let lead = e.lead
          return lead &&
            ((value: string, s: Site, n: number) => mark(lead(value, s, n)))
        },
        get begin() {
          return begins ? e.begin : undefined
        },
        // What a substring index finds sizes the plan, so a statement built
        // from it is not kept for the next read.
        get contains() {
          let contains = e.contains
          return contains &&
            ((
              comp: string,
              prop: string,
              needle: string,
              within?: readonly string[],
            ) => mark(contains(comp, prop, needle, within)))
        },
      },
    )
  }
  return found
}
let watched = (ext: Extension[] | undefined, begins: boolean) =>
  ext?.map((e) => view(e, begins))

// The ids a lowering treats as opaque: a uuid or a content hash.
let generated = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$|^[0-9a-f]{40,64}$/i

// A whole number as a numeric column reads it back.
let whole = (raw: string) =>
  /^\d+$/.test(raw) && Number.isSafeInteger(+raw) && String(+raw) == raw

// The whole number a predicate holds a numeric property above or below.
let bounds = (vocab: Vocab, p: Pred): string | undefined => {
  let v = p.value
  if (
    v?.kind == 'scalar' && whole(v.raw) && /^[<>]=?$/.test(p.op) &&
    p.path.length == 2 && vocab.prop(p.path[0], p.path[1])?.scalar == 'number'
  ) return v.raw
}

// The AST with every generated id a predicate compares against renamed, and
// every whole number one bounds a numeric property by.
let renamed = (
  ast: And,
  vocab: Vocab,
  name: (id: string) => string,
): And => {
  let value = (v: Value): Value =>
    v.kind == 'scalar'
      ? generated.test(v.raw) ? { ...v, raw: name(v.raw) } : v
      : v.kind == 'list'
      ? { ...v, items: v.items.map(value) }
      : v.kind == 'range'
      ? { ...v, lo: value(v.lo), hi: value(v.hi) }
      : v
  return map(ast, (c) => {
    if (c.kind != 'pred' || !c.value) return c
    let n = bounds(vocab, c)
    return n == null
      ? { ...c, value: value(c.value) }
      : { ...c, value: { kind: 'scalar', raw: name(n) } }
  })
}

// A read's scope with its ids renamed as its AST's are: a reader's scope
// names the reader (`.created.by=<person>`), and every reader's reads are one
// shape.
let scoped = (
  visibility: BindOpts['visibility'],
  vocab: Vocab,
  name: (id: string) => string,
): BindOpts['visibility'] => {
  let one = <T extends string | And | undefined>(q: T) =>
    q && typeof q != 'string' ? renamed(q, vocab, name) : q
  return visibility && {
    ...visibility,
    entity: one(visibility.entity),
    ...visibility.components && {
      components: Object.fromEntries(
        Object.entries(visibility.components).map(([c, q]) => [c, one(q)]),
      ),
    },
  }
}

// A stand-in for an id or a number, of its form, unlike any in use. `family`
// keeps the two probes apart.
let stand = (id: string, family: number, k: number): string => {
  if (whole(id)) return String(2 ** 52 + family * 2 ** 32 + k)
  let tail = family.toString(16) + k.toString(16).padStart(11, '0')
  return id.includes('-')
    ? `ffffffff-ffff-4fff-bfff-${tail}`
    : 'f'.repeat(id.length - 12) + tail
}
let marker = (family: number, k: number) =>
  Number.MIN_SAFE_INTEGER + 2 * k + family
// A stand-in for a tag, of its form, that no eid in a call ends with.
let standTag = (family: number, k: number): string =>
  'e'.repeat(21) + family.toString(16) + k.toString(16).padStart(10, '0')

// Two instants a moment phrase is tested at, apart in every unit a phrase can
// round to: the first in a leap February's overflow, the second mid-May.
let PROBES = [
  +new Date(2024, 2, 31, 13, 14, 15, 678),
  +new Date(2023, 4, 15, 7, 41, 52, 123),
]

// The call this is, and the shape it has; undefined for a call whose ids the
// lowering reads as more than opaque (a computed row's id). An id `generated`
// matches is never a human one (`T-12`, `12`), which is a prefix and digits.
// Everything a lowering begins from is in the key, so it is known before the
// query begins, and a kept shape begins nothing: the spine a query reads
// follows from its clauses, the backings and the tags (./bind.ts `spineOf`).
let called = (
  kind: string,
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
) => {
  let o = opts
  let place = new Map<string, number>(), operands: string[] = []
  let name = (id: string) => {
    let k = place.get(id)
    if (k == null) {
      place.set(id, k = operands.length)
      operands.push(id)
    }
    return `\u0000${k}`
  }
  // A batch's join holds whole statements, each planned as it is lowered.
  if (ast.clauses.some((c) => c.kind == 'join')) return
  let shape = renamed(ast, vocab, name)
  let visibility = scoped(o.visibility, vocab, name)
  let tags = Object.keys(opts.backed ?? {}).flatMap((c) =>
    opts.tags?.[c] ? [opts.tags[c]] : []
  )
  let virtual = (eid: string) => tags.some((tag) => idOf(tag, eid) != null)
  let roots = o.eids ? [...o.eids] : undefined
  if (roots?.some(virtual)) return
  // Each operand's form: a number or an id's length and spelling, and whether
  // it resolved to a row, to nothing, or was not asked.
  let refs: (number | null | undefined)[] = [], forms: string[] = []
  for (let id of operands) {
    let number = whole(id)
    if (!number && virtual(id)) return
    let ref = o.references && Object.hasOwn(o.references, id)
      ? o.references[id]
      : undefined
    if (ref != null && !Number.isSafeInteger(ref)) return
    refs.push(ref)
    forms.push(
      `${number ? 'n' : id.length}${id.includes('-') ? '-' : ''}${
        ref === undefined ? 0 : ref === null ? 1 : 2
      }`,
    )
  }
  // What an id the shape spells out resolves to is part of the shape too.
  let spelled: [string, number | null][] = []
  for (let id in o.references) {
    if (!place.has(id)) spelled.push([id, o.references[id]])
  }
  spelled.sort(([a], [b]) => a < b ? -1 : 1)
  let ext = opts.extend ?? []
  let pending = opts.archetypes?.pending
  let key = JSON.stringify([
    kind,
    shape,
    forms.join(' '),
    roots?.map((r) => firsts(roots!).get(r)) ?? null,
    spelled,
    o.storageOrder ?? null,
    opts.stable ?? null,
    opts.length ?? null,
    o.unordered ?? null,
    opts.graves ?? null,
    o.exactIds ?? null,
    visibility ?? null,
    opts.population ?? null,
    identify(opts.derived && original(opts.derived)),
    identify(opts.backed),
    Object.keys(opts.tags ?? {}).sort(),
    ext.map((e) => [
      e.name,
      Object.keys(e.compile).filter((k) =>
        e.compile[k as keyof typeof e.compile]
      ),
      !!e.order,
    ]),
    !!opts.archetypes,
    pending ? pending.ids.length : null,
    !!opts.census,
  ])
  return {
    key,
    call: {
      roots: roots ?? [],
      operands,
      refs,
      tags,
      moved: pending?.ids ?? [],
    },
  }
}

let bound = (k: Kept, call: Call): Raw =>
  raw(
    k.sql,
    k.params.map((p) => typeof p == 'function' ? p(call) : p),
    k.table,
    k.origin,
  )

let iso = (x: Param): number | undefined => {
  if (typeof x != 'string') return
  let ms = Date.parse(x)
  return Number.isFinite(ms) && new Date(ms).toISOString() == x ? ms : undefined
}

type Probe = { out: Raw; call: Call }

// The binds a kept statement holds. Each is made out here, where it closes over
// its place alone: one made in `slot` would keep that call's probes, and with
// them both statements' whole trees, as long as the statement is kept.
let later = (by: number): Bind => (c) => c.now + by
let laterText = (by: number): Bind => (c) => new Date(c.now + by).toISOString()
let operand = (k: number): Bind => (c) => c.operands[k]
let numeral = (k: number): Bind => (c) => Number(c.operands[k])
let root = (k: number): Bind => (c) => c.roots[k]
let ref = (k: number): Bind => (c) => c.refs[k] ?? null
let mover = (k: number): Bind => (c) => c.moved[k]
let tagAt = (k: number): Bind => (c) => c.tags[k]
let listed = (binds: Bind[]): Bind => (c) =>
  JSON.stringify(binds.map((b) => b(c)))

// What a parameter is, from its value in each probe: a constant, the clock
// plus an offset, an input, or a JSON array of inputs; undefined when it is
// none of these. From one probe alone it is an input, or a constant the first
// call bound too (`was`).
let slot = (
  values: Param[],
  probes: Probe[],
  was?: Param,
): Param | Bind | undefined => {
  let alone = probes.length == 1
  if (!alone && values.every((v) => v === values[0])) return values[0]
  if (!alone && values.every((v) => typeof v == 'number')) {
    let offsets = values.map((v, i) => (v as number) - probes[i].call.now)
    if (offsets.every((o) => o === offsets[0])) {
      return later(offsets[0])
    }
  }
  let times = alone ? [] : values.map(iso)
  if (!alone && times.every((t) => t != null)) {
    let offsets = times.map((t, i) => t! - probes[i].call.now)
    if (offsets.every((o) => o === offsets[0])) {
      return laterText(offsets[0])
    }
  }
  let input = (i: number) => (v: unknown): Bind | undefined => {
    let { call } = probes[i]
    let k = firsts(call.operands).get(v) ?? -1
    if (k >= 0 && typeof v == 'string') return operand(k)
    k = typeof v == 'number' ? firsts(call.operands).get(String(v)) ?? -1 : -1
    if (k >= 0) return numeral(k)
    k = firsts(call.roots).get(v) ?? -1
    if (k >= 0 && typeof v == 'string') return root(k)
    k = firsts(call.refs).get(v) ?? -1
    if (k >= 0 && typeof v == 'number') return ref(k)
    k = firsts(call.moved).get(v) ?? -1
    if (k >= 0) return mover(k)
    k = firsts(call.tags).get(v) ?? -1
    if (k >= 0 && typeof v == 'string') return tagAt(k)
  }
  let reads = (v: Param, i: number): string | undefined => {
    let one = input(i)(v)
    if (one) return String(one(probes[0].call))
    if (typeof v != 'string' || !v.startsWith('[')) return
    let items: unknown
    try {
      items = JSON.parse(v)
    } catch {
      return
    }
    if (!Array.isArray(items)) return
    let binds = items.map(input(i))
    if (binds.some((b) => !b) || JSON.stringify(items) != v) return
    return JSON.stringify(binds.map((b) => b!(probes[0].call)))
  }
  // Read in the first probe's terms, each probe's value must say the same.
  let said = values.map(reads)
  if (said.some((s) => s == null || s != said[0])) {
    return alone && values[0] === was ? was : undefined
  }
  let one = input(0)(values[0])
  if (one) return one
  let binds = (JSON.parse(values[0] as string) as unknown[]).map(input(0))
  return listed(binds.map((b) => b!))
}

let same = (a: Raw, b: Raw) =>
  a.sql == b.sql && a.params.length == b.params.length &&
  a.params.every((p, i) =>
    p === b.params[i] ||
    p instanceof Uint8Array && b.params[i] instanceof Uint8Array &&
      String(p) == String(b.params[i])
  )

// The shape's statement with its values located, proved as the comment at the
// top says; null when it cannot be. `ast` and `opts` are the call asking now,
// whose ids may differ from the seen call's: the stand-ins replace its own ids
// at their places, which the shape makes the seen call's places too.
let proven = (
  begin: Begin,
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  seen: Seen,
  asking: Call,
): Kept | null => {
  let { call, first } = seen
  let n = first.params.length
  let located = (probes: Probe[]) => {
    if (probes.some((p) => p.out.params.length != n)) return
    let params: (Param | Bind)[] = []
    for (let i = 0; i < n; i++) {
      let s = slot(probes.map((p) => p.out.params[i]), probes, first.params[i])
      if (s === undefined) return
      params.push(s)
    }
    return params
  }
  let apart = new Date(call.now).getFullYear() !=
    new Date(PROBES[0]).getFullYear()
  let probes: Probe[] = [], params: (Param | Bind)[] | undefined
  for (let [family, now] of PROBES.entries()) {
    let asked: Asked[] = [], touched = { any: false }
    let operands = call.operands.map((id, k) => stand(id, family, k))
    let roots = call.roots.map((r) =>
      stand('-', family, firsts(call.roots).get(r)! + call.operands.length)
    )
    let refs = call.refs.map((r, k) =>
      r === undefined || r === null ? r : marker(family, k)
    )
    let tags = call.tags.map((_, k) => standTag(family, k))
    let moved = call.moved.map((_, k) => marker(family, refs.length + k))
    let named = Object.keys(opts.backed ?? {}).filter((c) => opts.tags?.[c])
    let references = opts.references && { ...opts.references }
    if (references) {
      for (let id of asking.operands) delete references[id]
      call.operands.forEach((_, k) => {
        if (refs[k] !== undefined) references![operands[k]] = refs[k]!
      })
    }
    let standing = (id: string) => operands[firsts(asking.operands).get(id)!]
    let out = within(touched, () =>
      render(
        begin(
          renamed(ast, vocab, standing),
          questioned({
            ...opts,
            visibility: scoped(opts.visibility, vocab, standing),
            now,
            eids: opts.eids && roots,
            references,
            tags: Object.fromEntries(named.map((c, k) => [c, tags[k]])),
          }, asked),
          {
            archetypes: recorded(opts.archetypes, asked, moved),
            extend: watched(opts.extend, false),
            ...choosing(filed(opts.census, schemaOf(opts).absent), asked),
          },
        ).lower(),
        vocab,
      ))
    if (touched.any || !agree(asked, seen.asked) || out.sql != seen.first.sql) {
      return null
    }
    probes.push({ out, call: { now, roots, operands, refs, tags, moved } })
    params = probes.length > 1 || apart ? located(probes) : undefined
    if (params) break
  }
  if (!params) return null
  let kept: Kept = {
    sql: first.sql,
    params,
    table: first.table,
    origin: probes[0].out.origin && outline(probes[0].out.origin),
    asked: seen.asked,
  }
  // The first call again, from the kept statement.
  return same(bound(kept, call), first) ? kept : null
}

/**
 * Compile an AST against a vocabulary into SQL plus parameters, as
 * `render(bind(ast, vocab, opts))` would. `opts.derived` supplies
 * computed-property expressions, `opts.extend` registers other packages'
 * clause compilers, and `opts.now` fixes the moment a relative time phrase
 * resolves against. A window that states no order takes the one an extension
 * ranks it by (./extend.ts `ranking`), unless the caller takes rows in any
 * order (`unordered`, `storageOrder`). Throws `Unsupported` for a clause
 * outside the common path that no extension claims. A shape asked again binds
 * its new values into the statement it lowered to before.
 *
 * ```ts
 * import { compile } from '@yaks/sql'
 * import { and, eq, time, le } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 *
 * let vocab = loadVocab({
 *   $defs: {
 *     run: {
 *       component: true,
 *       properties: { next: { type: 'string', format: 'date-time' } },
 *     },
 *   },
 * })
 * let due = and(le('run.next', time('now')))
 * let [a, b, c] = [1e12, 2e12, 3e12].map((now) => compile(due, vocab, { now }))
 * equal(c.sql, a.sql)
 * equal(c.params.at(-1), new Date(3e12).toISOString())
 * equal(b.params.at(-1), new Date(2e12).toISOString())
 * ```
 */
export let compile = (
  ast: And,
  vocab: Vocab,
  opts: BindOpts = {},
): Compiled => {
  // Before the statement is kept by shape: an id fragment's ranges are
  // another shape than a substring test's (@yaks/query `idFragments`), and a
  // word named by its identity is the same shape as named by its label.
  ast = asHeld(idFragments(ast), vocab)
  let none = empty(ast, vocab, opts)
  if (none) return { ...render(none, vocab), answer: [] }
  if (!opts.unordered && !opts.storageOrder) {
    ast = ranking(opts.extend ?? [], ast)
  }
  let out = kept(
    'query',
    ast,
    vocab,
    opts,
    (ast, opts, heard) =>
      prepared(ast, vocab, opts, undefined, undefined, undefined, heard),
  )
  // A filter the catalog folded to false answers nothing: the engine is not
  // asked to prove it (./vacant.ts).
  return out.origin?.t == 'select' && vacant(out.origin)
    ? { ...out, answer: [] }
    : out
}

/** The statement selecting the ids a store's visibility admits (./bind.ts
 * `sourceScreen`), kept by shape as a query is: a scoped read asks for its
 * screen on every check, with only its clock and its ids changed. */
export let sourceScreen = (
  vocab: Vocab,
  opts: BindOpts,
  components: string[] = [],
): Raw | null =>
  unkept(
    vocab,
    opts,
    components,
    (ast, o, d, ghost) =>
      kept(
        ghost ? 'ghost' : 'screen',
        ast,
        vocab,
        o,
        (ast, o, heard) => screening(ast, vocab, o, d, heard),
      ),
  )

/** Derived properties as a scope lets them be read (./bind.ts
 * `visibleDerived`), over kept screens: every scoped get asks for them, and
 * compiling a reader's screens anew took a quarter of a join (T-10440). */
export let visibleDerived = (vocab: Vocab, opts: BindOpts): Derived =>
  unkeptDerived(vocab, opts, sourceScreen)

// The statement `begin` lowers for this call, from the shelf while its shape's
// proof and every answer it heard stand. `kind` names how it begins, so two
// lowerings of one AST keep apart. A kept statement is bound without beginning
// the query: no extension compiled any of it, so none is told it begins.
let kept = (
  kind: string,
  ast: And,
  vocab: Vocab,
  opts: BindOpts,
  begin: Begin,
): Raw => {
  let moved = opts.archetypes?.pending?.ids ?? []
  if (moved.length > MOVED) {
    return render(
      begin(ast, opts, {
        archetypes: opts.archetypes,
        extend: opts.extend,
      }).lower(),
      vocab,
    )
  }
  let shaped = called(kind, ast, vocab, opts)
  let s = shelf(vocab), held = shaped && s.get(shaped.key)
  let at = held ? held.findIndex((v) => stands(v.asked, opts)) : -1
  let found = held && held[at]
  // The statements the shape keeps, `v` in place of `found` and first.
  let front = (v: Kept | Seen) => [v, ...(held || []).filter((_, i) => i != at)]
  if (found && 'sql' in found) {
    put(s, shaped!.key, at ? front(found) : held!)
    return bound(found, { ...shaped!.call, now: opts.now ?? Date.now() })
  }
  let asked: Asked[] = [], touched = { any: false }
  let p = within(
    touched,
    () =>
      begin(ast, questioned(opts, asked), {
        archetypes: recorded(opts.archetypes, asked, moved),
        extend: watched(opts.extend, true),
        ...choosing(filed(opts.census, schemaOf(opts).absent), asked),
      }),
  )
  let lowered = () => within(touched, () => render(p.lower(), vocab))
  if (!shaped || held === null) return lowered()
  // The clock the lowering read.
  let { key } = shaped, call = { ...shaped.call, now: p.opts.now! }
  // Seen once, under a file that still answers as it did: prove it.
  if (found) {
    let proof = proven(begin, ast, vocab, opts, found, call)
    put(s, key, proof && front(proof))
    return proof ? bound(proof, call) : lowered()
  }
  let out = lowered()
  put(
    s,
    key,
    touched.any ? null : [
      { first: raw(out.sql, out.params, out.table), call, asked },
      ...held ?? [],
    ].slice(0, VARIANTS),
  )
  return out
}
