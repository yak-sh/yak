/**
 * What a person must do before something works, as a small card of steps: a
 * raised `details` whose `Head` says how far they are (`Count`, "1 of 4")
 * and opens the `List` of them. Each step is one thing that can be completed
 * in isolation. A `Step` is a row that opens in place: its `Mark` (a logo)
 * level with the first line of its `Text`, which holds its `Name` (what to
 * do; a link to the step's own address where it has one, so a long press
 * copies or shares it) over a `Note` of how it stands (a `State`) and what it holds up or
 * waits on (`Unblocks`), two lines at most, and a chevron saying it opens;
 * open, its `Detail` holds the asker's `Directions`, inset under the name
 * and smaller, any `Records` to type in somewhere else (a domain's DNS
 * records, each a `Pairs` of type, name and value, the name and value each a
 * `Copy`), a `Button` to the page elsewhere where the step is done, and the
 * `Button` that does the step, inside the step's own pane. Opening one step
 * shuts the others (their shared `name`), and a step opens and shuts with a
 * short slide.
 *
 * A done step stays in the list, checked (`Item-done`, its `Mark` a `Check`)
 * and no longer opening, so the list reads as how far the person is; one
 * just done ticks (`Item-fresh`). A step waiting on another is muted
 * (`Item-waiting`). With every step done the card says so (`Setup-done`)
 * before it goes.
 *
 * `Setup-pane` is the steps alone, drawn as a `div` in a pane that holds
 * them (yaks.app's side-car, @yaks/ui `Sidecar`): no card round them and no
 * head, as the tab that opened the pane says how far the person is. Done,
 * its `Head` says so as a line.
 *
 * Whether it and each step start open is the caller's (`open`), so an
 * address can name either.
 *
 * @module
 */
import { DisclosureMark } from './DisclosureMark.ts'
import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part } from './el.ts'
import { Button } from './Button.ts'
import { Copy } from './Copy.ts'
import { Dot } from './Dot.ts'
import { Logo } from './Logo.ts'
import { Pairs } from './Pairs.ts'
import { State } from './State.ts'
import { Surface, tagged } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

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
    | 'Records',
    Part
  > = block(tagged(Surface.Raised, 'details'), 'Setup', {
    Head: DisclosureMark.Summary,
    Title: 'span',
    Count: 'span',
    List: 'ol',
    Item: 'li',
    Step: 'details',
    Line: DisclosureMark.Summary,
    Mark: Logo.Mark,
    Text: 'span',
    Name: 'span',
    Note: 'span',
    Unblocks: 'span',
    Detail: tagged(Surface.Well, 'div'),
    Directions: 'div',
    Records: 'div',
  })

/** The check a done step wears where its logo was, and the head of a card
 * whose steps are all done: the kit's checked `Dot`, a logo's size. */
export let Check = (): ReactNode =>
  h(Dot, { mod: ['check', 'positive'], className: 'Setup_Check' })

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
  link?: string,
): ReactNode => {
  let line = h(
    Setup.Line,
    how == 'done' ? { as: 'div' } : null,
    how == 'done' ? h(Check, null) : h(Setup.Mark, {}),
    h(
      Setup.Text,
      null,
      h(Setup.Name, how == 'done' ? null : { href: '#' }, name),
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
        link ? h(Button, { href: link }, 'Open support.stripe.com') : null,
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
      h(Setup.Count, null, `${done} of ${steps.length}`),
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
// Where Stripe takes a nonprofit's application.
let program = 'https://support.stripe.com/questions/nonprofit-pricing-program'

let waiting = (name: string, link?: string) =>
  step(
    name,
    'After Set up Stripe',
    ['info', 'Waiting', 'waiting'],
    false,
    'Mark done',
    undefined,
    false,
    undefined,
    link,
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
    false,
    undefined,
    program,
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
 * done; and the steps alone, as a side-car's pane holds them. */
export let specimens = (): Specimen[] => (group = 0, [
  ['Setup, shut', card(false, [stripe(), waiting('Turn on ACH Direct Debit')])],
  [
    'Setup, open on the step to do, the rest waiting',
    card(true, [
      stripe(),
      waiting('Turn on ACH Direct Debit'),
      waiting('Apply for nonprofit pricing', program),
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
    'Setup-pane',
    h(
      Setup,
      { as: 'div', mod: 'pane', 'data-group': group++ },
      h(Setup.List, null, [stripe('done'), ach(true), pricing(false), gmail]),
    ),
  ],
])
