/**
 * What a list is narrowed by, as a person edits it: a query in the one
 * grammar (@yaks/query), its conditions drawn as pills and its words left in
 * the field. Conditions are suggested from the list's own rows: the
 * components they carry, and the values those hold. Pure; ./Refine.ts draws
 * it and ./refine-page.ts binds it to a page.
 *
 * ```ts
 * import { asked, asking, conditionsOf, labelOf, searching } from '@yaks/ux/refine'
 * import { equal } from '@yaks/testing'
 *
 * equal(asked('.app.access=public notes'), {
 *   conditions: ['.app.access=public'],
 *   words: 'notes',
 * })
 * equal(asking(['.app.access=public', '!trashed'], 'notes'),
 *   '.app.access=public !trashed notes')
 * equal(labelOf('.app.access=public'), 'Access: public')
 * equal(labelOf('!published'), 'Not published')
 * equal(labelOf('.created.at>7-days-ago'), 'Created in the last 7 days')
 * equal(searching('field no'), 'field no')
 * equal(searching('.app.acc'), undefined) // half a condition searches nothing
 *
 * let rows = ['public', 'public', 'private'].map((access, i) => ({
 *   entity: { eid: String(i) },
 *   app: { access },
 * }))
 * equal(conditionsOf(rows), [
 *   { q: '.app.access=public', label: 'Access: public', n: 2 },
 *   { q: '.app.access=private', label: 'Access: private', n: 1 },
 * ])
 * ```
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import {
  type Clause,
  complete,
  listed,
  parse,
  stringify,
  type Value,
} from '@yaks/query'
import { loadVocab, type Vocab } from '@yaks/vocab'

/** A query's conditions, one clause each, and the words it searches for. */
export type Asked = { conditions: string[]; words: string }
/** A condition a list's rows suggest, and how many of them meet it. */
export type Condition = { q: string; label: string; n: number }
/** A named order a list offers: the key its address keeps, what it is called
 * and the query order it is (`-created.at`). */
export type Order = { key: string; label: string; by: string }
/** What a list calls a property (`app.access`) or component, where the
 * vocabulary's own name would not read well. A component called '' is never
 * suggested for being there, only for what it holds. */
export type Names = Record<string, string>

let worded = (c: Clause) => c.kind == 'text'
let holds = (c: Clause): boolean =>
  c.kind == 'pred' || c.kind == 'walk' ||
  (c.kind == 'or' || c.kind == 'and') &&
    c.clauses.every((x) => worded(x) || holds(x))
let written = (c: Clause) =>
  c.kind == 'or' ? `(${stringify(c)})` : stringify(c) as string
let read = (q: string): Clause[] | undefined => {
  try {
    return parse(q).clauses
  } catch { /* still being typed, or not the grammar */ }
}
// A word as typed where the grammar reads it back as that word, else quoted.
let word = (value: string): string => {
  let all = read(value)
  return all?.length == 1 && all[0].kind == 'text' && all[0].value == value
    ? value
    : `"${value.replaceAll('"', '')}"`
}
let wordsIn = (all: Clause[]) =>
  all.flatMap((c) => c.kind == 'text' ? [word(c.value)] : []).join(' ')

/** A query taken apart. Text the grammar cannot read is all words. */
export let asked = (q: string): Asked => {
  let all = read(q)
  return all
    ? {
      conditions: all.filter(holds).map(written),
      words: wordsIn(all),
    }
    : { conditions: [], words: q }
}

/** The query these conditions and words make. */
export let asking = (conditions: string[], words: string): string =>
  [...new Set(conditions), words.trim()].filter(Boolean).join(' ')

/** What text still in the field searches for, or undefined while it is half
 * a condition. Punctuation the grammar would read otherwise is quoted. */
export let searching = (text: string): string | undefined => {
  let s = text.trim()
  if (!s) return ''
  if (/^[.!(]/.test(s)) return undefined
  let all = read(s)
  if (all?.every(worded)) return s
  if (all?.every((c) => worded(c) || holds(c))) return asked(s).words
  return s.split(/\s+/).map(word).join(' ')
}

let human = (s: string) => {
  let said = s.replace(/^_+/, '').replaceAll('_', ' ')
  return said.charAt(0).toUpperCase() + said.slice(1)
}
// Properties named for what they are, not for what they say of their owner.
let PLAIN = new Set(['at', 'by', 'name', 'value'])
let called = (path: string[], names: Names) => {
  let [comp, prop] = path.slice(-2)
  return names[path.join('.')] ??
    human(prop && !PLAIN.has(prop) ? prop : names[comp] ?? comp)
}
let plain = (v: Value | null): string =>
  !v
    ? ''
    : v.kind == 'list'
    ? v.items.map(plain).join(' or ')
    : v.kind == 'range'
    ? `${plain(v.lo)} to ${plain(v.hi)}`
    : v.raw
let SAID: Record<string, string> = {
  '!=': ' is not ',
  '~=': ' contains ',
  '<': ' under ',
  '<=': ' at most ',
  '>': ' over ',
  '>=': ' at least ',
}

/** A condition in plain words, or as written where it has none. */
export let labelOf = (q: string, names: Names = {}): string => {
  let all = read(q)
  let c = all?.length == 1 ? all[0] : undefined
  if (c?.kind != 'pred' || c.where || c.not) return q
  let name = called(c.path, names)
  let value = plain(c.value)
  if (c.op == '!') {
    return c.path.length == 1 ? name : `Has ${name.toLowerCase()}`
  }
  if (c.op == '?') return q
  if (c.op == '=' && !value) return `Not ${name.toLowerCase()}`
  let ago = /^(\d+)[- ](\w+)[- ]ago$/.exec(value)
  if (ago && c.op[0] == '>') return `${name} in the last ${ago[1]} ${ago[2]}`
  if (ago && c.op[0] == '<') return `${name} over ${ago[1]} ${ago[2]} ago`
  let dated = /^\d{4}-\d\d/.test(value)
  if (dated && c.op[0] == '>') return `${name} since ${value}`
  if (dated && c.op[0] == '<') return `${name} before ${value}`
  if (c.op == '=') {
    return /^(today|yesterday)$/.test(value)
      ? `${name} ${value}`
      : `${name}: ${value}`
  }
  return name + SAID[c.op] + value
}

let STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/
let ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
let DAY = 86_400_000
// More values than this and a property tells rows apart rather than groups
// them: its values are typed, not chosen.
let MOST = 40

type Held = Map<string, unknown[]>
let comps = (row: Bundle) =>
  Object.entries(row).filter(([name, c]) =>
    name != 'entity' && name[0] != '$' && c && typeof c == 'object'
  ) as [string, Record<string, unknown>][]

let times = (path: string, values: string[], now: number) => {
  let since = (days: number) =>
    values.filter((v) => Date.parse(v) > now - days * DAY).length
  return [
    { q: `.${path}=today`, n: values.filter((v) => today(v, now)).length },
    { q: `.${path}>7-days-ago`, n: since(7) },
    { q: `.${path}>30-days-ago`, n: since(30) },
  ]
}
let today = (v: string, now: number) =>
  new Date(v).toDateString() == new Date(now).toDateString()

let numbers = (path: string, values: number[], total: number) => {
  let sorted = values.toSorted((a, b) => a - b)
  return [...new Set([0, sorted[Math.floor(sorted.length / 2)]])]
    .filter((n) => n >= 0)
    .map((least) => ({
      q: `.${path}>${least}`,
      n: values.filter((v) => v > least).length,
    }))
    .filter((c) => c.n < total)
}

let choices = (path: string, values: string[], total: number) => {
  let by = new Map<string, number>()
  for (let v of values) by.set(v, (by.get(v) ?? 0) + 1)
  // One value on every row narrows nothing, and a value to a row is a name.
  if (by.size > MOST || by.size == values.length && values.length > 3) return []
  return [...by].map(([v, n]) => ({ q: `.${path}=${listed([v])}`, n })).filter((
    c,
  ) => c.n < total).sort((a, b) => b.n - a.n)
}

/** The conditions `rows` suggest: each component some of them carry and
 * others lack, each value several share, and how recent a time is. Only those
 * that would narrow the list, and leave something in it, are suggested. */
export let conditionsOf = (
  rows: Bundle[],
  names: Names = {},
  now: number = Date.now(),
): Condition[] => {
  let worn = new Map<string, number>()
  let held: Held = new Map()
  for (let row of rows) {
    for (let [comp, props] of comps(row)) {
      worn.set(comp, (worn.get(comp) ?? 0) + 1)
      for (let [prop, v] of Object.entries(props)) {
        if (v == null || v === '') continue
        let path = `${comp}.${prop}`
        let all = held.get(path)
        if (all) all.push(v)
        else held.set(path, [v])
      }
    }
  }
  let total = rows.length
  // Carrying a component says something where it is a mark (`published{at}`)
  // or the list names it; one that only groups values (`doc`) does not.
  let marks = (comp: string) =>
    names[comp] ??
      [...held.keys()].every((path) => {
        let [of, prop] = path.split('.')
        return of != comp || PLAIN.has(prop)
      })
  let found = [
    ...[...held].flatMap(([path, all]) => {
      let texts = all.filter((v): v is string => typeof v == 'string')
      if (texts.length == all.length) {
        return texts.every((v) => STAMP.test(v))
          ? times(path, texts, now)
          : texts.some((v) => ID.test(v) || v.length > 60)
          ? []
          : choices(path, texts, total)
      }
      let counts = all.filter((v): v is number => typeof v == 'number')
      return counts.length == all.length ? numbers(path, counts, total) : []
    }),
    ...[...worn].filter(([comp]) => marks(comp)).flatMap(([comp, n]) => [
      { q: `.${comp}`, n },
      { q: `!${comp}`, n: total - n },
    ]),
  ]
  return found.filter((c) => c.n > 0 && c.n < total)
    .map(({ q, n }) => ({ q, label: labelOf(q, names), n }))
}

/** The vocabulary of what `rows` carry, each property's type read from its
 * values: what completes and answers a query over rows a page holds. */
export let wordsOf = (rows: Bundle[]): Vocab => {
  let $defs: Record<string, {
    component: true
    type: 'object'
    properties: Record<string, { type: string; format?: string }>
  }> = {}
  for (let row of rows) {
    for (let [comp, props] of comps(row)) {
      let def = $defs[comp] ??= {
        component: true,
        type: 'object',
        properties: {},
      }
      for (let [prop, v] of Object.entries(props)) {
        if (v == null || typeof v == 'object') continue
        def.properties[prop] ??= typeof v == 'string' && STAMP.test(v)
          ? { type: 'string', format: 'date-time' }
          : { type: typeof v }
      }
    }
  }
  return loadVocab({ $defs } as Parameters<typeof loadVocab>[0])
}

/** One line under the field: a condition to add, or, with `more`, the text
 * to go on typing from. */
export type Offer = {
  value: string
  label: string
  note?: string
  more?: string
}

// How many lines the list under the field holds.
let OFFERS = 8

// One of each property or component before a second of any.
let spread = (all: Condition[]) => {
  let seen = new Map<string, number>()
  return all.map((c, i) => {
    let name = c.q.replace(/^[.!]/, '').split(/[=<>~]/)[0]
    let nth = seen.get(name) ?? 0
    seen.set(name, nth + 1)
    return { c, i, nth }
  }).sort((a, b) => a.nth - b.nth || a.i - b.i).map(({ c }) => c)
}

// The grammar's own completion, for someone typing it, and whether what is
// typed already reads whole.
let completed = (
  text: string,
  rows: Bundle[],
  names: Names,
): { whole: boolean; found: Offer[] } => {
  let values = (comp: string, prop: string, pre: string) =>
    [
      ...new Set(rows.flatMap((r) => {
        let v = (r[comp] as Record<string, unknown> | undefined)?.[prop]
        return v == null || typeof v == 'object' ? [] : [String(v)]
      })),
    ].filter((v) => v.toLowerCase().startsWith(pre.toLowerCase()))
      .map((v) => ({ text: listed([v]), kind: prop }))
  let words = wordsOf(rows)
  let done = complete(words, text, text.length, { values })
  if (done instanceof Promise) return { whole: true, found: [] }
  let { from, cands } = done
  let found = cands.filter((c) =>
    // A condition only: no window, order or projection.
    /^[.!]/.test(c.text) && words.comp(c.text.slice(1).split(/[.=<>~!]/)[0])
  ).map((c) => {
    let next = text.slice(0, from) + c.text
    return /[=<>]./.test(c.text) && !c.text.endsWith('..') &&
        asked(next).conditions.length
      ? { value: next, label: labelOf(next, names), note: c.text }
      : { value: next, label: c.text, note: c.kind, more: next }
  }).filter((o) => o.value != text)
  // A comparison's value is the person's own, never half of another.
  return { whole: done.whole || /(!=|~=|[<>]=?)[^=]+$/.test(text), found }
}

/** What the field offers under `text`, without the conditions already
 * `chosen`. */
export let offers = (
  text: string,
  conditions: Condition[],
  rows: Bundle[],
  chosen: string[] = [],
  names: Names = {},
): Offer[] => {
  let s = text.trim()
  let typed = read(s)?.every((c) => worded(c) || holds(c))
    ? asked(s).conditions
    : []
  let add: Offer[] = typed.length
    ? [{
      value: s,
      label: typed.map((q) => labelOf(q, names)).join(', '),
      note: 'Add',
    }]
    : []
  let out: Offer[] = []
  if (/^[.!(]/.test(s)) {
    let { whole, found } = completed(s, rows, names)
    out = whole ? [...add, ...found] : [...found, ...add]
  } else {
    out.push(...add)
    let words = s.toLowerCase().split(/\s+/).filter(Boolean)
    let open = conditions.filter((c) => !chosen.includes(c.q))
    let hits = words.length
      ? open.filter((c) => {
        let said = `${c.label} ${c.q}`.toLowerCase()
        return words.every((w) => said.includes(w))
      })
      : spread(open)
    out.push(...hits.map((c) => ({
      value: c.q,
      label: c.label,
      note: String(c.n),
    })))
  }
  return [...new Map(out.map((o) => [o.value, o])).values()].slice(0, OFFERS)
}
