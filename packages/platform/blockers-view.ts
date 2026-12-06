/**
 * A space's blockers (./blockers.ts) as the card in the corner of its pages:
 * shut, a line saying how many steps are left; open, each step with what it
 * holds up and how it stands, opening to the asker's directions and the
 * button to the page where it is done. With nothing left there is no card.
 *
 * The page draws an empty slot naming the space (`blockersSlot`), and the
 * browser fills it from the tab's page graph as the rows come and move
 * (./blockers-browser.ts), so a step done anywhere leaves the card at once.
 * An address naming the card open, or one step in it (./blockers.ts
 * `blockersPath`), draws it so.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Markdown } from '@yaks/markdown'
import { Button } from '@yaks/ui/Button'
import { Setup } from '@yaks/ui/Setup'
import { State } from '@yaks/ui/State'
import type { Blocker, Standing } from './blockers.ts'

/** Which space's card a slot holds, by its eid and its address, and whose
 * tab it is in. */
export type BlockersView = { space: string; slug: string; person: string }

/** The slot's mark, carrying its view. */
export let SLOT = 'data-blockers'

/** The name every step's fold shares, so opening one shuts the others. */
let STEPS = 'blocker-step'

let STATES: Record<Standing, [tone: string, words: string]> = {
  needed: ['caution', 'Not connected'],
  broken: ['negative', 'Refused by the service'],
  unstarted: ['caution', 'Not started'],
  unfinished: ['caution', 'Not finished'],
  reviewing: ['info', 'Waiting on review'],
}

// What the step's button says it does.
let GO: Record<Blocker['of'], string> = {
  payments: 'Set up payments',
  connection: 'Connect',
}

/** The id of a step's fold, which an address names it by. */
export let stepId = (request: string) => `blocker-${request}`

let step = (b: Blocker, open: boolean): ReactNode => {
  let [tone, words] = STATES[b.state] ?? ['caution', b.state]
  return h(
    Setup.Item,
    { key: b.request },
    h(
      Setup.Step,
      {
        id: stepId(b.request),
        name: STEPS,
        open,
        'data-blocker': b.request,
      },
      h(
        Setup.Line,
        null,
        h(Setup.Mark, { src: b.logo }),
        h(
          Setup.Text,
          null,
          h(Setup.Name, null, b.title),
          b.unblocks.length
            ? h(Setup.Unblocks, null, `Needed by ${b.unblocks.join(', ')}`)
            : null,
        ),
        h(State, { mod: tone }, words),
      ),
      h(
        Setup.Detail,
        null,
        b.directions
          ? h(
            Setup.Directions,
            null,
            h(Setup.Label, null, 'Directions for this step'),
            h(Markdown, { source: b.directions }),
          )
          : null,
        h(Button, { mod: 'go', href: b.href }, GO[b.of]),
      ),
    ),
  )
}

/**
 * The card of `all`, or nothing when none is left: open when `open` names
 * it (`true`) or one of its steps (that step's request), which then opens
 * too.
 */
export let blockersCard = (
  all: Blocker[],
  open?: true | string,
): ReactNode =>
  all.length
    ? h(
      Setup,
      {
        mod: 'corner',
        open: !!open,
        'aria-label': 'Finish setting up',
      },
      h(
        Setup.Head,
        null,
        h(Setup.Title, null, 'Finish setting up'),
        h(
          Setup.Count,
          { 'aria-label': `${all.length} left` },
          String(all.length),
        ),
      ),
      h(
        Setup.List,
        null,
        all.map((b) => step(b, open == b.request)),
      ),
    )
    : null

/** The empty slot a page holds for the card of `view`'s space. */
export let blockersSlot = (view: BlockersView): ReactNode =>
  h('div', { [SLOT]: JSON.stringify(view) })
