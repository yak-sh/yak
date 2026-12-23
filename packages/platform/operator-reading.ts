/**
 * One read of a person's conversation with a space's Operator, as its page
 * asks the Operator's store for it through `/query` (yaks.app's
 * operator-api.ts): the conversation again, its earlier lines, or one line
 * whose fold the person opened. The store answers with one row,
 * `operatorReading{…}`. What lands after it is heard on the page graph's
 * socket (./operator-talk.ts).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'
import type { Aside } from './operator-aside.ts'
import type { TalkRead } from './operator-conversation.ts'
import type { Lines } from './operator-draw.ts'

/** What a read asks. */
export type Reading = {
  space: string
  /** the conversation, by its task or a request; the person's own for none */
  open?: string
  /** the sequence the page's reads start after */
  from?: number
  /** the sequence whose earlier lines it reads instead */
  before?: number
  /** the one line it reads, and the outside chat read whole with it */
  line?: string
  chat?: string
  /** the app beside the chat, whose exchanges stay within reach */
  app?: string
}

/** What a read answers: the conversation, or with `line` that line alone. */
export type Read = {
  title?: string
  task?: string
  standing?: string
  read?: TalkRead
  aside?: Aside
  lines?: Lines | null
}

const HEAD = '.operatorReading.space='
const NUMBERS = ['from', 'before']
const WORDS = ['space', 'open', 'line', 'chat', 'app']

/** The line of a read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let asked = { space: 's1', open: 't1', from: 4, app: 'recipe-box' }
 * equal(readingAsked(operatorReading(asked)), asked)
 * let odd = { space: 's1', line: 'a&b, "c"' }
 * equal(readingAsked(operatorReading(odd)), odd)
 * equal(readingAsked('.task'), undefined)
 * ```
 */
export let operatorReading = ({ space, ...asked }: Reading): string =>
  stringify(and(
    ...Object.entries({ space, ...asked }).flatMap(([key, value]) =>
      value == null || value === ''
        ? []
        : [eq(`operatorReading.${key}`, String(value))]
    ),
  ))

/** What an `operatorReading` line asks, or undefined for another line. */
export let readingAsked = (text: string): Reading | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let asked = parse(text).clauses.flatMap((c) => {
    if (c.kind != 'pred' || c.op != '=' || c.path[0] != 'operatorReading') {
      return []
    }
    let [, key] = c.path
    let raw = (c.value as { raw?: string } | null)?.raw
    if (raw == null) return []
    if (WORDS.includes(key)) return [[key, raw]]
    return NUMBERS.includes(key) && Number.isFinite(Number(raw))
      ? [[key, Number(raw)]]
      : []
  })
  return Object.fromEntries(asked) as Reading
}

/** The row a read is answered with. */
export let readingRow = (asked: Reading, read: Read): Bundle => ({
  entity: { eid: derivedEid(operatorReading(asked)) },
  operatorReading: { ...read, space: asked.space },
})

/** The read `rows` answer. */
export let readingOf = (rows: Bundle[]): Read | undefined =>
  rows.find((r) => r.operatorReading)?.operatorReading as Read | undefined
