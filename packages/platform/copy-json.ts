// JSON-LD uses the same copy keys as the page, but its words are JSON values,
// not HTML. A template keeps the keys and slots next to the static data.
import { type Copy, fill, read } from '@yaks/copy'

export type CopyJSON = null | boolean | number | string | CopyJSON[] | {
  [key: string]: CopyJSON | undefined
}

let words = (copy: Copy, value: CopyJSON): CopyJSON => {
  if (Array.isArray(value)) return value.map((item) => words(copy, item))
  if (value == null || typeof value != 'object') return value
  if (typeof value.$copy == 'string' && typeof value.fallback == 'string') {
    let snippet = read(copy, value.$copy) ?? value.fallback
    let slots = value.slots && typeof value.slots == 'object'
      ? Object.fromEntries(
        Object.entries(value.slots).map(([key, part]) => [
          key,
          String(words(copy, part ?? null)),
        ]),
      )
      : undefined
    return fill(snippet, slots).join('')
  }
  if (Array.isArray(value.$join)) {
    return value.$join.map((part) => words(copy, part)).join('')
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, part]) =>
      part === undefined ? [] : [[key, words(copy, part)]]
    ),
  )
}

/** Fill a JSON-LD template and serialize it for an HTML script element. */
export let copyJSON = (copy: Copy, template: CopyJSON): string =>
  JSON.stringify(words(copy, template), null, 2).replaceAll('<', '\\u003c')
