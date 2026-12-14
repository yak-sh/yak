// What one person met: the occurrences that reached them (report.ts
// `reachedOf`), newest first, each with the trail its page kept (page.js
// `crumb`): what they pressed, what the page showed them, what it asked.
// Support and an Operator read it instead of asking the person what they did
// or saw.
import type { Bundle } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import type { Crumb } from './model.ts'

/** The query for what `person` met since `since` (a query time, such as
 * `1-day-ago`), newest first.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * assert(metBy('p1').startsWith('.reached.person=p1 '))
 * ```
 */
export let metBy = (person: string, since = '1-day-ago', limit = 12): Built =>
  line`.reached.person=${person} .error.at>=${since} .order=-error.at .limit=${limit}`

type Row = Record<string, unknown>
let comp = (b: Bundle, name: string) => (b[name] ?? {}) as Row
let text = (v: unknown) => typeof v == 'string' ? v : ''
let crumbsOf = (b: Bundle) =>
  (Array.isArray(comp(b, 'breadcrumbs').items)
    ? comp(b, 'breadcrumbs').items
    : []) as Crumb[]
let what = (b: Bundle) =>
  text(comp(b, 'error').message) ||
  [text(comp(b, 'exception').type), text(comp(b, 'exception').value)]
    .filter(Boolean).join(': ')
let when = (at: string) => at.slice(0, 19).replace('T', ' ')

// The person's own part of a trail: what they did and what they were shown.
let THEIRS = new Set(['press', 'shown', 'navigation'])

let trail = (crumbs: Crumb[], theirs: boolean) =>
  crumbs.filter((c) => !theirs || THEIRS.has(c.category))
    .map((c) => `  ${when(c.at)} ${c.category}: ${c.message.slice(0, 200)}`)

/** What a person met, for whoever answers them: each occurrence's time,
 * space, page and failure, and the trail before it. `theirs` keeps what the
 * person did and saw and leaves out our side's words, for their own agent.
 *
 * ```ts
 * import { equal } from '@std/assert'
 * equal(metLines([{
 *   entity: { eid: 'e1' },
 *   error: { at: '2026-12-14T18:40:00.000Z', message: 'nango refused',
 *     tags: { page: '/manage/yoder/connections' } },
 *   reached: { person: 'p1', space: 'yoder' },
 *   breadcrumbs: { items: [
 *     { at: '2026-12-14T18:39:59.000Z', category: 'press',
 *       message: 'Connect in #gmail-mailbox' },
 *   ] },
 * }]), [
 *   '2026-12-14 18:40:00 yoder /manage/yoder/connections: nango refused',
 *   '  2026-12-14 18:39:59 press: Connect in #gmail-mailbox',
 * ])
 * ```
 */
export let metLines = (rows: readonly Bundle[], theirs = false): string[] =>
  rows.flatMap((b) => {
    let error = comp(b, 'error')
    let tags = (error.tags ?? {}) as Row
    let where = [
      text(comp(b, 'reached').space),
      text(tags.page) || text(tags.request),
    ].filter(Boolean).join(' ')
    return [
      `${when(text(error.at))} ${where}: ${
        theirs ? 'failed on yaks.app’s side' : what(b).slice(0, 300)
      }`,
      ...trail(crumbsOf(b), theirs),
    ]
  })
