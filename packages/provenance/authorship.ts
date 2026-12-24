// The writers of the values an entity still holds, rather than its last editor.
import type { Actor, Bundle } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import type { Vocab } from '@yaks/vocab'

export type Span = Actor & { from: number; to: number }
export type Fields = Record<string, Span[]>
/** The two stamps a row carries, each absent until it is written. */
export type Stamps = { created?: unknown; updated?: unknown }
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
      // Nobody writes what the store stamps or computes.
      let prop = vocab.prop(c, p)
      if (!prop?.stamped && !prop?.computed) leaves(v, [c, p], out)
    }
  }
  return out
}

// Words are what attribution keeps: whitespace and punctuation alone do not
// keep someone in a row.
let words = /[\p{L}\p{N}\p{S}_]+/gu
let letter = /[\p{L}\p{N}\p{S}_]/u

// Whether the UTF-16 unit at `i` is part of a word, reading a surrogate pair
// whole from either half.
let wordy = (text: string, i: number): boolean => {
  let code = text.charCodeAt(i)
  if (code >= 0xdc00 && code <= 0xdfff && i > 0) i--
  let point = text.codePointAt(i)
  return point !== undefined && letter.test(String.fromCodePoint(point))
}

// The part of `from..to` that runs from its first word to its last, or
// undefined when it holds no word. It reads only the edges.
let trim = (value: unknown, from: number, to: number) => {
  if (typeof value != 'string') return { from, to }
  while (from < to && !wordy(value, from)) from++
  while (to > from && !wordy(value, to - 1)) to--
  return from < to ? { from, to } : undefined
}

let extent = (value: unknown, { by, via }: Actor): Span[] => {
  let at = trim(value, 0, typeof value == 'string' ? value.length : 1)
  return at ? [{ by, via, ...at }] : []
}

// How much of two texts' start and end is the same, in whole words: what an
// edit left alone, whose words keep the writers they had.
let kept = (a: string, b: string): [start: number, end: number] => {
  let most = Math.min(a.length, b.length), start = 0, end = 0
  let cuts = (i: number, j: number) =>
    (wordy(a, i - 1) || wordy(b, j - 1)) && (wordy(a, i) || wordy(b, j))
  while (start < most && a.charCodeAt(start) == b.charCodeAt(start)) start++
  while (start > 0 && cuts(start, start)) start--
  while (
    end < most - start &&
    a.charCodeAt(a.length - end - 1) == b.charCodeAt(b.length - end - 1)
  ) end++
  while (end > 0 && cuts(a.length - end, b.length - end)) end--
  return [start, end]
}

// Where a value holds any of the words wanted. A few are sought by name,
// which skips the text between them; many are met by reading it once.
let hits = function* (value: unknown, wanted: Set<string>): Generator<Token> {
  if (typeof value != 'string') {
    let key = JSON.stringify(value)
    if (wanted.has(key)) yield { key, from: 0, to: 1 }
  } else if (wanted.size > 32) {
    for (let t of tokens(value)) if (wanted.has(t.key)) yield t
  } else {
    for (let key of wanted) {
      let from = key[0] == '"' ? value.indexOf(key.slice(1)) : -1
      while (from >= 0) {
        let to = from + key.length - 1
        if (!wordy(value, from - 1) && !wordy(value, to)) {
          yield { key, from, to }
        }
        from = value.indexOf(key.slice(1), to)
      }
    }
  }
}

// A string's words are marked with a leading quote, so the word "5" and the
// number 5 stay apart.
let tokens = (value: unknown, from = 0, to = Infinity): Token[] =>
  typeof value == 'string'
    ? [...value.slice(from, to).matchAll(words)].map((m) => ({
      key: '"' + m[0],
      from: from + m.index,
      to: from + m.index + m[0].length,
    }))
    : [{ key: JSON.stringify(value), from: 0, to: 1 }]

type Held = { value: unknown; spans: Span[] }

// Who else wrote each word wanted, anywhere in the row. Two occurrences of a
// word can't be told apart once it moves, so it keeps the writers of both.
let found = (row: Held[], wanted: Set<string>, but: string) => {
  let out = new Map<string, Writers>()
  let others = row.map(({ value, spans }) => ({
    value,
    spans: spans.map((s) => ({ ...s, id: identity(s) }))
      .filter((s) => s.id != but),
  })).filter((f) => f.spans.length)
  let all = new Set(others.flatMap((f) => f.spans.map((s) => s.id))).size
  for (let { value, spans } of others) {
    for (let { key, from, to } of hits(value, wanted)) {
      let by = out.get(key)
      if (!by) out.set(key, by = new Map())
      if (by.size == all) continue
      for (let s of spans) {
        if (s.from < to && s.to > from && !by.has(s.id)) {
          by.set(s.id, { by: s.by, via: s.via })
        }
      }
    }
  }
  return out
}

// Each writer's spans in order, joined where no word stands between them.
let joined = (value: unknown, spans: Span[]): Span[] => {
  let last = new Map<string, Span>()
  return spans.toSorted((a, b) => a.from - b.from).filter((s) => {
    let id = identity(s), prior = last.get(id)
    if (prior && !trim(value, prior.to, s.from)) {
      prior.to = Math.max(prior.to, s.to)
      return false
    }
    last.set(id, s)
    return true
  })
}

// A changed value names its editor throughout, since an edit can change what
// the words around it mean. Everyone else keeps the words the edit left alone
// and those in it that the row already held.
let edited = (
  old: Held | undefined,
  value: unknown,
  row: Held[],
  editor: Actor,
): Span[] => {
  let me = identity(editor)
  let whole = extent(value, editor)
  if (row.every((f) => f.spans.every((s) => identity(s) == me))) return whole
  let a = typeof old?.value == 'string' ? old.value : ''
  let b = typeof value == 'string' ? value : ''
  let [start, end] = kept(a, b)
  let tail = a.length - end, shift = b.length - a.length
  let stay = !a ? [] : old!.spans.flatMap((s) => {
    if (identity(s) == me) return []
    let parts = [
      trim(b, s.from, Math.min(s.to, start)),
      trim(b, Math.max(s.from, tail) + shift, s.to + shift),
    ]
    return parts.flatMap((at) => at ? [{ by: s.by, via: s.via, ...at }] : [])
  })
  let fresh = tokens(value, start, b.length - end)
  let from = fresh.length
    ? found(row, new Set(fresh.map((t) => t.key)), me)
    : new Map<string, Writers>()
  let moved = fresh.flatMap(({ key, from: at, to }) =>
    [...from.get(key)?.values() ?? []].map((w) => ({ ...w, from: at, to }))
  )
  return [...joined(value, [...stay, ...moved]), ...whole]
}

/** Attribute the row's current words and primitive values. Words an edit left
 * alone keep their writers, and words that moved inside the row keep the
 * writers of every place they stood. A changed value names this writer too.
 * Removing a word removes its contributions. */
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
  // A row that predates attribution is its stamps', every word of it.
  let legacy = held ? [] : authors(old)
  if (!legacy.length) legacy = [by]
  let row = new Map([...before].map(([key, value]): [string, Held] => [key, {
    value,
    spans: held ? held[key] ?? [] : legacy.flatMap((a) => extent(value, a)),
  }]))
  let all = [...row.values()]
  return Object.fromEntries([...after].map(([key, value]) => {
    let was = row.get(key)
    let spans = held && was?.value === value
      ? was!.spans
      : saved && archived?.get(key) === value && patched?.get(key) === value &&
          Object.hasOwn(saved, key)
      ? saved[key]
      : was?.value === value
      ? was!.spans
      : edited(was, value, all, by)
    return [key, spans]
  }))
}

/** Whether a row's stamps already name its only writer, so it needs no spans:
 * before the write and after it, nobody but `by` made it or changed it, and
 * none are kept. */
export let stamped = (
  held: Bundle | undefined,
  { created, updated }: Stamps,
  by: Actor,
): boolean =>
  !held?.authorship && !!created &&
  [created, updated, held?.created, held?.updated].every((s) =>
    !s || identity(s as Actor) == identity(by)
  )
