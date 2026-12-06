/**
 * What a person must do before something works, as a small card: a raised
 * `details` whose `Head` says how many steps are left and opens the `List`
 * of them. Each `Step` is a row that opens in place: its `Mark` (a logo),
 * its `Text` holding its `Name` (what to do) over what it holds up
 * (`Unblocks`), and how it stands (a `State`); open, its `Detail` holds the asker's `Directions` under a
 * `Label` and a `Button` to the page it is done on. Opening one step
 * shuts the others (their shared `name`).
 *
 * `Setup-corner` pins it at the window's foot, at its right above the Dock's
 * launcher, a card wide. It is shut as a line and grows upward as it opens;
 * only its list scrolls once it is taller than the window allows.
 *
 * Whether it and each step start open is the caller's (`open`), so an
 * address can name either.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import { Badge } from './Badge.ts'
import { Button } from './Button.ts'
import { Logo } from './Logo.ts'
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
    | 'Unblocks'
    | 'Detail'
    | 'Label'
    | 'Directions',
    Part
  > = block(tagged(Surface.Raised, 'details'), 'Setup', {
    Head: 'summary',
    Title: 'span',
    Count: Badge,
    List: 'ol',
    Item: 'li',
    Step: 'details',
    Line: 'summary',
    Mark: Logo.Mark,
    Text: 'span',
    Name: 'span',
    Unblocks: 'span',
    Detail: 'div',
    Label: 'h4',
    Directions: 'div',
  })

/** What it is, in a line. */
export let description =
  'What a person must do before something works: a small card of steps, each opening to what to do and where.'

/** A terminal lays the card and its steps out in the flow. */
export let sheet = (c: Colors): Sheet => ({
  Setup: { col: true, gap: true },
  Setup_Head: { row: true, spaced: true, bold: true },
  Setup_List: { col: true, gap: true },
  Setup_Line: { row: true, spaced: true },
  Setup_Unblocks: { fg: c.muted },
  Setup_Detail: { col: true, gap: true },
  Setup_Label: { fg: c.muted },
})

// One step as a caller draws it, open or not.
let step = (
  name: string,
  unblocks: string,
  state: [string, string],
  open: boolean,
  directions?: string[],
) =>
  h(
    Setup.Item,
    { key: name },
    h(
      Setup.Step,
      { name: 'setup-specimen', open },
      h(
        Setup.Line,
        null,
        h(Setup.Mark, {}),
        h(
          Setup.Text,
          null,
          h(Setup.Name, null, name),
          h(Setup.Unblocks, null, unblocks),
        ),
        h(State, { mod: state[0] }, state[1]),
      ),
      h(
        Setup.Detail,
        null,
        directions
          ? h(
            Setup.Directions,
            null,
            h(Setup.Label, null, 'Directions from whoever asked'),
            directions.map((p) => h('p', { key: p }, p)),
          )
          : null,
        h(Button, { mod: 'go', href: '#' }, 'Open'),
      ),
    ),
  )

let still = { position: 'relative', inset: 'auto' } as const

let card = (
  open: boolean,
  steps: ReturnType<typeof step>[],
  mod?: string,
) =>
  h(
    Setup,
    { open, mod, style: still },
    h(
      Setup.Head,
      null,
      h(Setup.Title, null, 'Finish setting up'),
      h(Setup.Count, null, String(steps.length)),
    ),
    h(Setup.List, null, steps),
  )

let stripe = (open: boolean) =>
  step('Connect Stripe', 'Holds up Give', ['caution', 'Not started'], open, [
    'Once Stripe’s form is done, apply for its nonprofit pricing.',
    'Attach both letters.',
  ])
let gmail = step('Reconnect Gmail', 'Holds up Mailbox', [
  'negative',
  'Refused by the service',
], false)

/** Shut, open with its steps shut, one step open with directions, one
 * step with none, and the corner's card held in the page's flow. */
export let specimens = (): Specimen[] => [
  ['Setup, shut', card(false, [stripe(false), gmail])],
  ['Setup-corner', card(true, [stripe(false), gmail], 'corner')],
  ['Setup, open', card(true, [stripe(false), gmail])],
  ['Setup, a step open', card(true, [stripe(true), gmail])],
  [
    'Setup, a step with no directions',
    card(true, [
      step('Connect Google Maps', 'Holds up Trips', [
        'caution',
        'Not connected',
      ], true),
    ]),
  ],
]
