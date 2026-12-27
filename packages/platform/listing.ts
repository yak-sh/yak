// What a listing carries, in one place, because a filter line has one answer:
// the same query asked by the person's agent (tools.ts graph_query), by their
// page (apps.ts `/api/query`) and by the socket that keeps answering it
// (graph.ts `/ws`) is the same question, and the doors answered it differently
// — the tools hid the platform's stamps, the page's door returned them
// (C-32574 item 5), and the live door sent raw batches, so a page's rows
// changed shape the moment they moved (C-32624 item 2). The rule lives here
// and every door reads it.
//
// The rule itself is T-32506's (C-32498 item 10): a listing answers the rows
// a person saved, without the bookkeeping the store keeps about saving them,
// and without a row that is nothing but bookkeeping. Naming a stamp in the
// filter (`.created`, `.created.by=…`) asks for it back — a door never hides
// what was asked for. Anything that is not a row listing (an aggregate, a
// count) passes through as it came.

import {
  type Asked,
  type Clause,
  clauses,
  conjoin,
  type Line,
  parse,
  whole,
} from '@yaks/query'
import type { Personal } from './access.ts'

// The platform's bookkeeping about a row — who wrote it and when, whether it
// has been served. `archived` is not here: an app's agent reads and writes it
// (it is how an error is marked fixed), so it is the person's business too.
export let STAMPS = ['created', 'updated', 'notified', 'opened', 'quarantined']

// The kernel's own rows about the app, which nobody saved: a break the
// platform wrote down (unseen.ts `noted`) and a failure it expected. They are
// read through `app_errors`, or through their transcript or address, so an
// ordinary listing leaves them out unless the filter names one — the opt-in
// `selected()` asks for the store's blob rows. Asking for the stamps is not
// asking for these: `.created` alone dragged every exception into a person's
// list of their own rows (C-32607 item 4).
export let KERNEL = ['exception', 'error', 'refusal']

// A person is the platform's row too — a store mints one for whoever writes to
// it, so `created.by` has a name to resolve (graph.ts `#vouching`) — but only in an
// app's store: the directory's own graph is made of people, and the agent tier
// reads that through the same listing. So a person is screened out of the
// question, which only a page's doors ask, and never out of an answer.
//
// And the models a store may ask (@yaks/serving/store-models `catalogued`) and the commands it
// answers (graph.ts `#planting`: the app's manifest, and the platform's own
// `builder_model`): planted in every app's store by the platform, and saved by
// nobody. So is who may reach the app (`access`, `grant`): the store keeps it
// for its own door to read, and app_set and grant are where it is said.
//
// So are the store's metadata: its lens steps (`_lens`) and the rows that
// describe its vocabulary (@yaks/vocab's bundles.ts), each wearing its own
// word and `doc`, and a `_before` its `edge`.
export let DESCRIBED = [
  '_namespace',
  '_comp',
  '_kind',
  '_effect',
  '_prop',
  '_extends',
  '_before',
  '_vocab',
]
export let PLATFORM = [
  ...KERNEL,
  'person',
  'provider',
  'model',
  'serves',
  'tool',
  'access',
  'grant',
  '_lens',
  ...DESCRIBED,
]

// How a store keeps its rows rather than any row it keeps: which component
// tables each entity spans (@yaks/archetype) and the effects pool's queue
// (@yaks/effects). Every store keeps them, the platform's own two included, and
// a line naming no component read them before anything a person saved.
export let STORAGE = [
  'archetype',
  'retired',
  'effect',
  'effect_hour',
  'lease',
  'provisional',
]

/** The words a listing in one store leaves out of its question (`asking`), of
 * those it `has`: its storage everywhere, and the platform's rows in an app's
 * store. The platform's own two stores are made of those rows, so only their
 * description pages (`_comp`, …) go there. */
export let screened = (
  has: (word: string) => boolean,
  own: boolean,
): string[] =>
  [...STORAGE, ...PLATFORM.filter((w) => !own || w.startsWith('_'))]
    .filter(has)

export type Row = Record<string, unknown>

/** The paths a line's `.fields` projection names, each a list of segments, or
 * none when it projects nothing. */
export let projects = (line: string): string[][] =>
  clauses(parse(line.replace(/^[?&]+/, '')))
    .find((c) => c.kind == 'fields')?.fields.map((f) => f.path) ?? []

/** Whether a filter line names a component, in any of the three ways a clause
 * can: present (`.created`), absent (`!created`) or wanted (`?created`), or on
 * a path its projection reads (`.fields=created.at`). */
export let names = (line: string, word: string): boolean =>
  ['.', '!', '?'].some((mark) => line.includes(mark + word)) ||
  projects(line).some((path) => path.includes(word))

// The same rule, asked instead of answered: the platform's own rows left out
// of the question. A listing can only screen an answer's rows, so a `.count`
// over one filter still counted what the list beside it did not show — a
// person row wears a `doc` title now, so it matches `.doc` (T-32627).
// Screening the ask is what makes an aggregate, a search and a list agree, and
// every door that serves a page asks this way. Naming one asks for it back,
// and an address asks for its row whatever kind of row it is.
// `words` names which of them to screen for, because a store refuses a filter
// naming a component it never planted — screening for a word this store has no
// table for would refuse the whole read rather than narrow it. A caller that
// knows the store's vocabulary passes the ones it declares; the default is
// every platform word.
// The screen narrows the whole ask, so `.a|.b` leaves the platform's rows out
// of both alternatives (@yaks/query `conjoin`).
// An explicitly requested person-owned aspect is app data on that person's
// row. The store supplies its composed Personal declarations so this screen
// retains the row; the graph's ownership policy still governs the aspect.
export let asking = <Q extends string>(
  line: Q & Asked<Q>,
  words: string[] = PLATFORM,
  personal: Personal = {},
): Line => {
  let ask = line.replace(/^[?&]+/, '')
  if (!ask || line.includes('id=')) return line as Line
  let aspect = Object.entries(personal).some(([name, owner]) =>
    owner == 'entity' && names(line, name)
  )
  // A row of storage holds nothing but its own storage component, so a line
  // that asks for some other component never reaches one: probing each costs
  // a lookup per candidate row for nothing.
  let clause = parse(ask)
  let spared = holds(clause) ? [...STORAGE] : []
  // The store's metadata is immutable, never an aspect on an app's saved row,
  // so a line holding a component none of it wears never reaches it. A
  // stamp-only question can still reach a lens step, and a `doc` or `edge`
  // one a description row, so those retain the screen.
  let platform = [...STORAGE, ...STAMPS, ...PLATFORM]
  if (holds(clause, platform)) spared.push('_lens')
  if (holds(clause, [...platform, 'doc', 'edge'])) spared.push(...DESCRIBED)
  let screen = words.filter((k) =>
    !spared.includes(k) && !names(line, k) &&
    !(k == 'person' && aspect) &&
    !(k == 'refusal' && names(line, 'entry'))
  ).map((k) => `!${k}`)
  return whole(
    line.slice(0, line.length - ask.length) + conjoin(ask, ...screen),
  )
}

// Whether every row a clause matches holds some component: a present test
// (`.a`, `.a=1`) does; an absent one (`!a`), an optional one (`?a`), a negated
// one and a bare word do not; and an `or` holds one only if each alternative
// does.
let holds = (c: Clause, ignore: string[] = []): boolean =>
  c.kind == 'pred'
    ? !ignore.includes(c.path[0]) && c.op != '?' && c.op != '!=' && !c.not &&
      !(c.op == '=' && c.value?.kind == 'scalar' && c.value.raw == '')
    : c.kind == 'and'
    ? c.clauses.some((c) => holds(c, ignore))
    : c.kind == 'or'
    ? c.clauses.every((c) => holds(c, ignore))
    : false

// The rule itself, over rows: what this filter line's answer carries. Which
// rows it holds is the question's (`asking`), screened in the store, since
// only the store knows whether a kernel word is bookkeeping there or the
// rows it is made of: the platform's own store keeps every tool refusal as
// `refusal{code}`, and an answer screened again here as if it were an app's
// lost each one a line did not name (T-153319). A projection's row is
// narrowed on purpose, so one carrying nothing but its name is still an
// answer: an entity whose named properties it lacks.
export let listRow = (asked: string): (row: Row) => Row | undefined => {
  let fields = projects(asked)
  let hidden = STAMPS.filter((s) =>
    !['.', '!', '?'].some((mark) => asked.includes(mark + s)) &&
    !fields.some((path) => path.includes(s))
  )
  return (row: Row): Row | undefined => {
    let kept = Object.fromEntries(
      Object.entries(row).filter(([k]) => !hidden.includes(k)),
    )
    // `entity` and `kind` name a row; one with nothing else left was a stamp.
    if (
      fields.length ||
      Object.keys(kept).some((k) => k != 'entity' && k != 'kind')
    ) {
      return kept
    }
  }
}

export let listed = (rows: Row[], asked: string): Row[] => {
  let keep = listRow(asked)
  return rows.flatMap((row) => {
    let kept = keep(row)
    return kept ? [kept] : []
  })
}

// Outputs speak human (db.ts `human()`) at an app's store too: a property that
// references a person answers `{eid, name}` when this store knows the person,
// and the bare eid when it does not. A view gets one query, and a byline it
// would need a second question for is no byline: the inline leaderboard drew
// "someone" on every row while `created.by` was a uuid (C-32730 item 5). Writes
// are unmoved — the value is the eid, and a read shape handed back is lowered
// to it (db.ts `admitted`).
//
// The query door answers rows painted this way. A socket answers the rows as
// the store keeps them, with `Names` beside them, because a page that keeps a
// copy of its store (@yaks/client) lands each row in the store's own words,
// where `created.by` is an eid; the served client paints the frame's rows with
// the same rule (public/client.js `named`), so its `subscribe()` still answers
// what `query()` does.
//
// Which properties reference is the caller's word (the vocabulary), and so is
// who among the eids is a person (the store's rows): only the caller holds a
// store to ask with (graph.ts).
export type Refs = ReadonlyMap<string, readonly string[]>

/** Who a list of rows points at, as the store says it beside them: the
 * referencing properties the rows hold an eid in (`created.by`), and what the
 * store calls each person among those eids. */
export type Names = { refs: string[]; names: Record<string, string> }

let props = (comp: unknown): comp is Row =>
  !!comp && typeof comp == 'object' && !Array.isArray(comp)

/** The referencing properties of each component, from the vocabulary's
 * `refProps` pairs. */
/// [...refsOf([['created', 'by'], ['created', 'via']])] -> [['created', ['by', 'via']]]
export let refsOf = (pairs: [string, string][]): Refs => {
  let refs = new Map<string, string[]>()
  for (let [comp, prop] of pairs) {
    let held = refs.get(comp)
    if (held) held.push(prop)
    else refs.set(comp, [prop])
  }
  return refs
}

// Each vocabulary's referencing properties, worked out once: a listing asks
// on every answer.
let refsHeld = new WeakMap<object, Refs>()

/** The referencing properties of each component a vocabulary declares. */
export let refsIn = (vocab: { refProps(): [string, string][] }): Refs => {
  let held = refsHeld.get(vocab)
  if (!held) refsHeld.set(vocab, held = refsOf(vocab.refProps()))
  return held
}

/** The eids the rows point at, and the properties that hold them. Only the
 * referencing properties are looked at: a listing of 10,000 rows asked every
 * property of every row (T-4735). */
export let mentions = (
  rows: Row[],
  refs: Refs,
): { eids: string[]; refs: string[] } => {
  let eids = new Set<string>()
  let held = new Set<string>()
  for (let row of rows) {
    for (let comp in row) {
      let names = refs.get(comp)
      if (!names) continue
      let c = row[comp]
      if (!props(c)) continue
      for (let prop of names) {
        let v = c[prop]
        if (typeof v != 'string') continue
        eids.add(v)
        held.add(`${comp}.${prop}`)
      }
    }
  }
  return { eids: [...eids], refs: [...held] }
}

/** The rows, each reference to someone the store named painted `{eid,
 * name}`. Nobody to name is the rows themselves. */
export let named = (rows: Row[], { refs, names }: Names): Row[] => {
  if (!Object.keys(names).length) return rows
  let at = new Set(refs)
  let name = (held: Row, comp: string) =>
    Object.fromEntries(
      Object.entries(held).map(([prop, v]) =>
        typeof v == 'string' && Object.hasOwn(names, v) &&
          at.has(`${comp}.${prop}`)
          ? [prop, { eid: v, name: names[v] }]
          : [prop, v]
      ),
    )
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row)
        .map(([comp, held]) => [comp, props(held) ? name(held, comp) : held]),
    )
  )
}

/** The rows as the store keeps them: each reference {@link named} painted
 * `{eid, name}` lowered to its eid, for a reader that compares eids. */
export let unnamed = <R extends Row>(rows: R[]): R[] =>
  rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([comp, held]) => [
        comp,
        props(held)
          ? Object.fromEntries(
            Object.entries(held).map((
              [prop, v],
            ) => [prop, painted(v) ? v.eid : v]),
          )
          : held,
      ]),
    ) as R
  )

// The shape `named` paints a reference in, and nothing else.
let painted = (v: unknown): v is { eid: string; name: string } =>
  props(v) && Object.keys(v).length == 2 && typeof v.eid == 'string' &&
  typeof v.name == 'string'

// The same rule over a door's JSON body — what the kernel hands a page back
// from the store's own answer.
export let listing = (body: string, asked: string): string => {
  let rows: unknown
  try {
    rows = JSON.parse(body)
  } catch {
    return body
  }
  if (!Array.isArray(rows)) return body
  return JSON.stringify(listed(rows as Row[], asked))
}

/** A reference property as a read hands it back: the bare eid, or `{eid,
 * name}` where the store named what it points at ({@link named}). */
export type Id = string | { eid: string }

/** The eid a reference holds, however it was read back. */
/// idOf('a') -> 'a'
/// idOf({ eid: 'a' }) -> 'a'
export let idOf = (v: Id): string => typeof v == 'string' ? v : v.eid
