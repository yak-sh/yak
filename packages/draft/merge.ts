/**
 * Two texts typed over the same one, made one, losing neither. Each side's
 * change is the one span of the text it rewrote (what differs between the
 * common prefix and the common suffix). Spans apart both apply. Spans that
 * overlap keep both versions of the overlap, mine first, unless one version
 * already holds the other: a write sent again, or typed on from what the other
 * side already has, is taken once. Two forms' values, each kept as a JSON
 * object, merge field by field, so the result is still one. Pure: a store
 * merges with it, and so does an interface catching up with a store.
 *
 * @module
 */

// The one span of `base` that `text` rewrote: where it starts and ends in
// `base`, and what `text` says there.
type Span = { from: number; to: number; says: string }

let span = (base: string, text: string): Span => {
  let n = Math.min(base.length, text.length)
  let a = 0
  while (a < n && base[a] == text[a]) a++
  let z = 0
  while (z < n - a && base.at(-1 - z) == text.at(-1 - z)) z++
  return { from: a, to: base.length - z, says: text.slice(a, text.length - z) }
}

// What `text` says over `base`'s span from `lo` to `hi`, which holds its own.
let over = (base: string, text: string, lo: number, hi: number) =>
  text.slice(lo, text.length - (base.length - hi))

type Values = Record<string, unknown>

// A form's values, as JSON.stringify writes them. JSON a person laid out by
// hand is text.
let values = (text: string): Values | undefined => {
  if (text[0] != '{') return
  try {
    let v = JSON.parse(text)
    if (JSON.stringify(v) == text) return v
  } catch { /* text */ }
}

let same = (a: unknown, b: unknown) => JSON.stringify(a) == JSON.stringify(b)
let isValues = (v: unknown): v is Values =>
  v != null && typeof v == 'object' && !Array.isArray(v)

let fields = (base: Values, mine: Values, theirs: Values): Values => {
  let [o, a, b] = [base, mine, theirs].map((v) => new Map(Object.entries(v)))
  return Object.fromEntries(
    [...new Set([...b.keys(), ...a.keys()])]
      .map((k) => [k, field(o.get(k), a.get(k), b.get(k))])
      .filter(([, v]) => v !== undefined),
  )
}

// The span of `base` that `items` rewrote, as `span` finds it in a text.
let run = (base: unknown[], items: unknown[]) => {
  let n = Math.min(base.length, items.length)
  let a = 0
  while (a < n && same(base[a], items[a])) a++
  let z = 0
  while (z < n - a && same(base.at(-1 - z), items.at(-1 - z))) z++
  return { from: a, to: base.length - z }
}

// Rows both may have changed. Spans apart both apply. In a span both rewrote,
// rows that still line up merge one by one; otherwise both sides' are kept.
let list = (base: unknown[], mine: unknown[], theirs: unknown[]) => {
  let m = run(base, mine), t = run(base, theirs)
  let part = (items: unknown[], lo: number, hi: number) =>
    items.slice(lo, items.length - (base.length - hi))
  let point = m.from == m.to && t.from == t.to && m.from == t.from
  let apart = !point && (m.to <= t.from || t.to <= m.from)
  if (apart) {
    let [[x, i], [y, j]] = m.to <= t.from
      ? [[mine, m], [theirs, t]] as const
      : [[theirs, t], [mine, m]] as const
    return [
      ...part(x, 0, i.to),
      ...base.slice(i.to, j.from),
      ...part(y, j.from, base.length),
    ]
  }
  let lo = Math.min(m.from, t.from), hi = Math.max(m.to, t.to)
  let was = base.slice(lo, hi), a = part(mine, lo, hi), b = part(theirs, lo, hi)
  let both = a.length == was.length && b.length == was.length
    ? was.map((o, i) => field(o, a[i], b[i]))
    : [...a, ...b.filter((r) => ![...a, ...was].some((k) => same(k, r)))]
  return [...base.slice(0, lo), ...both, ...base.slice(hi)]
}

// One field both may have changed. Text and lists keep both changes; of two
// other values (a number, a tick) only one can stand, and it is mine.
let field = (base: unknown, mine: unknown, theirs: unknown): unknown => {
  if (same(mine, base) || same(mine, theirs)) return theirs
  if (same(theirs, base) || theirs === undefined) return mine
  if (typeof mine == 'string' && typeof theirs == 'string') {
    return merge(typeof base == 'string' ? base : '', mine, theirs)
  }
  if (isValues(mine) && isValues(theirs)) {
    return fields(isValues(base) ? base : {}, mine, theirs)
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    return list(Array.isArray(base) ? base : [], mine, theirs)
  }
  return mine === undefined ? theirs : mine
}

/**
 * `mine` and `theirs`, each typed over `base`, as one text keeping both.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { merge } from '@yaks/draft'
 *
 * assertEquals(merge('ship it', 'ship it now', 'Ship it'), 'Ship it now')
 * assertEquals(merge('', 'a', 'b'), 'ab') // both typed at once: mine first
 * assertEquals(merge('abc', 'aXc', 'aYc'), 'aXYc') // one span: both kept
 * assertEquals(merge('', 'hello', 'hell'), 'hello') // typed on: taken once
 * assertEquals(merge('a b', 'b', 'a b c'), 'b c') // a deletion holds
 * assertEquals(merge('', '{"a":"x"}', '{"b":"y"}'), '{"b":"y","a":"x"}') // a form
 * ```
 */
export let merge = (base: string, mine: string, theirs: string): string => {
  if (mine == base || mine == theirs) return theirs
  if (theirs == base) return mine
  let a = values(mine), b = values(theirs)
  if (a && b) return JSON.stringify(fields(values(base) ?? {}, a, b))
  let m = span(base, mine)
  let t = span(base, theirs)
  // Two insertions at one point overlap: which goes first is a conflict.
  let point = m.from == m.to && t.from == t.to && m.from == t.from
  if (!point && m.to <= t.from) {
    return base.slice(0, m.from) + m.says + base.slice(m.to, t.from) + t.says +
      base.slice(t.to)
  }
  if (!point && t.to <= m.from) {
    return base.slice(0, t.from) + t.says + base.slice(t.to, m.from) + m.says +
      base.slice(m.to)
  }
  let lo = Math.min(m.from, t.from)
  let hi = Math.max(m.to, t.to)
  let x = over(base, mine, lo, hi)
  let y = over(base, theirs, lo, hi)
  let both = x.includes(y) ? x : y.includes(x) ? y : x + y
  return base.slice(0, lo) + both + base.slice(hi)
}
