/**
 * What a person must do before something works, as a small card of steps: a
 * raised `details` whose `Head` says how far they are (`Count`, "1 of 4")
 * and opens the `List` of them. Each step is one thing that can be completed
 * in isolation. A `Step` is a row that opens in place: its `Mark` (a logo)
 * level with the first line of its `Text`, which holds its `Name` (what to
 * do) over a `Note` of how it stands (a `State`) and what it holds up or
 * waits on (`Unblocks`), two lines at most, and a chevron saying it opens;
 * open, its `Detail` holds the asker's `Directions`, inset under the name
 * and smaller, any `Records` to type in somewhere else (a domain's DNS
 * records, each a `Pairs` of type, name and value, the name and value each a
 * `Copy`), and the `Button` that does the step, inside the step's own pane. Opening one step
 * shuts the others (their shared `name`), and a step opens and shuts with a
 * short slide.
 *
 * A done step stays in the list, checked (`Item-done`, its `Mark` a `Check`)
 * and no longer opening, so the list reads as how far the person is; one
 * just done ticks (`Item-fresh`). A step waiting on another is muted
 * (`Item-waiting`). With every step done the card says so (`Setup-done`)
 * before it goes.
 *
 * `Setup-corner` pins it at the window's foot, at its right above the Dock's
 * launcher, a card wide. It is shut as a line and grows upward as it opens;
 * once taller than the window allows it scrolls, its head staying put.
 *
 * `Setup-sheet` stands it open in the middle of the page as a to-do sheet,
 * over a `Backdrop` dimming the page, its head carrying a bar of how far the
 * person is (`Progress`); on a phone it takes the screen, rising from the
 * foot. Its head shuts it no more: a press in the head (`Resize`) turns a
 * sheet back into the corner card and the corner card into the sheet, and
 * the card moves between the two places as it turns (a view transition).
 *
 * Whether it and each step start open is the caller's (`open`), so an
 * address can name either.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part, type Props } from './el.ts'
import { Button } from './Button.ts'
import { Copy } from './Copy.ts'
import { Dot } from './Dot.ts'
import { IconButton } from './IconButton.ts'
import { Logo } from './Logo.ts'
import { Meter } from './Meter.ts'
import { Pairs } from './Pairs.ts'
import { State } from './State.ts'
import { Surface, tagged } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import maximize from 'lucide/dist/esm/icons/maximize-2.mjs'
// @ts-types="./lucide.d.ts"
import minimize from 'lucide/dist/esm/icons/minimize-2.mjs'

/** The card, its head and the steps in it. */
export let Setup:
  & Part
  & Record<
    | 'Head'
    | 'Title'
    | 'Count'
    | 'List'
    | 'Item'
    | 'Step'
    | 'Line'
    | 'Mark'
    | 'Text'
    | 'Name'
    | 'Note'
    | 'Unblocks'
    | 'Detail'
    | 'Directions'
    | 'Records'
    | 'Backdrop',
    Part
  > = block(tagged(Surface.Raised, 'details'), 'Setup', {
    Head: 'summary',
    Title: 'span',
    Count: 'span',
    List: 'ol',
    Item: 'li',
    Step: 'details',
    Line: 'summary',
    Mark: Logo.Mark,
    Text: 'span',
    Name: 'span',
    Note: 'span',
    Unblocks: 'span',
    Detail: 'div',
    Directions: 'div',
    Records: 'div',
    Backdrop: 'div',
  })

/** The check a done step wears where its logo was, and the head of a card
 * whose steps are all done: the kit's checked `Dot`, a logo's size. */
export let Check = (): ReactNode =>
  h(Dot, { mod: ['check', 'positive'], className: 'Setup_Check' })

/** The press in a head turning the sheet back into the corner card
 * (`sheet`), or the corner card into the sheet. */
export let Resize = (
  { sheet, ...props }: Props & { sheet: boolean },
): ReactNode =>
  h(IconButton, {
    of: sheet ? minimize : maximize,
    label: sheet ? 'Minimize' : 'Expand',
    mod: 'quiet',
    className: 'Setup_Resize',
    ...props,
  })

/** How far the person is, `done` of `of` steps, as a bar. */
export let Progress = (
  { done, of }: { done: number; of: number },
): ReactNode =>
  h(Meter, {
    value: of ? done / of : 0,
    width: 8,
    className: 'Setup_Progress',
  })

/** A record to type in somewhere else: its type, name and value. */
export type Entry = { type: string; name: string; value: string }

/** The records a step asks a person to add elsewhere, each its type, and
 * its name and value to copy apart, since a form asks for them in separate
 * boxes. */
export let Records = ({ of }: { of: Entry[] }): ReactNode =>
  h(
    Setup.Records,
    null,
    of.map((r) =>
      h(
        Pairs,
        { key: `${r.type} ${r.name} ${r.value}` },
        h(Pairs.Key, null, 'Type'),
        h(Pairs.Value, null, r.type),
        h(Pairs.Key, null, 'Name'),
        h(
          Pairs.Value,
          null,
          h(Copy, { what: `the ${r.type} record’s name` }, r.name),
        ),
        h(Pairs.Key, null, 'Value'),
        h(
          Pairs.Value,
          null,
          h(Copy, { what: `the ${r.type} record’s value` }, r.value),
        ),
      )
    ),
  )

/** What it is, in a line.
export let description =
  'What a person must do before something works: a small card of steps, each completable on its own, checked off as they are done.'

/** A terminal lays the card and its steps out in the flow. */
export let sheet = (c: Colors): Sheet => ({
  Setup: { col: true, gap: true },
  Setup_Head: { row: true, spaced: true, bold: true },
  Setup_Count: { fg: c.muted },
  Setup_List: { col: true, gap: true },
  Setup_Records: { col: true, gap: true },
  Setup_Line: { row: true, spaced: true },
  'Setup_Item-done': { fg: c.muted },
  'Setup_Item-waiting': { fg: c.muted },
  Setup_Unblocks: { fg: c.muted },
  Setup_Note: { row: true, spaced: true, fg: c.muted },
  Setup_Detail: { col: true, gap: true },
})

/** How a specimen step stands: what it shows, and whether it is done or
 * waits. */
type Standing = [tone: string, words: string, how?: 'done' | 'waiting']

// Each specimen card's steps share a fold name of their own, so one card's
// open step does not shut another's: a card takes the next group once its
// steps are drawn.
let group = 0

// One step as a caller draws it, open or not.
let step = (
  name: string,
  under: string,
  [tone, words, how]: Standing,
  open: boolean,
  go: string,
  directions?: ReactNode[],
  fresh = false,
  records?: Entry[],
): ReactNode => {
  let line = h(
    Setup.Line,
    how == 'done' ? { as: 'div' } : null,
    how == 'done' ? h(Check, null) : h(Setup.Mark, {}),
    h(
      Setup.Text,
      null,
      h(Setup.Name, null, name),
      h(
        Setup.Note,
        null,
        h(State, { mod: tone }, words),
        under ? h(Setup.Unblocks, null, under) : null,
      ),
    ),
  )
  return h(
    Setup.Item,
    { key: name, mod: [how, fresh && 'fresh'].filter(Boolean) as string[] },
    how == 'done' ? h(Setup.Step, { as: 'div' }, line) : h(
      Setup.Step,
      { name: `setup-specimen-${group}`, open },
      line,
      h(
        Setup.Detail,
        null,
        directions
          ? h(
            Setup.Directions,
            null,
            directions.map((p, i) => h('p', { key: i }, p)),
          )
          : null,
        records ? h(Records, { of: records }) : null,
        how == 'waiting' ? null : h(Button, { mod: 'go', href: '#' }, go),
      ),
    ),
  )
}

// A specimen stands in the page's flow, and moves nowhere.
let still = {
  position: 'relative',
  inset: 'auto',
  viewTransitionName: 'none',
} as const

let card = (
  open: boolean,
  steps: ReactNode[],
  { done = 0, mod, title = 'Finish setting up' }: {
    done?: number
    mod?: string
    title?: string
  } = {},
) =>
  h(
    Setup,
    { open, mod, style: still, 'data-group': group++ },
    h(
      Setup.Head,
      null,
      mod == 'done' ? h(Check, null) : null,
      h(Setup.Title, null, title),
      mod == 'sheet' ? h(Progress, { done, of: steps.length }) : null,
      h(Setup.Count, null, `${done} of ${steps.length}`),
      mod == 'sheet' || mod == 'corner'
        ? h(Resize, { sheet: mod == 'sheet' })
        : null,
    ),
    h(Setup.List, null, steps),
  )

let stripe = (how?: 'done', fresh = false) =>
  step(
    'Set up Stripe',
    'Needed by Give',
    how ? ['positive', 'Done', 'done'] : ['caution', 'Not started'],
    !how,
    'Set up payments',
    ['Stripe asks for the church’s details and a representative’s ID.'],
    fresh,
  )
let ach = (open: boolean) =>
  step(
    'Turn on ACH Direct Debit',
    'Needed by Give',
    ['caution', 'Not turned on'],
    open,
    'Open payment methods',
    ['Sign in to the church’s Stripe account first.'],
  )
let waiting = (name: string) =>
  step(
    name,
    'After Set up Stripe',
    ['info', 'Waiting', 'waiting'],
    false,
    'Mark done',
  )
let pricing = (open: boolean) =>
  step(
    'Apply for nonprofit pricing',
    'Needed by Give',
    ['caution', 'Not done'],
    open,
    'Mark done',
    [
      'Name the group exemption GEN 6283 and the EIN 38-2339011.',
      'Attach both letters.',
    ],
  )
let gmail = step(
  'Reconnect Gmail',
  'Needed by Mailbox',
  [
    'negative',
    'Refused by the service',
  ],
  false,
  'Reconnect',
)

/** Shut; open on the step to do now, the rest waiting on it; a step done
 * and the next open; a step just ticked; one with no directions; every step
 * done; and the corner's card and the sheet, over its backdrop, held in
 * the page's flow. */
export let specimens = (): Specimen[] => (group = 0, [
  ['Setup, shut', card(false, [stripe(), waiting('Turn on ACH Direct Debit')])],
  [
    'Setup, open on the step to do, the rest waiting',
    card(true, [
      stripe(),
      waiting('Turn on ACH Direct Debit'),
      waiting('Apply for nonprofit pricing'),
    ]),
  ],
  [
    'Setup, a step done and the next open',
    card(true, [stripe('done'), ach(true), pricing(false), gmail], {
      done: 1,
    }),
  ],
  [
    'Setup, a step just ticked',
    card(true, [stripe('done', true), ach(false), pricing(true)], { done: 1 }),
  ],
  [
    'Setup, a step with no directions',
    card(true, [
      step(
        'Connect Google Maps',
        'Needed by Trips',
        [
          'caution',
          'Not connected',
        ],
        true,
        'Connect',
      ),
    ]),
  ],
  [
    'Setup, a domain’s records to add',
    card(true, [
      step(
        'Add oakstudio.com’s DNS records',
        'Needed by Site',
        ['caution', 'Not live yet'],
        true,
        'Open GoDaddy',
        [
          'Still waiting: Cloudflare has not seen the record point here yet.',
          'Sign in to GoDaddy and open Domain Portfolio, then oakstudio.com → DNS → Add New Record, once for each record.',
        ],
        false,
        [
          { type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' },
          {
            type: 'TXT',
            name: '_cf-custom-hostname.www',
            value: 'ownership-token-from-cloudflare',
          },
        ],
      ),
    ]),
  ],
  [
    'Setup-done',
    card(true, [stripe('done')], {
      done: 1,
      mod: 'done',
      title: 'Grove is set up',
    }),
  ],
  [
    'Setup-corner',
    card(true, [stripe('done'), ach(true), pricing(false)], {
      done: 1,
      mod: 'corner',
    }),
  ],
  [
    'Setup-sheet',
    h(
      'div',
      { style: { position: 'relative', display: 'grid', padding: '2rem' } },
      h(Setup.Backdrop, { style: { position: 'absolute' } }),
      card(true, [stripe('done'), ach(true), pricing(false), gmail], {
        done: 1,
        mod: 'sheet',
      }),
    ),
  ],
])
