// What a row a search found says of itself in one line: its id, its kind, its
// title, and a snippet of its text around the words that found it, each match
// marked `\x01`…`\x02` as @yaks/fts marks one. The `search` tool answers this
// `hit` alone; `graph_query` paints it on the whole rows a search answers, so
// a model reads one line a row (@yaks/tools `worded`) while `--json` and
// structured content keep every component.
import type { Bundle, Comp } from './bundle.ts'
import { parts, type Vocab } from '@yaks/vocab'
import { format, seriesOf } from '@yaks/id'

/** A search row's line: which row it is, what it is, what it is called, the
 * words around the match, and that words found it. */
export type Hit = {
  id: string
  kind: string
  title: string
  snippet: string
  source: 'text'
}

// What a row is, as its line says: the kind its components make it, or
// `entity` when they make it none.
let kindOf = (vocab: Vocab, b: Bundle): string => vocab.kindOf(b) || 'entity'

/** The id a line names a row by: its human id (`P-45602`) where it has a
 * number, which a reader copies without slipping a digit, else its eid. A
 * number with no stored letter takes the series its components are numbered
 * in, so a decision (`task` + `decision`) reads as a task's `T-`. Not
 * the short handle a terminal shows (`#7e75052a20`): only @yaks/id's plugin
 * resolves one, and the eid is the id every graph takes.
 *
 * ```ts
 * import { called } from './hit.ts'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let comp = { component: true, properties: {} }
 * let say = called(loadVocab({
 *   $defs: { project: comp, task: comp, decision: comp },
 *   kinds: {
 *     project: {},
 *     task: { prefix: 'T' },
 *     decision: { is: ['task', 'decision'] },
 *   },
 * }))
 * equal(say({ entity: { eid: 'e1', num: 45602, prefix: 'P' }, project: {} }), 'P-45602')
 * equal(say({ entity: { eid: 'e1', num: 9 }, task: {}, decision: {} }), 'T-9')
 * equal(say({ entity: { eid: 'e1' }, project: {} }), 'e1')
 * equal(say({ entity: { eid: 'e1', num: 7 }, note: {} }), 'e1')
 * ```
 */
export let called = (vocab: Vocab): (b: Bundle) => string => {
  let letter = seriesOf(vocab)
  return (b) => {
    let { eid, num, prefix } = b.entity
    let series = num ? prefix || letter(Object.keys(b)) : undefined
    return series ? format(series, num!) : eid
  }
}

// How much of a text a snippet keeps before and after its first match.
let BEFORE = 60
let AFTER = 140

/** The title a row is known by: the first `title` any of its components
 * holds, or ''. */
export let titleOf = (b: Bundle): string =>
  Object.values(b).flatMap((c) =>
    c && typeof c == 'object' && 'title' in c && typeof c.title == 'string'
      ? [c.title]
      : []
  )[0] ?? ''

// The text a vocabulary searches on a row, in the order the row holds it: a
// property marked `search: true`, and the text a component says its entities
// are found by (`entry` by `content.body`).
let texts = (vocab: Vocab, b: Bundle): string[] =>
  Object.entries(b).flatMap(([name, comp]) => {
    if (!comp || typeof comp != 'object') return []
    let own = Object.entries(comp as Comp).flatMap(([prop, value]) =>
      typeof value == 'string' && vocab.prop(name, prop)?.search ? [value] : []
    )
    let by = (vocab.comp(name)?.search ?? []).flatMap((path) => {
      let [c, p] = path.split('.')
      let value = (b[c] as Comp | undefined)?.[p]
      return typeof value == 'string' ? [value] : []
    })
    return [...own, ...by]
  })

// The words as they match: each a prefix, as @yaks/fts matches a word, unless
// it is one letter; a quoted run as its phrase, across whatever separates its
// words in the text.
//
// A text is read as its runs of letters and digits, through one regular
// expression made once: a pattern holding a Unicode property costs about a
// millisecond to compile, so one made for each search's words cost more than
// the search's snippets. A word matches a run it starts, or equals when it is
// one letter or part of a phrase; a phrase matches consecutive runs.
let WORD = /[\p{L}\p{N}]+/gu
type Wanted = { runs: string[]; prefix: boolean }
type Run = { at: number; end: number; low: string }
let runs = function* (text: string): Generator<Run> {
  for (let m of text.matchAll(WORD)) {
    yield { at: m.index, end: m.index + m[0].length, low: m[0].toLowerCase() }
  }
}
let matcher = (words: string[]): Wanted[] | null => {
  let wanted = words
    .map((word) => {
      let w = word.replace(/\*+$/, '').replaceAll('"', '').trim()
      return {
        runs: [...runs(w)].map((r) => r.low),
        prefix: !word.startsWith('"') && w.length > 1 && !/\s/.test(w),
      }
    })
    .filter((w) => w.runs.length)
  return wanted.length ? wanted : null
}

// Where the words match in `text`, first to last, none overlapping.
let spans = function* (
  text: string,
  wanted: Wanted[],
): Generator<[number, number]> {
  let pending: Run[] = []
  let width = Math.max(...wanted.map((w) => w.runs.length))
  let source = runs(text)
  let ended = false
  while (!ended || pending.length) {
    while (!ended && pending.length < width) {
      let next = source.next()
      if (next.done) ended = true
      else pending.push(next.value)
    }
    if (!pending.length) break
    let w = wanted.find(({ runs: q, prefix }) =>
      q.every((r, j) => {
        let low = pending[j]?.low
        return low != null &&
          (prefix && j == q.length - 1 ? low.startsWith(r) : low == r)
      })
    )
    if (w) yield [pending[0].at, pending[w.runs.length - 1].end]
    pending.splice(0, w?.runs.length ?? 1)
  }
}

let literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let substrings = function* (
  text: string,
  pattern: RegExp,
): Generator<[number, number]> {
  for (let m of text.matchAll(pattern)) yield [m.index, m.index + m[0].length]
}

/** The part of `text` around the first match of `words`, every match in it
 * marked, on one line. With no match, take the start of `text`. Set
 * `before` for a shorter lead-in on narrow lines. It can double to keep
 * the first word whole. Set `substring` for literal matches within words.
 *
 * ```ts
 * import { snippet } from './hit.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(snippet('The vale app.', ['mossvale']), 'The vale app.')
 * equal(snippet('Play  Mossvale\nnow', ['moss']), 'Play \x01Mossvale\x02 now')
 * equal(snippet('a cat, a dog', ['a']), '\x01a\x02 cat, \x01a\x02 dog')
 * equal(snippet('x '.repeat(60) + 'dragon', ['dragon']).startsWith('…'), true)
 * equal(snippet('in the vale, app', ['"vale app"']), 'in the \x01vale, app\x02')
 * equal(snippet('Été au café', ['ete', 'CAF']), 'Été au \x01café\x02')
 * ```
 */
export let snippet = (
  text: string,
  words: string[],
  { before = BEFORE, substring = false } = {},
): string => {
  let wanted = substring ? null : matcher(words)
  let terms = substring && words.filter(Boolean).map(literal).join('|')
  let pattern = terms && new RegExp(terms, 'giu')
  let matches = (s: string) =>
    pattern ? substrings(s, pattern) : wanted ? spans(s, wanted) : undefined
  let first = matches(text)?.next().value
  let at = first?.[0] ?? 0
  let start = Math.max(0, at - before)
  while (start > Math.max(0, at - before * 2) && !/\s/.test(text[start - 1])) {
    start--
  }
  let end = Math.min(text.length, at + AFTER)
  while (
    end < Math.min(text.length, at + AFTER + BEFORE) && !/\s/.test(text[end])
  ) end++
  // Tokenize only the displayed window after finding its first match. Large
  // transcripts may hold millions of later matches that cannot be displayed.
  let line = text.slice(start, end).replace(/\s+/g, ' ').trim()
  let found = matches(line) ?? []
  let cut = '', from = 0
  for (let [a, b] of found) {
    cut += `${line.slice(from, a)}\x01${line.slice(a, b)}\x02`
    from = b
  }
  cut += line.slice(from)
  return (start ? '…' : '') + cut + (end < text.length ? '…' : '')
}

/** The hit a search row says itself as: the id it is {@link called}, its
 * kind, its title, and a snippet of
 * the first text it is searched by, besides its title, that the words match,
 * or the start of the first such text when only the title matched: a line
 * that said its title twice would send its reader to read the row whole.
 * `cut` is a snippet already cut (@yaks/fts cuts one from its index), kept
 * unless it says only the title and the row has other text to say.
 *
 * ```ts
 * import { hit } from './hit.ts'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let title = { type: 'string', search: true }
 * let body = { type: 'string', search: true }
 * let doc = { component: true, kind: true, properties: { title, body } }
 * let vocab = loadVocab({ $defs: { doc } })
 * let row = {
 *   entity: { eid: 'p1' },
 *   doc: { title: 'Mossvale', body: 'The vale app.' },
 * }
 * equal(hit(vocab, ['mossvale'])(row), {
 *   id: 'p1',
 *   kind: 'doc',
 *   title: 'Mossvale',
 *   snippet: 'The vale app.',
 *   source: 'text',
 * })
 * equal(hit(vocab, ['mossvale'])(row, '\x01Mossvale\x02').snippet, 'The vale app.')
 * equal(hit(vocab, ['vale'])(row, 'The \x01vale\x02 app.').snippet, 'The \x01vale\x02 app.')
 * let bare = { entity: { eid: 'p2' }, doc: { title: 'Mossvale' } }
 * equal(hit(vocab, ['mossvale'])(bare, '\x01Mossvale\x02').snippet, '\x01Mossvale\x02')
 * ```
 */
export let hit = (
  vocab: Vocab,
  words: string[],
): (b: Bundle, cut?: string) => Hit => {
  let id = called(vocab)
  return (b: Bundle, cut?: string): Hit => {
    let title = titleOf(b)
    // deno-lint-ignore no-control-regex -- the marks @yaks/fts cuts with
    let plain = (cut ?? '').replace(/[\x01\x02…]/g, '').trim()
    return {
      id: id(b),
      kind: kindOf(vocab, b),
      title,
      snippet: plain && plain != title.trim()
        ? cut!
        : besides(vocab, words, b, title) || (cut ?? ''),
      source: 'text',
    }
  }
}

// The snippet of the first text a row is searched by, other than its title,
// that the words match, or of the first such text.
let besides = (vocab: Vocab, words: string[], b: Bundle, title: string) => {
  let said = texts(vocab, b).filter((t) => t != title)
  let wanted = matcher(words)
  let found = said.find((t) => wanted && !spans(t, wanted).next().done) ??
    said[0]
  return found ? snippet(found, words) : ''
}

/** The entity a row is a part of, by the reference its vocabulary marks
 * `part: true` (a transcript entry's session), or undefined.
 *
 * ```ts
 * import { wholeOf } from './hit.ts'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let ref = { type: 'string', ref: 'book', death: 'cascade', part: true }
 * let of = wholeOf(loadVocab({
 *   $defs: {
 *     book: { component: true, properties: {} },
 *     page: { component: true, properties: { book: ref } },
 *   },
 * }))
 * equal(of({ entity: { eid: 'p1' }, page: { book: 'b1' } }), 'b1')
 * equal(of({ entity: { eid: 'b1' }, book: {} }), undefined)
 * ```
 */
export let wholeOf = (vocab: Vocab): (b: Bundle) => string | undefined => {
  let refs = parts(vocab)
  return (b) => {
    for (let { comp, prop } of refs) {
      let whole = (b[comp] as Comp | undefined)?.[prop]
      if (typeof whole == 'string') return whole
    }
  }
}

/** A row a search found, before the parts of one whole are told together. */
export type Ranked = {
  eid: string
  /** where it ranks: higher first */
  score: number
  /** what it is a part of ({@link wholeOf}) */
  whole?: string
}

/** One answer of a search: an entity, whether its own text matched, and its
 * best matching parts. */
export type Folded = { eid: string; own: boolean; parts: string[] }

/** How many of its matching parts a whole's hit lists. */
export let PARTS = 3

/** The best `limit` answers among the rows a search ranked, the parts of one
 * whole folded into it: it stands where its best match ranks. It takes ids and
 * ranks alone, so a search reads whole rows only for what it answers.
 *
 * ```ts
 * import { folded } from './hit.ts'
 * import { equal } from '@yaks/testing'
 *
 * let found = [
 *   { eid: 'p1', score: 3, whole: 'b' },
 *   { eid: 'note', score: 2 },
 *   { eid: 'p2', score: 1, whole: 'b' },
 * ]
 * equal(folded(found, 2), [
 *   { eid: 'b', own: false, parts: ['p1', 'p2'] },
 *   { eid: 'note', own: true, parts: [] },
 * ])
 * equal(folded(found, 1).map((f) => f.eid), ['b'])
 * ```
 */
export let folded = (found: Ranked[], limit = Infinity): Folded[] => {
  let by = new Map<string, Folded>()
  for (let row of [...found].sort((a, b) => b.score - a.score)) {
    let eid = row.whole ?? row.eid
    let told = by.get(eid)
    if (!told) by.set(eid, told = { eid, own: false, parts: [] })
    if (row.whole == null) told.own = true
    else if (told.parts.length < PARTS) told.parts.push(row.eid)
  }
  return [...by.values()].slice(0, limit)
}

/** The rows a search answers: each of {@link folded}'s as its own hit when its
 * own text matched, else as the whole its parts found, with `hit.parts`
 * listing those parts as their own hits said them. `rows` holds the row of
 * every entity and part named, and `say` says a matching row's hit. An entity
 * whose row is gone is not answered, nor a part.
 *
 * ```ts
 * import { gathered } from './hit.ts'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let title = { type: 'string', search: true }
 * let vocab = loadVocab({
 *   $defs: { book: { component: true, kind: true, properties: { title } } },
 * })
 * let found = gathered(
 *   vocab,
 *   [
 *     { eid: 'b', own: false, parts: ['p1', 'p2'] },
 *     { eid: 'note', own: true, parts: [] },
 *     { eid: 'gone', own: true, parts: [] },
 *   ],
 *   [
 *     { entity: { eid: 'b' }, book: { title: 'Mossvale' } },
 *     ...['p1', 'p2', 'note'].map((eid) => ({ entity: { eid } })),
 *   ],
 *   ({ entity: { eid } }) => ({
 *     id: eid,
 *     kind: 'entity',
 *     snippet: eid,
 *     source: 'text',
 *   }),
 * )
 * equal(found.map((r) => r.entity.eid), ['b', 'note'])
 * equal(found[0].hit, {
 *   id: 'b',
 *   kind: 'book',
 *   title: 'Mossvale',
 *   snippet: '',
 *   source: 'text',
 *   parts: [
 *     { id: 'p1', snippet: 'p1', source: 'text' },
 *     { id: 'p2', snippet: 'p2', source: 'text' },
 *   ],
 * })
 * ```
 */
export let gathered = (
  vocab: Vocab,
  answers: Folded[],
  rows: Bundle[],
  say: (b: Bundle) => Comp,
): { entity: Bundle['entity']; hit: Comp }[] => {
  let at = new Map(rows.map((b) => [b.entity.eid, b]))
  let line = hit(vocab, [])
  return answers.flatMap(({ eid, own, parts }) => {
    let row = at.get(eid)
    if (!row) return []
    let said = parts.flatMap((p) => at.has(p) ? [say(at.get(p)!)] : [])
    if (!own && !said.length) return []
    let told = own
      ? say(row)
      : { ...line(row), snippet: '', source: said[0].source }
    return [{
      entity: row.entity,
      hit: said.length
        ? {
          ...told,
          parts: said.map(({ kind: _kind, title: _title, ...part }) => part),
        }
        : told,
    }]
  })
}
