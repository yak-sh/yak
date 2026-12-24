// What an edit to an app's copy did, said from its words: the line a release
// carries when the person who made it wrote no note.
import type { Value } from './mod.ts'

// Words kept on each side of a change, and how many changes are quoted.
let AROUND = 3
let SHOWN = 3
let LONG = 80

let wordsOf = (value: Value | undefined) =>
  (Array.isArray(value) ? value.join(', ') : value ?? '')
    .split(/\s+/).filter(Boolean)

// The words from `from` to `to`, with a few around them.
let quoted = (words: string[], from: number, to: number) => {
  let start = Math.max(0, from - AROUND)
  let end = Math.min(words.length, to + AROUND)
  let chars = [...words.slice(start, end).join(' ')]
  let cut = chars.length > LONG
  let text = cut ? chars.slice(0, LONG).join('').trimEnd() : chars.join('')
  return `“${start ? '…' : ''}${text}${cut || end < words.length ? '…' : ''}”`
}

let said = ([before, after]: [Value | undefined, Value]) => {
  let was = wordsOf(before), now = wordsOf(after)
  if (!was.length && !now.length) return 'Changed spacing.'
  if (!was.length) return `Added ${quoted(now, 0, now.length)}.`
  if (!now.length) return `Removed ${quoted(was, 0, was.length)}.`
  let most = Math.min(was.length, now.length)
  let head = 0
  while (head < most && was[head] == now[head]) head++
  if (head == was.length && head == now.length) {
    return `Changed spacing in ${quoted(now, 0, now.length)}.`
  }
  let tail = 0
  while (tail < most - head && was.at(-1 - tail) == now.at(-1 - tail)) tail++
  return `Changed ${quoted(was, head, was.length - tail)} to ${
    quoted(now, head, now.length - tail)
  }.`
}

/** Say each change to a file's snippets, given its value before and after. */
/// changeNote([['Start', 'Start cooking']]) -> 'Changed “Start” to “Start cooking”.'
/// changeNote([['a b c d e f g h i', 'a b c d E f g h i']]) -> 'Changed “…b c d e f g h…” to “…b c d E f g h…”.'
/// changeNote([[undefined, 'New']]) -> 'Added “New”.'
/// changeNote([['Old', '']]) -> 'Removed “Old”.'
/// changeNote([[['One'], ['One', 'Two']]]) -> 'Changed “One” to “One, Two”.'
export let changeNote = (
  changes: [before: Value | undefined, after: Value][],
): string => {
  let rest = changes.length - SHOWN
  return [
    ...changes.slice(0, SHOWN).map(said),
    ...rest > 0 ? [`${rest} more changed.`] : [],
  ].join(' ')
}
