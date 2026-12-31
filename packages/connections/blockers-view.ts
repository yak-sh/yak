/**
 * A space's blockers (./blockers.ts) as the side-car's Setup tab and pane on
 * its pages (@yaks/friends/sidecar-view): the tab says how far the person is ("1/4"),
 * and the pane opens on each step with what it holds up and how it stands. Done steps sit checked and shut at the
 * top, the next step that can be done opens by itself, and the steps waiting
 * on another sit shut below, saying what they wait on, so the person never
 * rereads the list to find their place. A step opens to why it is asked
 * (@yaks/ui `Reason`), the asker's directions, a link to the page outside yaks.app where it is done, and its
 * button, inside its own pane: a link to the page where it is done, or a
 * press that does it there (`NEED`). Each step's name is a link to its own
 * address, so a long press copies or shares it. With nothing left to
 * do there is no tab, unless the person just finished, when the pane says
 * the space is set up.
 *
 * The page draws an empty slot naming the space (`blockersSlot`), and the
 * browser fills the side-car's Setup tab and pane from the tab's page graph
 * as the rows come and move (./blockers-browser.ts), so a step done
 * anywhere is checked off at once. An address naming the pane open, or one
 * step in it (./blockers.ts `blockersPath`), opens it so: a link sent to
 * the person opens on what it is for.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { emailChoices } from '@yaks/domains/email-view'
import { Markdown } from '@yaks/markdown'
import { Button } from '@yaks/ui/Button'
import { Icon } from '@yaks/ui/Icon'
import { Reason } from '@yaks/ui/Reason'
import { Check, Setup } from '@yaks/ui/Setup'
import { pane, Sidecar } from '@yaks/ui/Sidecar'
import { State } from '@yaks/ui/State'
// @ts-types="@yaks/ui/lucide"
import listChecks from 'lucide/dist/esm/icons/list-checks.mjs'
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

/** The side-car's tab and pane the steps draw into. */
export let SETUP = 'setup'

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

// A link leaving yaks.app opens in a new tab.
let away = (href: string) =>
  /^https?:/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {}

// Its button: a link to where it is done, or a press doing it here.
let action = (b: Blocker): ReactNode =>
  b.href
    ? h(Button, { mod: 'go', href: b.href, ...away(b.href) }, b.go)
    : h(Button, { mod: 'go', type: 'button', [NEED]: b.request }, b.go)

// The page outside yaks.app a step is done on, named by its site; shown
// while it waits too, as reading it does not do the step.
let outside = (link: string): ReactNode =>
  h(
    Button,
    { href: link, ...away(link) },
    `Open ${URL.parse(link)?.host.replace(/^www\./, '') ?? link}`,
  )

let step = (
  b: Blocker,
  open: boolean,
  fresh: boolean,
  note?: Note,
): ReactNode => {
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
      // A step that opens is named by its own address, a link a long press
      // copies; a tap on it opens the step in place (./blockers-browser.ts).
      h(Setup.Name, done ? null : { href: b.address }, b.title),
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
        b.why?.length ? h(Reason, { of: b.why, access: b.access }) : null,
        b.directions
          ? h(Setup.Directions, null, h(Markdown, { source: b.directions }))
          : null,
        b.link ? outside(b.link) : null,
        waiting ? null : action(b),
        b.email?.length
          ? emailChoices({ name: b.domain!, email: b.email, note })
          : null,
      ),
    ),
  )
}

/** What came of a press, said where it was pressed. */
export type Note = { words: string; refused?: boolean }

/** What the pane shows besides its steps: the steps that turned done since
 * the person has been looking (`fresh`), and once the last of them did the
 * title of the space it says is set up (`finished`). */
export type Seen = {
  /** what came of a press on a domain's email choices, by domain */
  notes?: Record<string, Note>
  fresh?: ReadonlySet<string>
  finished?: string
}

/** How far the person is, as the Setup tab says it: done of all. */
export let setupCount = (
  all: Blocker[],
): { done: number; of: number } => ({
  done: all.filter((b) => b.state == 'done').length,
  of: all.length,
})

/**
 * The steps of `all` as the Setup pane holds them, or nothing when none is
 * left to do and the person did not just finish, `open` naming the step to
 * stand open (`true`, the next that can be done).
 */
export let blockersSteps = (
  all: Blocker[],
  open?: true | string,
  { fresh = new Set(), finished, notes = {} }: Seen = {},
): ReactNode => {
  let { done } = setupCount(all)
  let over = done == all.length
  if (!all.length || over && finished == undefined) return null
  let opening = open === true ? next(all)?.request : open
  return h(
    Fragment,
    null,
    h(Sidecar.Head, { title: 'Finish setting up' }),
    h(
      Setup,
      { as: 'div', mod: over ? ['pane', 'done'] : 'pane' },
      over
        ? h(
          Setup.Head,
          { as: 'div' },
          h(Check, null),
          h(Setup.Title, null, `${finished} is set up`),
        )
        : null,
      h(
        Setup.List,
        null,
        all.map((b) =>
          step(
            b,
            opening == b.request,
            fresh.has(b.request),
            notes[b.domain ?? ''],
          )
        ),
      ),
    ),
  )
}

/** The Setup tab, shut and hidden until there are steps to show. */
export let setupTab = (): ReactNode =>
  h(
    Sidecar.Item,
    {
      type: 'button',
      role: 'tab',
      hidden: true,
      'data-item': SETUP,
      'aria-selected': 'false',
      'aria-controls': pane(SETUP),
      'aria-label': 'Finish setting up',
      'data-tip': 'Finish setting up',
    },
    h(Sidecar.Face, null, h(Icon, { of: listChecks })),
    h(Sidecar.Of, null),
  )

/** The Setup pane, shut and empty until the steps come. */
export let setupPane = (): ReactNode =>
  h(Sidecar.Pane, {
    id: pane(SETUP),
    role: 'tabpanel',
    hidden: true,
    'aria-label': 'Finish setting up',
    'data-pane': SETUP,
  })

/** The empty slot a page holds for the steps of `view`'s space. */
export let blockersSlot = (view: BlockersView): ReactNode =>
  h('div', { [SLOT]: JSON.stringify(view), hidden: true })
