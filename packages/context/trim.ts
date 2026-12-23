// A long text as a model reads it: its start, its end, and the lines between
// that report a failure. A test run or a build says what it did at its start,
// how it went at its end, and what broke somewhere in between.

/** A text cut to fit: what is shown, and how much of it was left out. */
export type Trimmed = { text: string; lines: number; omitted: number }

// Lines that say something went wrong, as test runners, compilers and shells
// word it.
let WRONG =
  /\b(error|errors|fail|failed|failing|failure|failures|fatal|panic|exception|traceback|refused|denied|assertion|not ok)\b|\w(Error|Exception)\b|[✗✘×]/i

// The longest a line is shown between the start and the end.
let WIDE = 300

// Whole lines from one end of `lines`, up to `room` characters; at least one,
// cut where it alone is longer.
let take = (lines: string[], room: number): string[] => {
  let out: string[] = []
  for (let line of lines) {
    room -= line.length + 1
    if (room < 0) return out.length ? out : [line.slice(0, room + line.length)]
    out.push(line)
  }
  return out
}

let reversed = (s: string) => [...s].reverse().join('')

/**
 * `text` in about `room` characters: two fifths its start, two fifths its end,
 * and the rest for the failing lines between, each with its line number.
 *
 * ```ts
 * import { trim } from './trim.ts'
 * import { equal } from '@yaks/testing'
 *
 * let log = ['start', ...Array(50).fill('ok'), 'Error: no such file',
 *   ...Array(50).fill('ok'), 'done'].join('\n')
 * equal(trim(log, 120), {
 *   text: [
 *     'start', ...Array(14).fill('ok'),
 *     '[lines 16 to 88 left out, but for those that report a failure:]',
 *     '52: Error: no such file',
 *     '[the end:]',
 *     ...Array(14).fill('ok'), 'done',
 *   ].join('\n'),
 *   lines: 103,
 *   omitted: 72,
 * })
 * ```
 */
export let trim = (text: string, room: number): Trimmed => {
  let lines = text.split('\n')
  let end = Math.floor(room * 0.4)
  let head = take(lines, end)
  let rest = lines.slice(head.length)
  // The end is taken backwards, so a last line longer than its room keeps its
  // own end.
  let tail = take(rest.toReversed().map(reversed), end).map(reversed)
    .toReversed()
  let middle = rest.slice(0, rest.length - tail.length)
  let left = room - 2 * end
  let wrong = middle.flatMap((line, i) => {
    if (left <= 0 || !WRONG.test(line)) return []
    let said = `${head.length + i + 1}: ${line.slice(0, WIDE)}`
    left -= said.length + 1
    return left < 0 ? [] : [said]
  })
  let from = head.length + 1
  let to = head.length + middle.length
  let gap = middle.length
    ? wrong.length
      ? `[lines ${from} to ${to} left out, but for those that report a failure:]`
      : `[lines ${from} to ${to} left out]`
    : '[the middle of this long line left out]'
  return {
    text: [
      ...head,
      gap,
      ...wrong,
      ...wrong.length ? ['[the end:]'] : [],
      ...tail,
    ]
      .join('\n'),
    lines: lines.length,
    omitted: middle.length - wrong.length,
  }
}
