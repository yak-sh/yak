/**
 * What a person must do before something works: a raised `details` whose
 * `Head` says how far they are (`Count`, "1 of 4") and opens the `List` of
 * them. Each step is one thing that can be completed in isolation. A `Step` is
 * a row that opens in place: its `Mark` (a logo) level with the first line of
 * its `Text`, which holds its `Name` (what to do; a link to the step's own
 * address where it has one, so a long press copies or shares it) over a `Note`
 * of how it stands (a `State`) and what it holds up or waits on (`Unblocks`),
 * two lines at most, and a chevron saying it opens; open, its `Detail` holds
 * why it is asked (a `Reason`), the asker's `Directions`, inset under the
 * name and smaller, any `Records` to
 * type in somewhere else, a `Button` to the page elsewhere where the step is
 * done, and the `Button` that does the step, inside the step's own pane.
 * Opening one step shuts the others (their shared `name`), and a step opens and
 * shuts with a short slide.
 *
 * A done step stays in the list, checked (`Item-done`, its `Mark` a `Check`)
 * and no longer opening, so the list reads as how far the person is; one
 * just done ticks (`Item-fresh`). A step waiting on another is muted
 * (`Item-waiting`). With every step done the card says so (`Setup-done`)
 * before it goes.
 *
 * `Records` are the records a step asks a person to add elsewhere, such as a
 * domain's DNS records, one at a time. Each is a fold of its own: its `Line`
 * is a number, or a `Check` once found, beside its purpose. The first not found
 * is open, and opens to its `Fields`: its type, then its name and value, each
 * a `Copy`, with any `fix` as a `Notice`. The others are shut, and a found one
 * is shut and checked. Once every record is found, the `finishing` words sit
 * below them in a `Setup.Waiting` line.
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
import { createElement as h, type ReactNode, useId } from 'react'
import { block, type Part } from './el.ts'
import { Button } from './Button.ts'
import { Choices } from './Choices.ts'
import { Copy } from './Copy.ts'
import { Dot } from './Dot.ts'
import { Logo } from './Logo.ts'
import { Notice } from './Notice.ts'
import { Pairs } from './Pairs.ts'
import { Sidecar } from './Sidecar.ts'
import { facebook, Reason } from './Reason.ts'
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
    | 'Number'
    | 'Text'
    | 'Name'
    | 'Note'
    | 'Unblocks'
    | 'Detail'
    | 'Directions'
    | 'Records'
    | 'Fields'
    | 'Choice'
    | 'Waiting',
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
    Number: 'span',
    Text: 'span',
    Name: 'span',
    Note: 'span',
    Unblocks: 'span',
    Detail: tagged(Surface.Well, 'div'),
    Directions: 'div',
    Records: 'div',
    Fields: 'div',
    Choice: 'span',
    Waiting: 'div',
  })

/** The check a done step wears where its logo was, and the head of a card
 * whose steps are all done: the kit's checked `Dot`, a logo's size. */
export let Check = (): ReactNode =>
  h(Dot, { mod: ['check', 'positive'], className: 'Setup_Check' })

/** A record to type in somewhere else: what it is for, its type, name and
 * value, a `priority` for an MX, whether it has `found`, and a `fix` for a
 * mistake to put right first. Its name and value are copied apart, since a
 * registrar asks for them in separate boxes. Without a `purpose` its type and
 * name stand in for it. */
export type Entry = {
  purpose?: string
  type: string
  name: string
  value: string
  priority?: number
  found?: boolean
  fix?: string
}

// A record's fields: its type, then its name and value each to copy, each
// over the one before it, so a long value has the whole row beside its label.
// The fix, if any, is a notice beneath them.
let fields = (r: Entry): ReactNode =>
  h(
    Setup.Fields,
    null,
    h(
      Pairs,
      { mod: 'nested' },
      h(Pairs.Key, null, 'Type'),
      h(
        Pairs.Value,
        null,
        r.priority == null ? r.type : `${r.type} · priority ${r.priority}`,
      ),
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
    ),
    r.fix ? h(Notice, { mod: 'negative' }, r.fix) : null,
  )

// One record as a fold of its own: a number until it is found, then a check.
// It opens to its fields when it is the one to do; a found one is shut, and
// still opens to what it said.
let record = (r: Entry, i: number, open: boolean, group: string): ReactNode =>
  h(
    Setup.Item,
    { key: `${r.type} ${r.name} ${r.value}`, mod: r.found ? 'done' : null },
    h(
      Setup.Step,
      { name: group, open },
      h(
        Setup.Line,
        { mod: 'record' },
        r.found ? h(Check, null) : h(Setup.Number, null, String(i + 1)),
        h(
          Setup.Text,
          null,
          h(Setup.Name, null, r.purpose ?? `${r.type} ${r.name}`),
        ),
      ),
      fields(r),
    ),
  )

/** The records a step asks a person to add elsewhere, one at a time: the first
 * not found is open, found ones are checked and shut, and the rest are
 * numbered. Once every record is found, `finishing` says what comes next, in a
 * `Setup.Waiting` line below the list. */
export let Records = (
  { of, finishing }: { of: Entry[]; finishing?: ReactNode },
): ReactNode => {
  let group = useId()
  let open = of.findIndex((r) => !r.found)
  return h(
    Setup.Records,
    null,
    h(Setup.List, null, of.map((r, i) => record(r, i, i == open, group))),
    finishing && of.every((r) => r.found)
      ? h(Setup.Waiting, null, h(Setup.Note, null, finishing))
      : null,
  )
}

/** What it is, in a line. */
export let description =
  'What a person must do before something works: a small card of steps, each completable on its own, checked off as they are done.'

// A check and a number take one leading width, so the names beside them
// start in the same column.
let lead = 3

/** A terminal lays the card and its steps out in the flow. */
export let sheet = (c: Colors): Sheet => ({
  Setup: { col: true, gap: true },
  Setup_Head: { row: true, spaced: true, bold: true },
  Setup_Count: { fg: c.muted },
  Setup_List: { col: true, gap: true },
  Setup_Records: { col: true, gap: true },
  Setup_Line: { row: true, spaced: true },
  Setup_Check: { width: lead },
  Setup_Number: { fg: c.muted, width: lead },
  'Setup_Item-done': { fg: c.muted },
  'Setup_Item-waiting': { fg: c.muted },
  Setup_Unblocks: { fg: c.muted },
  Setup_Note: { row: true, spaced: true, fg: c.muted },
  Setup_Detail: { col: true, gap: true },
  Setup_Fields: { col: true, gap: true },
  Setup_Choice: { spaced: true },
  Setup_Waiting: { fg: c.muted },
})

/** How a specimen step stands: what it shows, and whether it is done or
 * waits. */
type Standing = [tone: string, words: string, how?: 'done' | 'waiting']

// Each specimen card's steps share a fold name of their own, so one card's
// open step does not shut another's: a card takes the next group once its
// steps are drawn.
let group = 0

// One step as a caller draws it, open or not. `body` (records, a question)
// sits in its pane after its directions; no `go` draws no button.
let step = (
  name: string,
  under: string,
  [tone, words, how]: Standing,
  open: boolean,
  go?: string,
  directions?: ReactNode[],
  fresh = false,
  body?: ReactNode,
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
        body ?? null,
        link ? h(Button, { href: link }, 'Open support.stripe.com') : null,
        how == 'waiting' || !go
          ? null
          : h(Button, { mod: 'go', href: '#' }, go),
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

// The records a domain's setup adds, as the specimens below show them.
let www: Entry = {
  purpose: 'Point www.oakstudio.com at yaks.app.',
  type: 'CNAME',
  name: 'www',
  value: 'origin.saas.yaks.app',
}
let mx: Entry = {
  purpose: 'Send oakstudio.com’s email through yaks.app.',
  type: 'MX',
  name: '@',
  value: 'mx.yaks.app',
  priority: 10,
}
let spf: Entry = {
  purpose: 'Let yaks.app send email for oakstudio.com.',
  type: 'TXT',
  name: '@',
  value: 'v=spf1 include:_spf.yaks.app include:_spf.google.com ~all',
  fix:
    'oakstudio.com already has an SPF record, and a domain can have only one. Add yaks.app to that record instead of adding this one.',
}

// The step that adds a domain's records, with its records in its pane. Once
// every record is found `finishing` says what comes next; with no `go` there
// is no button, as nothing is left to do.
let adding = (
  of: Entry[],
  {
    standing = ['caution', 'Not live yet'],
    go = 'Open GoDaddy',
    finishing,
  }: { standing?: Standing; go?: string; finishing?: string } = {},
) =>
  card(true, [
    step(
      'Add oakstudio.com’s DNS records',
      'Needed by Site',
      standing,
      true,
      go,
      go
        ? [
          'Sign in to GoDaddy and open Domain Portfolio, then oakstudio.com → DNS → Add New Record, once for each record.',
        ]
        : undefined,
      false,
      h(Records, { of, finishing }),
    ),
  ])

// A choice a form sends, as the flow's question draws it: its radio, then its
// words over its note, which wrap in the space beside the radio.
let choice = (name: string, text: string, note: string) =>
  h(
    Choices.Item,
    { key: text, as: 'label' },
    h('input', { type: 'radio', name }),
    h(
      Setup.Choice,
      null,
      h(Choices.Text, null, text),
      h(Choices.Note, null, note),
    ),
  )

// The flow's question on where email comes from: its choices, the recommended
// one noted.
let email = () => {
  let name = `setup-question-${group}`
  return h(
    Choices,
    null,
    h(
      Choices.List,
      {
        role: 'radiogroup',
        'aria-label': 'Should email come from oakstudio.com?',
      },
      choice(name, 'Yes, at oakstudio.com', 'Recommended'),
      choice(name, 'Not now', 'Set up email later'),
    ),
  )
}

// A domain to connect, whose button has the longest words a step carries.
let connect = () =>
  step(
    'Connect oakstudio.com',
    'Needed by Site',
    ['caution', 'Not live yet'],
    true,
    'Continue with the Operator',
    [
      'Still shows its current site. It goes to www.oakstudio.com only once its nameservers change.',
    ],
  )

// The steps alone as a side-car's pane `width` wide draws them, in its face and
// control sizes: 358px on a phone 390px wide, 24rem on a desktop.
let held = (width: string) =>
  h(
    Sidecar.Content,
    { style: { width, maxWidth: '100%' } },
    h(
      Setup,
      { as: 'div', mod: 'pane', 'data-group': group++ },
      h(Setup.List, null, [connect(), gmail]),
    ),
  )

/** Shut; open on the step to do now, the rest waiting on it; a step done
 * and the next open; a step just ticked; one with no directions; a domain's
 * records to add, in each state they can be in (none found, the first found,
 * one with a fix, all found and waiting); a question with choices; every step
 * done; and the steps alone, as a side-car's pane holds them, with a domain to
 * connect at a phone's width and a desktop's. */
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
    'Setup, a step saying why',
    card(true, [
      step(
        'Connect Facebook',
        'Needed by Grove Website',
        ['caution', 'Not connected'],
        true,
        'Connect',
        undefined,
        false,
        h(Reason, facebook),
      ),
    ]),
  ],
  ['Setup, a domain’s records to add', adding([www, mx])],
  [
    'Setup, a domain’s first record found and the second open',
    adding([{ ...www, found: true }, mx]),
  ],
  ['Setup, a record with a fix', adding([{ ...www, found: true }, spf])],
  [
    'Setup, a domain’s records all found and waiting',
    adding([{ ...www, found: true }, { ...mx, found: true }], {
      standing: ['info', 'Waiting'],
      go: '',
      finishing: 'We are finishing up. Nothing more to do.',
    }),
  ],
  [
    'Setup, a question with choices',
    card(true, [
      step(
        'Set up email for oakstudio.com',
        'Needed by Mailbox',
        ['caution', 'Not chosen'],
        true,
        'Continue',
        ['Should email come from oakstudio.com?'],
        false,
        email(),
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
  ['Setup-pane, a domain to connect on a phone', held('22.375rem')],
  ['Setup-pane, a domain to connect on a desktop', held('24rem')],
])
