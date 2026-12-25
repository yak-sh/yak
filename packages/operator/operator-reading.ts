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
import type { Activity } from './operator-activity.ts'
import type { Aside } from './operator-aside.ts'
import type { TalkRead } from './operator-conversation.ts'
import type { Lines } from './operator-draw.ts'
import type { UpdateCounts } from '@yaks/dashboard/offer-rows'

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
  /** how many entries it reads, at least */
  take?: number
  /** drawn as HTML with all a page opens on, as the platform asks it for a
   * page it serves */
  page?: boolean
  /** with `page`: its lines as data too, the person's Updates counts (what
   * came from this conversation read now), and the space's activity */
  lines?: boolean
  updates?: boolean
  activity?: boolean
  /** with `page`: where an id its words name opens, and its helpers */
  mentions?: string
  opens?: string
  /** with `page`: anybody's, for the platform's admin, on the platform's own
   * request alone, which it audits */
  everyone?: boolean
}

/** What a read answers: the conversation, or with `line` that line alone. */
export type Read = {
  title?: string
  task?: string
  standing?: string
  read?: TalkRead
  aside?: Aside
  lines?: Lines | null
  /** whose it is, and the request or task it began with, which their draft
   * for it is kept under */
  person?: string
  begun?: string
  /** with `page`, the rest of what a page opens on */
  root?: string
  html?: string
  now?: string
  waiting?: Bundle[]
  helper?: unknown
  record?: boolean
  updates?: UpdateCounts
  activity?: Activity
}

const HEAD = '.operatorReading.space='
const NUMBERS = ['from', 'before', 'take']
const WORDS = [
  'space',
  'open',
  'line',
  'chat',
  'app',
  'mentions',
  'opens',
]
const FLAGS = ['page', 'lines', 'updates', 'activity', 'everyone']

/** The line of a read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let asked = { space: 's1', open: 't1', from: 4, app: 'recipe-box' }
 * equal(readingAsked(operatorReading(asked)), asked)
 * let odd = { space: 's1', line: 'a&b, "c"' }
 * equal(readingAsked(operatorReading(odd)), odd)
 * let page = { space: 's1', page: true, updates: true, mentions: 'https://a/?q={id}' }
 * equal(readingAsked(operatorReading(page)), page)
 * equal(readingAsked('.task'), undefined)
 * ```
 */
export let operatorReading = ({ space, ...asked }: Reading): string =>
  stringify(and(
    ...Object.entries({ space, ...asked }).flatMap(([key, value]) =>
      value == null || value === '' || value === false
        ? []
        : [eq(`operatorReading.${key}`, String(value))]
    ),
  ))

/** What an `operatorReading` line asks, or undefined for another line. */
export let readingAsked = (text: string): Reading | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let asked = parse(text).clauses.flatMap((c): [string, unknown][] => {
    if (c.kind != 'pred' || c.op != '=' || c.path[0] != 'operatorReading') {
      return []
    }
    let [, key] = c.path
    let raw = (c.value as { raw?: string } | null)?.raw
    if (raw == null) return []
    if (WORDS.includes(key)) return [[key, raw]]
    if (FLAGS.includes(key)) return raw == 'true' ? [[key, true]] : []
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
