/**
 * Words given the Operator: a person's from a screen of yaks.app (the chat, an
 * Update's reply, an app's page or content panel, a proposal's review), by
 * text or on a call, and yaks.app's own for them (an app's break, what an app
 * told, a fixed bug, a call's notes, another space's handoff).
 * Their door saves them as an item of the person's and returns; the
 * `operator_arrive` effect gives them to their conversation, so a failure is
 * tried again and a space's first build can wait for its slot with the words
 * already safe.
 *
 * The item is `operator_item{person}` with its words as its `doc`, how it came
 * (`operator_arrival`), the screen it was written on (`operator_screen`), the
 * text it arrived as (@yaks/phone `text`, and `operator_group` for a group's),
 * the call it was said on (`operator_spoken`) or the space that handed it over
 * (`operator_handed`), and its files as attachments. Items saved before are an
 * `operator_request`; {@link askedOf} reads both. One still to be taken in, or
 * taken in again, is given an arrival beside it ({@link arriving}).
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { CONTENT_CHAT } from './operator-panel.ts'

/** The channel a pending app proposal is reviewed on. */
export let PROPOSAL_REVIEW = 'proposal-review'

/** The channels words come by as a text, each answered by a text to the
 * number they came from. */
export let TEXTED: Set<string> = new Set([
  'text',
  'rcs',
  'texted',
  'signup',
  'group',
])

/** The channels of words sent from a screen of yaks.app. */
export let SCREENS: Set<string> = new Set([
  'chat',
  'update',
  'page',
  CONTENT_CHAT,
  PROPOSAL_REVIEW,
])

// The channels that name an app by its eid, on no screen of it.
let APPS = new Set(['error', 'app', 'platform'])

// The channels of a call: words said on it, and its notes.
let CALLS = new Set(['voice', 'notes'])

/** The components {@link askedOf} reads. */
export let ASKED: string[] = [
  'operator_request',
  'operator_arrival',
  'operator_screen',
  'operator_item',
  'operator_spoken',
  'operator_group',
  'operator_handed',
  'text',
]

// Of an item, what `askedOf` reads.
let ARRIVED =
  line`operator_arrival,operator_screen,operator_item,operator_spoken,operator_group,operator_handed,text`

let CAME = [
  'channel',
  'writer',
  'about',
  'resume',
  'administrative',
  'threaded',
  'retry',
  'signup',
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
]

let SPOKEN = ['via', 'call', 'attested', 'linked', 'model']
let GROUP = ['withheld', 'addressed']

let picked = (from: Comp, names: string[]): Comp =>
  Object.fromEntries(
    names.flatMap((n) => from[n] == null ? [] : [[n, from[n]]]),
  )

// Whom words came from and the number they reached, as a text or a call
// keeps them.
let ends = ({ address, reply_to }: Comp): Comp => ({
  ...address == null ? {} : { from: address },
  ...reply_to == null ? {} : { to: reply_to },
})

/** The components an item keeps of how its words came, `at` a time. */
export let arrivalOf = (
  request: { person: string; channel: string } & Comp,
  at: string = new Date().toISOString(),
): Record<string, Comp> => {
  let { app, ...screen } = picked(request, SCREEN)
  let named = APPS.has(request.channel)
  if (app && !named) screen.app = app
  return {
    ...TEXTED.has(request.channel) && request.address
      ? { text: { ...ends(request), at, ...picked(request, ['via']) } }
      : {},
    ...request.group
      ? { operator_group: { others: request.group, ...picked(request, GROUP) } }
      : {},
    ...CALLS.has(request.channel)
      ? { operator_spoken: { ...ends(request), ...picked(request, SPOKEN) } }
      : {},
    ...request.from_space
      ? {
        operator_handed: {
          space: request.from_space,
          slug: request.address,
          session: request.from,
        },
      }
      : {},
    operator_item: { person: request.person },
    operator_arrival: {
      ...picked(request, CAME),
      ...app && named ? { app } : {},
      // A task filed on the Tasks page is what its words are about.
      ...request.task && request.channel != 'chat'
        ? { task: request.task }
        : {},
    },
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
 * let number = { address: '+12695550142', reply_to: '+12695550100', via: 'telnyx' }
 * let group = { group: ['+12695550143'], writer: 'bo', addressed: true }
 * let texted = { person: 'ada', channel: 'group', ...number, ...group }
 * equal(askedOf({ entity, ...arrivalOf(texted) }), texted)
 * let said = { person: 'ada', channel: 'voice', ...number, attested: true, call: 'c' }
 * equal(askedOf({ entity, ...arrivalOf(said) }), said)
 * let broke = { person: 'ada', channel: 'error', app: 'a', about: 'hit' }
 * equal(askedOf({ entity, ...arrivalOf(broke) }), broke)
 * let from = { from: 's', from_space: 'home', address: 'home-slug' }
 * let handed = { person: 'ada', channel: 'operator-handoff', task: 't', ...from }
 * equal(askedOf({ entity, ...arrivalOf(handed) }), handed)
 * ```
 */
export let askedOf = (row?: Bundle): Comp | undefined => {
  let came = row?.operator_arrival as Comp | undefined
  if (row?.operator_request) {
    return came
      ? { ...row.operator_request as Comp, ...came }
      : row.operator_request as Comp
  }
  if (!came) return
  let { person } = (row!.operator_item ?? {}) as Comp
  let { others, ...group } = (row!.operator_group ?? {}) as Comp
  let { from, to, ...spoken } = (row!.operator_spoken ?? {}) as Comp
  let text = (row!.text ?? {}) as Comp
  let handed = row!.operator_handed as Comp | undefined
  let address = from ?? text.from, reply_to = to ?? text.to
  return {
    ...row!.operator_screen as Comp | undefined,
    ...text.via ? { via: text.via } : {},
    ...spoken,
    ...group,
    ...others ? { group: others } : {},
    ...handed
      ? {
        from: handed.session,
        from_space: handed.space,
        address: handed.slug,
      }
      : {},
    ...address ? { address } : {},
    ...reply_to ? { reply_to } : {},
    ...came,
    ...person ? { person } : {},
    ...came.channel == 'chat' && came.about ? { task: came.about } : {},
  }
}

/** What an older request is given beside it, all that a new item keeps, for
 * the `operator_arrive` effect to take it in, with the failed answer it takes
 * up again (`retry`). */
export let arriving = (row: Bundle, retry?: string): Bundle => {
  let came = arrivalOf(
    row.operator_request as { person: string; channel: string } & Comp,
    (row.created as { at?: string } | undefined)?.at,
  )
  return {
    entity: row.entity,
    ...came,
    operator_arrival: { ...came.operator_arrival, ...retry ? { retry } : {} },
  }
}

let at = (b: Bundle) => String((b.created as Comp | undefined)?.at ?? '')

/** Rows of several reads as one, newest first. An older request with an
 * arrival beside it is found by both, and is one row. */
export let newestFirst = (...rows: Bundle[][]): Bundle[] => {
  let held = new Map<string, Bundle>()
  for (let b of rows.flat()) {
    held.set(b.entity.eid, { ...held.get(b.entity.eid), ...b })
  }
  return [...held.values()].sort((a, b) => at(b).localeCompare(at(a)))
}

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
        line`.operator_arrival.session=${session}&.order=-created.at&.limit=1&.fields=${
          sub(ARRIVED)
        },created.at`,
      ),
    ]),
  )
  let asked = askedOf(row)
  return asked && { asked, at: at(row) }
}

/** The number a session's newest text came from, in its person's own words by
 * text or in their reply to one the Operator sent. */
export let lastTexted = async (
  g: Pick<Graph, 'read'>,
  session: string,
): Promise<string | undefined> => {
  let [row] = newestFirst(
    ...await Promise.all([
      g.read(
        line`.operator_request.session=${session}&.operator_request.channel=text,texted&.order=-created.at&.limit=1&.fields=operator_request,created.at`,
      ),
      g.read(
        line`.operator_arrival.session=${session}&.operator_arrival.channel=text,texted&.order=-created.at&.limit=1&.fields=operator_arrival,text,created.at`,
      ),
    ]),
  )
  let address = askedOf(row)?.address
  return address == null ? undefined : String(address)
}

/** Whether `row` is words `person` said themselves in their chat. */
export let ownTurn = (row: Bundle | undefined, person: string): boolean => {
  let asked = askedOf(row)
  return asked?.person == person && asked?.channel == 'chat'
}
