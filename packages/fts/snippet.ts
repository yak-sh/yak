// Matching and excerpting the text of rows a search has already chosen.
//
// FTS5's `snippet()` needs a match beside it, and a match merges every posting
// of every word: 3.5 s to excerpt sixty transcript entries for a 113-word
// message, whose texts are read by key in milliseconds. So a chosen row's text
// is read here and matched in memory, by the tokens FTS5's default tokenizer
// makes, and the excerpt is the window FTS5 would have picked.
import { CLOSE, OPEN } from './term.ts'

/** The longest text matched whole. Past it, a window of the text is. */
export let TOKENIZE = 64 * 1024

/** One column's text, or a window of it: whether text was left off before it
 * (`cut`) or after (`more`). */
export type Text = { text: string; cut?: boolean; more?: boolean }

// A token, as FTS5's default tokenizer splits and folds one: a run of letters
// and digits with the marks on them, lower case, marks taken off.
let TOKEN = /[\p{L}\p{N}\p{Co}][\p{L}\p{N}\p{Co}\p{M}]*/gu
let MARKS = /\p{M}+/gu
// deno-lint-ignore no-control-regex -- the ASCII range
let ASCII = /^[\x00-\x7f]*$/
let fold = (word: string) =>
  (ASCII.test(word) ? word : word.normalize('NFD').replace(MARKS, ''))
    .toLowerCase()

type Token = { word: string; at: number; end: number }
let tokens = (text: string): Token[] =>
  Array.from(text.matchAll(TOKEN), (m) => ({
    word: fold(m[0]),
    at: m.index,
    end: m.index + m[0].length,
  }))

// Where one phrase of a match stands: which phrase, its first token and the
// token past its last.
type Found = { phrase: number; at: number; end: number }

/** Finds the phrases of an FTS5 match (./term.ts writes one) in tokens. */
export type Finder = (words: Token[]) => Found[]

/** A {@link Finder} of every phrase `match` names, in the order they stand. */
export let finder = (match: string): Finder => {
  let phrases = [...match.matchAll(/"([^"]*)"(\*?)/g)]
    .map(([, text, star]) => ({
      words: tokens(text).map((t) => t.word),
      open: !!star,
    }))
    .filter((p) => p.words.length)
  let says = (p: typeof phrases[number], i: number, word?: string) =>
    word != null &&
    (p.open && i == p.words.length - 1
      ? word.startsWith(p.words[i])
      : word == p.words[i])
  // The phrases a word can begin, kept a word: a text repeats its words.
  let begun = new Map<string, number[]>()
  let begin = (word: string) => {
    let got = begun.get(word)
    if (!got) {
      begun.set(
        word,
        got = phrases.flatMap((p, i) => says(p, 0, word) ? [i] : []),
      )
    }
    return got
  }
  return (words) =>
    words.flatMap(({ word }, at) =>
      begin(word)
        .filter((i) =>
          phrases[i].words.every((_, j) =>
            says(phrases[i], j, words[at + j]?.word)
          )
        )
        .map((phrase) => ({
          phrase,
          at,
          end: at + phrases[phrase].words.length,
        }))
    )
}

/** How many of the phrases some column of a row holds.
 *
 * ```ts
 * import { finder, holds } from './snippet.ts'
 * import { equal } from '@yaks/testing'
 *
 * let find = finder('"drag"* OR "café" OR "at home"')
 * equal(holds([{ text: 'A Dragon at' }, { text: 'home, CAFE' }], find), 2)
 * ```
 */
export let holds = (texts: Text[], find: Finder): number =>
  new Set(
    texts.flatMap(({ text }) => find(tokens(text)).map((f) => f.phrase)),
  ).size

// Whether a token opens a sentence: the text's first, or one that white space
// parts from a full stop or a colon.
let opens = (text: string, { at }: Token, i: number): boolean => {
  if (!i) return true
  let before = at - 1
  while (before >= 0 && ' \t\n\r'.includes(text[before])) before--
  return before < at - 1 && (text[before] == '.' || text[before] == ':')
}

// What a window of `size` tokens from `from` is worth, as FTS5 scores one: a
// thousand for each phrase in it, one for each repeat. `centred` is where a
// window with the same matches in its middle begins. `i` is a match at or
// after `from`, since matches are in order.
let worth = (found: Found[], i: number, from: number, size: number) => {
  while (i && found[i - 1].at >= from) i--
  let seen = new Set<number>(), score = 0, first = -1, last = 0
  for (; found[i]?.at < from + size; i++) {
    let { phrase, at, end } = found[i]
    score += seen.has(phrase) ? 1 : 1000
    seen.add(phrase)
    if (first < 0) first = at
    last = end
  }
  return { score, centred: first - Math.trunc((size - (last - first)) / 2) }
}

/** The `size` words of a row's columns holding the most of what was searched
 * for, each match marked: FTS5's `snippet()`, over text already read.
 *
 * ```ts
 * import { cut, finder } from './snippet.ts'
 * import { equal } from '@yaks/testing'
 *
 * let find = finder('"burglar"* OR "dragon"*')
 * let say = (text: string, size: number) => cut([{ text }], find, size)
 * equal(say('One burglar.', 5), 'One \x01burglar\x02.')
 * equal(say('A dragon slept. The burglar met dragons there.', 4),
 *   '…The \x01burglar\x02 met \x01dragons\x02…')
 * equal(say('Nothing of the kind', 2), 'Nothing of…')
 * ```
 */
export let cut = (texts: Text[], find: Finder, size: number): string => {
  let columns = texts.map((t) => {
    let words = tokens(t.text)
    return { ...t, words, found: find(words) }
  })
  let best = { score: 0, from: 0, column: columns[0] }
  for (let column of columns) {
    let { text, words, found } = column
    let offer = (score: number, from: number) => {
      if (score > best.score) best = { score, from, column }
    }
    let next = 0, sentence = -1, offered = -1
    found.forEach(({ at }, i) => {
      let { score, centred } = worth(found, i, at, size)
      offer(score, Math.max(0, Math.min(centred, words.length - size)))
      if (words.length <= size) return
      // A window opening its sentence reads better than one cut into it.
      for (; next <= at; next++) {
        if (opens(text, words[next], next)) sentence = next
      }
      if (sentence == offered || sentence == at) return
      offered = sentence
      offer(
        worth(found, i, sentence, size).score + (sentence ? 100 : 120),
        sentence,
      )
    })
  }
  let { from, column } = best
  if (!column) return ''
  let { text, words, found } = column
  let to = Math.min(words.length, from + size)
  let at = from ? words[from].at : 0
  let end = to < words.length ? words[to - 1].end : text.length
  let said = from || column.cut ? '…' : ''
  let marked = from
  for (let i = 0; i < found.length && found[i].at < to; i++) {
    let start = Math.max(found[i].at, marked), stop = found[i].end
    if (stop <= start) continue
    // Overlapping matches are one mark.
    while (found[i + 1]?.at < stop) stop = Math.max(stop, found[++i].end)
    marked = Math.min(stop, to)
    said += text.slice(at, words[start].at) + OPEN +
      text.slice(words[start].at, words[marked - 1].end) + CLOSE
    at = words[marked - 1].end
  }
  return said + text.slice(at, end) +
    (to < words.length || column.more ? '…' : '')
}
