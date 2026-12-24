// The writers of the values an entity still holds, rather than its last editor.
import type { Actor, Bundle } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import type { Vocab } from '@yaks/vocab'

export type Span = Actor & { from: number; to: number }
export type Fields = Record<string, Span[]>
type Writers = Map<string, Actor>
type Token = { key: string; from: number; to: number }
let identity = ({ by, via }: Actor) => JSON.stringify([by, via])
let writers = (actors: Actor[]): Writers =>
  new Map(actors.map(({ by, via }) => [identity({ by, via }), { by, via }]))

/** The authors of current values, optionally selecting spans by field, or
 * the surviving stamps for a row that predates live attribution. */
export let authors = (
  row?: Bundle,
  include?: (path: string[], span: Span) => boolean,
): Actor[] => {
  let fields = (row?.authorship as { fields?: Fields } | undefined)?.fields
  if (!fields) return [row?.created, row?.updated].filter(Boolean) as Actor[]
  let spans = include
    ? Object.entries(fields).flatMap(([key, spans]) => {
      let path = JSON.parse(key) as string[]
      return spans.filter((span) => include(path, span))
    })
    : Object.values(fields).flat()
  return [...writers(spans).values()]
}

let leaves = (value: unknown, path: string[], into: Map<string, unknown>) => {
  if (value != null && typeof value == 'object') {
    for (let [k, v] of Object.entries(value)) leaves(v, [...path, k], into)
  } else if (value != null) into.set(JSON.stringify(path), value)
}

let values = (row: Bundle | undefined, vocab: Vocab): Map<string, unknown> => {
  let out = new Map<string, unknown>()
  for (let [c, comp] of comps(row ?? { entity: { eid: '' } })) {
    if (c == 'authorship') continue
    for (let [p, v] of Object.entries(comp ?? {})) {
      if (!vocab.prop(c, p)?.stamped) leaves(v, [c, p], out)
    }
  }
  return out
}

// Word matching is deliberately conservative: two occurrences of the same
// word may be indistinguishable after an edit or move, so both keep its writers.
// Whitespace and punctuation alone do not keep someone's words in a row.
let words = /[\p{L}\p{N}\p{S}_]+/gu
let tokens = (value: unknown): Token[] =>
  typeof value == 'string'
    ? [...value.matchAll(words)].map((m) => ({
      key: JSON.stringify(m[0]),
      from: m.index,
      to: m.index + m[0].length,
    }))
    : [{ key: JSON.stringify(value), from: 0, to: 1 }]

// Find the first word a span overlaps; walking from there visits only the
// words that writer contributed, including a legacy stamp spanning a field.
let start = (words: Token[], at: number): number => {
  let lo = 0, hi = words.length
  while (lo < hi) {
    let mid = (lo + hi) >>> 1
    if (words[mid].to <= at) lo = mid + 1
    else hi = mid
  }
  return lo
}

let indexed = (
  before: Map<string, unknown>,
  held: Fields | undefined,
  legacy: Actor[],
): Map<string, Writers> => {
  let out = new Map<string, Writers>()
  for (let [key, value] of before) {
    let words = tokens(value)
    let spans = held ? held[key] ?? [] : legacy.map((a) => ({
      ...a,
      from: 0,
      to: typeof value == 'string' ? value.length : 1,
    }))
    for (let span of spans) {
      let actor = { by: span.by, via: span.via }
      let id = identity(actor)
      for (
        let i = start(words, span.from);
        i < words.length && words[i].from < span.to;
        i++
      ) {
        let word = words[i].key, by = out.get(word)
        if (!by) out.set(word, by = new Map())
        by.set(id, actor)
      }
    }
  }
  return out
}

let extent = (value: unknown, { by, via }: Actor): Span[] => {
  if (typeof value != 'string') return [{ by, via, from: 0, to: 1 }]
  let from: number | undefined, to = 0
  for (let m of value.matchAll(words)) {
    from ??= m.index
    to = m.index + m[0].length
  }
  return from === undefined ? [] : [{ by, via, from, to }]
}

let attributed = (
  value: unknown,
  index: Map<string, Writers>,
  by: Actor,
): Span[] => {
  if (!index.size) return extent(value, by)
  let out: Span[] = [], run: Span[] = [], previous = ''
  let actor = { by: by.by, via: by.via }, id = identity(actor)
  for (let t of tokens(value)) {
    let named = new Map(index.get(t.key))
    named.set(id, actor)
    let ids = [...named.keys()].sort()
    let key = JSON.stringify(ids)
    if (key == previous) {
      for (let s of run) s.to = t.to
    } else {
      run = ids.map((id) => ({ ...named.get(id), from: t.from, to: t.to }))
      out.push(...run)
      previous = key
    }
  }
  return out
}

/** Attribute the row's current words and primitive values, wherever they
 * moved inside it. Changed values name this writer as well as the writers
 * of their surviving words. Removing a word removes its contributions. */
export let retained = (
  old: Bundle | undefined,
  next: Bundle,
  by: Actor,
  vocab: Vocab,
  restore?: { patch: Bundle; source: Bundle },
): Fields => {
  let before = values(old, vocab), after = values(next, vocab)
  let held = (old?.authorship as { fields?: Fields } | undefined)?.fields
  let saved = (restore?.source.authorship as { fields?: Fields } | undefined)
    ?.fields
  let archived = saved && values(restore?.source, vocab)
  let patched = saved && values(restore?.patch, vocab)
  let index: Map<string, Writers> | undefined
  return Object.fromEntries([...after].map(([key, value]) => {
    let spans = held && before.get(key) === value
      ? held[key] ?? []
      : saved && archived?.get(key) === value && patched?.get(key) === value &&
          Object.hasOwn(saved, key)
      ? saved[key]
      : attributed(
        value,
        index ??= indexed(before, held, held ? [] : authors(old)),
        by,
      )
    return [key, spans]
  }))
}
