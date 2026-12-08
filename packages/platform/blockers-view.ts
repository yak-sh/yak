/**
 * A space's blockers (./blockers.ts) as the card in the corner of its pages:
 * shut, a line saying how far the person is ("1 of 4"); open, each step with
 * what it holds up and how it stands. Done steps sit checked and shut at the
 * top, the next step that can be done opens by itself, and the steps waiting
 * on another sit shut below, saying what they wait on, so the person never
 * rereads the list to find their place. A step opens to the asker's
 * directions, any records to add elsewhere with their names and values to
 * copy, and its button, inside its own pane: a link to the page where
 * it is done, or a press that does it there (`NEED`). With nothing left to
 * do there is no card, unless the person just finished, when it says the
 * space is set up.
 *
 * The page draws an empty slot naming the space (`blockersSlot`), and the
 * browser fills it from the tab's page graph as the rows come and move
 * (./blockers-browser.ts), so a step done anywhere is checked off at once.
 * An address naming the card open, or one step in it (./blockers.ts
 * `blockersPath`), draws it so, and as a sheet in the middle of the page
 * (`Setup-sheet`) rather than the card in the corner: a link sent to the
 * person opens on what it is for. The sheet minimizes back into the corner
 * card, and the corner card expands into the sheet (`SIZE`).
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Markdown } from '@yaks/markdown'
import { Button } from '@yaks/ui/Button'
import { Check, Progress, Records, Resize, Setup } from '@yaks/ui/Setup'
import { State } from '@yaks/ui/State'
import type { Blocker, Standing } from './blockers.ts'

/** Which space's card a slot holds, by its eid, its address and its title,
 * and whose tab it is in. */
export type BlockersView = {
  space: string
  slug: string
  title?: string
  person: string
}

/** The slot's mark, carrying its view. */
export let SLOT = 'data-blockers'

/** The mark on a press that does its step there, naming the need. */
export let NEED = 'data-need'

/** The mark on what turns the card into the sheet (`sheet`) or back
 * (`corner`), naming the one it turns into. */
export let SIZE = 'data-size'

/** The name every step's fold shares, so opening one shuts the others. */
let STEPS = 'blocker-step'

let STATES: Record<Standing, [tone: string, words: string]> = {
  needed: ['caution', 'Not connected'],
  broken: ['negative', 'Refused by the service'],
  unstarted: ['caution', 'Not started'],
  unfinished: ['caution', 'Not finished'],
  reviewing: ['info', 'Waiting on review'],
  off: ['caution', 'Not turned on'],
  ungranted: ['caution', 'Not granted'],
  unpointed: ['caution', 'Not live yet'],
  unmarked: ['caution', 'Not done'],
  waiting: ['info', 'Waiting'],
  done: ['positive', 'Done'],
}

/** The id of a step's fold, which an address names it by. */
export let stepId = (request: string) => `blocker-${request}`

/** The step that opens by itself: the first that can be done now. */
export let next = (all: Blocker[]): Blocker | undefined =>
  all.find((b) => b.state != 'done' && b.state != 'waiting')

// Its button: a link to where it is done, leaving yaks.app in a new tab, or
// a press doing it here.
let action = (b: Blocker): ReactNode =>
  b.href
    ? h(Button, {
      mod: 'go',
      href: b.href,
      ...(/^https?:/.test(b.href)
        ? { target: '_blank', rel: 'noopener noreferrer' }
        : {}),
    }, b.go)
    : h(Button, { mod: 'go', type: 'button', [NEED]: b.request }, b.go)

let step = (b: Blocker, open: boolean, fresh: boolean): ReactNode => {
  let [tone, words] = STATES[b.state] ?? ['caution', b.state]
  let done = b.state == 'done'
  let waiting = b.state == 'waiting'
  let line = h(
    Setup.Line,
    done ? { as: 'div' } : null,
    done ? h(Check, null) : h(Setup.Mark, { src: b.logo }),
    h(
      Setup.Text,
      null,
      h(Setup.Name, null, b.title),
      h(
        Setup.Note,
        null,
        h(State, { mod: tone }, words),
        waiting && b.after?.length
          ? h(Setup.Unblocks, null, `After ${b.after.join(', ')}`)
          : b.unblocks.length
          ? h(Setup.Unblocks, null, `Needed by ${b.unblocks.join(', ')}`)
          : null,
      ),
    ),
  )
  let mods = [done && 'done', waiting && 'waiting', fresh && 'fresh']
    .filter((m): m is string => !!m)
  return h(
    Setup.Item,
    { key: b.request, mod: mods },
    done ? h(Setup.Step, { as: 'div', 'data-blocker': b.request }, line) : h(
      Setup.Step,
      {
        id: stepId(b.request),
        name: STEPS,
        open,
        'data-blocker': b.request,
      },
      line,
      h(
        Setup.Detail,
        null,
        b.directions
          ? h(Setup.Directions, null, h(Markdown, { source: b.directions }))
          : null,
        b.records?.length ? h(Records, { of: b.records }) : null,
        waiting ? null : action(b),
      ),
    ),
  )
}

/** What a card shows besides its steps: the steps that turned done since
 * the person has been looking (`fresh`), once the last of them did the
 * title of the space it says is set up (`finished`), and whether it stands
 * as the sheet in the middle of the page (`sheet`). */
export type Seen = {
  fresh?: ReadonlySet<string>
  finished?: string
  sheet?: boolean
}

/**
 * The card of `all`, or nothing when none is left to do and the person did
 * not just finish: open when `open` names it (`true`, opening the next step
 * that can be done) or one of its steps (that step's request).
 */
export let blockersCard = (
  all: Blocker[],
  open?: true | string,
  { fresh = new Set(), finished, sheet = false }: Seen = {},
): ReactNode => {
  let done = all.filter((b) => b.state == 'done').length
  let over = done == all.length
  if (!all.length || over && finished == undefined) return null
  let opening = open === true ? next(all)?.request : open
  let card = h(
    Setup,
    {
      key: 'card',
      mod: over
        ? [sheet ? 'sheet' : 'corner', 'done']
        : sheet
        ? 'sheet'
        : 'corner',
      open: sheet || !!open || over,
      'aria-label': 'Finish setting up',
      ...(sheet ? { role: 'dialog', 'aria-modal': true } : {}),
    },
    h(
      Setup.Head,
      null,
      over ? h(Check, null) : null,
      h(
        Setup.Title,
        null,
        over ? `${finished} is set up` : 'Finish setting up',
      ),
      sheet ? h(Progress, { done, of: all.length }) : null,
      h(Setup.Count, null, `${done} of ${all.length}`),
      over ? null : h(Resize, { sheet, [SIZE]: sheet ? 'corner' : 'sheet' }),
    ),
    h(
      Setup.List,
      null,
      all.map((b) => step(b, opening == b.request, fresh.has(b.request))),
    ),
  )
  return sheet
    ? [h(Setup.Backdrop, { key: 'backdrop', [SIZE]: 'corner' }), card]
    : card
}

/** The empty slot a page holds for the card of `view`'s space. */
export let blockersSlot = (view: BlockersView): ReactNode =>
  h('div', { [SLOT]: JSON.stringify(view) })
