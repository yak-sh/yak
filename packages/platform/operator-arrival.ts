/**
 * Words sent from a screen of yaks.app (the chat, an Update's reply, an app's
 * page or content panel, a proposal's review). Their door saves them as an
 * item of the person's and returns; the `operator_arrive` effect gives them to
 * their conversation, so a failure is tried again and a space's first build
 * can wait for its slot with the words already safe.
 *
 * The item is `operator_item{person}` with its words as its `doc`, how it came
 * (`operator_arrival`), the screen it was written on (`operator_screen`) and
 * its files as attachments. Items saved before are an `operator_request`;
 * {@link askedOf} reads both.
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { CONTENT_CHAT } from './operator-panel.ts'

/** The channel a pending app proposal is reviewed on. */
export let PROPOSAL_REVIEW = 'proposal-review'

/** The channels whose words are saved as an arrival. */
export let ARRIVING: Set<string> = new Set([
  'chat',
  'update',
  'page',
  CONTENT_CHAT,
  PROPOSAL_REVIEW,
])

/** The components {@link askedOf} reads. */
export let ASKED: string[] = [
  'operator_request',
  'operator_arrival',
  'operator_screen',
  'operator_item',
]

let CAME = [
  'channel',
  'writer',
  'about',
  'resume',
  'administrative',
  'threaded',
  'retry',
]
let SCREEN = [
  'app',
  'page',
  'pane',
  'zone',
  'context',
  'author',
  'new_app',
  'rebuild',
  'stepped',
]

let picked = (from: Comp, names: string[]): Comp =>
  Object.fromEntries(
    names.flatMap((n) => from[n] == null ? [] : [[n, from[n]]]),
  )

/** The components an item keeps of how its words came. */
export let arrivalOf = (
  request: { person: string; channel: string },
): Record<string, Comp> => {
  let screen = picked(request, SCREEN)
  return {
    operator_item: { person: request.person },
    operator_arrival: picked(request, CAME),
    ...Object.keys(screen).length ? { operator_screen: screen } : {},
  }
}

/** How a person's words came, and where they were written: an item's, or an
 * older request's. Nothing for a row that is neither. A task filed on the
 * Tasks page is what its words are about, and the task they work on.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { arrivalOf, askedOf } from './operator-arrival.ts'
 * let entity = { eid: 'i' }
 * let came = { person: 'ada', channel: 'chat', app: 'recipes' }
 * equal(askedOf({ entity, ...arrivalOf(came) }), came)
 * equal(askedOf({ entity, operator_request: came }), came)
 * equal(askedOf({ entity, operator_item: { person: 'ada' } }), undefined)
 * ```
 */
export let askedOf = (row?: Bundle): Comp | undefined => {
  if (row?.operator_request) return row.operator_request as Comp
  let came = row?.operator_arrival as Comp | undefined
  if (!came) return
  let { person } = (row!.operator_item ?? {}) as Comp
  return {
    ...row!.operator_screen as Comp | undefined,
    ...came,
    ...person ? { person } : {},
    ...came.channel == 'chat' && came.about ? { task: came.about } : {},
  }
}

let at = (b: Bundle) => String((b.created as Comp | undefined)?.at ?? '')

/** Rows of several reads as one, newest first. */
export let newestFirst = (...rows: Bundle[][]): Bundle[] =>
  rows.flat().sort((a, b) => at(b).localeCompare(at(a)))

/** The newest words a session took that say how they came. Two reads, since a
 * store gathers every match of an `or` before it sorts them. */
export let lastAsked = async (
  g: Pick<Graph, 'read'>,
  session: string,
): Promise<{ asked: Comp; at: string } | undefined> => {
  let [row] = newestFirst(
    ...await Promise.all([
      g.read(
        line`.operator_request.session=${session}&.order=-created.at&.limit=1&.fields=operator_request,created.at`,
      ),
      g.read(
        line`.operator_arrival.session=${session}&.order=-created.at&.limit=1&.fields=operator_arrival,operator_screen,operator_item,created.at`,
      ),
    ]),
  )
  let asked = askedOf(row)
  return asked && { asked, at: at(row) }
}
