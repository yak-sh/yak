/**
 * One read of a person's Updates in a space, asked of its Operator's store
 * through `/query` (yaks.app's operator-api.ts): the list, one a search or a
 * filter narrows, or a file one of their questions shows. The store answers
 * with one row, `updatesRead{…}`, or none for a file that is missing. How many
 * wait on them is ./update-waiting.ts's line.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'
import type { UpdateFilter } from '@yaks/dashboard/update-rows'
import type { Update } from './update-rows.ts'

/** What a read asks: the space, and a filter, or the question `shown` and the
 * file `eid` it shows. */
export type UpdatesAsked = UpdateFilter & {
  space: string
  shown?: string
  eid?: string
}

/** What a read answers: the list and how many wait, or the file. */
export type UpdatesFound = {
  updates?: Update[]
  waiting?: number
  file?: { address: string; media_type: string }
}

const HEAD = '.updatesRead.space='
const WORDS = ['space', 'q', 'shown', 'eid']
const FLAGS = ['archived', 'snoozed']

/** The line of a read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * for (let q of ['tables', 'a&b, "c"', '1..9', '$x', '42', '.task; .doc']) {
 *   equal(updatesAsked(updatesRead({ space: 's1', q })), { space: 's1', q })
 * }
 * let put = { space: 's1', archived: true }
 * equal(updatesAsked(updatesRead(put)), put)
 * equal(updatesAsked('.task'), undefined)
 * ```
 */
export let updatesRead = ({ space, ...asked }: UpdatesAsked): string =>
  stringify(and(
    ...Object.entries({ space, ...asked }).flatMap(([key, value]) =>
      value ? [eq(`updatesRead.${key}`, String(value))] : []
    ),
  ))

/** What an `updatesRead` line asks, or undefined for another line. */
export let updatesAsked = (text: string): UpdatesAsked | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  return Object.fromEntries(
    parse(text).clauses.flatMap((c): [string, unknown][] => {
      if (c.kind != 'pred' || c.op != '=' || c.path[0] != 'updatesRead') {
        return []
      }
      let [, key] = c.path
      let raw = (c.value as { raw?: string } | null)?.raw
      if (raw == null) return []
      if (WORDS.includes(key)) return [[key, raw]]
      return FLAGS.includes(key) && raw == 'true' ? [[key, true]] : []
    }),
  ) as UpdatesAsked
}

/** The row a read is answered with. */
export let updatesRow = (asked: UpdatesAsked, found: UpdatesFound): Bundle => ({
  entity: { eid: derivedEid(updatesRead(asked)) },
  updatesRead: { ...found, space: asked.space },
})

/** The read `rows` answer. */
export let updatesFound = (rows: Bundle[]): UpdatesFound | undefined =>
  rows.find((r) => r.updatesRead)?.updatesRead as UpdatesFound | undefined
