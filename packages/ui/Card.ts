/**
 * A card: one surface holding related things, flat on the page, what it
 * holds a gap apart. Its `Head`, where it has one, runs across its top and
 * is ruled off under it: a `Mark` (a picture of what it is), the `Title`,
 * how it stands (a `State`), then its `Actions`, pushed to the far side. A
 * `Sub` under the head says what the card is, in a line. Rows in a card run
 * to its edges. `Frame` paints a surface whose contents define its layout.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Surface } from './Surface.ts'
import { Button } from './Button.ts'
import { block, type Part } from './el.ts'
import { withContents, withHeading } from './container.ts'
import { State } from './State.ts'
import type { Colors, Native, Specimen } from './theme.ts'

let Frame:
  & Part
  & Record<
    | 'Head'
    | 'Frame'
    | 'Name'
    | 'Mark'
    | 'Title'
    | 'Status'
    | 'Sep'
    | 'Link'
    | 'Form'
    | 'Actions'
    | 'Sub',
    Part
  > = block(Surface, 'Card', {
    Frame: 'section',
    Head: 'header',
    Name: 'div',
    Mark: 'span',
    Title: 'h2',
    Status: 'span',
    Sep: 'span',
    Link: 'a',
    Form: 'form',
    Actions: 'div',
    Sub: 'p',
  })

Frame.Head = withHeading(Frame.Head)

let Body = withContents(Frame)
let Panel: Part = ({ title, actions, children, ...props }) =>
  title == null && actions == null ? h(Body, { ...props, children }) : h(
    Body,
    props,
    heading(title as ReactNode, { actions: actions as ReactNode }),
    children,
  )

/** A card with an optional title and actions. The body or its empty state
 * makes the card visible. */
export let Card:
  & Part
  & Record<
    | 'Head'
    | 'Frame'
    | 'Name'
    | 'Mark'
    | 'Title'
    | 'Status'
    | 'Sep'
    | 'Link'
    | 'Actions'
    | 'Form'
    | 'Sub',
    Part
  > = Object.assign(Panel, Frame)

/** A card's heading, with its mark and status beside the title. */
export let heading = (
  title: ReactNode,
  at: {
    mark?: ReactNode
    status?: ReactNode
    actions?: ReactNode
    id?: string
    as?: string
  } = {},
): ReactElement =>
  h(
    Card.Head,
    null,
    h(
      Frame.Name,
      null,
      at.mark,
      h(Card.Title, { id: at.id, as: at.as }, title),
      at.status
        ? h(
          Frame.Status,
          null,
          h(Frame.Sep, { 'aria-hidden': true }, '·'),
          at.status,
        )
        : null,
    ),
    at.actions ? h(Card.Actions, null, at.actions) : null,
  )

/** What it is, in a line. */
export let description =
  'One surface holding related things, its head ruled off across the top.'

/** A card is a block a blank line apart from the next; its head is one
 * line, the title in the heading's ink. */
export let sheet = (c: Colors): Sheet => ({
  Card: { gap: true },
  Card_Frame: { bg: c.card },
  Card_Head: { row: true, spaced: true },
  Card_Name: { row: true, spaced: true },
  Card_Title: { fg: c.heading, bold: true },
  Card_Status: { row: true, spaced: true },
  Card_Sep: { fg: c.dim },
  Card_Actions: { spaced: true },
  Card_Sub: { fg: c.muted },
})

/** A card on a phone is a raised surface, its corners rounded, its head
 * one row with the title at one end and the actions at the other. */
export let native = (c: Colors): Native => ({
  Card: { backgroundColor: c.card, borderRadius: 14, padding: 16, gap: 12 },
  Card_Frame: { backgroundColor: c.card, borderRadius: 14 },
  Card_Head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  Card_Name: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  Card_Title: { fontSize: 20, fontWeight: '600', color: c.heading },
  Card_Status: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  Card_Sep: { color: c.dim },
  Card_Sub: { fontSize: 14, color: c.muted },
  Card_Actions: { flexDirection: 'row', marginLeft: 'auto', gap: 8 },
})

let { Mark, Title, Sub } = Card

/** A card with all its head holds, and one with no head at all. */
export let specimens = (): Specimen[] => [
  [
    'Card.Frame',
    h(Card.Frame, { href: '#', mod: 'link' }, 'Open a collection'),
  ],
  [
    'Card, variants',
    h(
      'div',
      {},
      h(Card, { mod: 'danger' }, h(Card.Title, {}, 'Delete this item')),
      h(Card, { mod: 'accent' }, h(Card.Title, {}, 'Connect')),
    ),
  ],
  [
    'Card, Head, Mark, Title, Link, Actions, Form, Sub',
    h(
      Card,
      {},
      heading(h(Card.Link, { href: '#' }, 'Weather API'), {
        mark: h(Mark, { 'aria-hidden': true }, '☀'),
        status: h(State, { mod: 'positive' }, 'Connected'),
        actions: h(Card.Form, {}, h(Button, { type: 'button' }, 'Disconnect')),
      }),
      h(Sub, {}, 'Forecasts for any place on Earth.'),
    ),
  ],
  [
    'Card-button, Head, Sub: a connection, its account and whose',
    h(
      Card,
      { mod: 'button', href: '#' },
      heading('Gmail', {
        mark: h(Mark, { 'aria-hidden': true }, '✉'),
        status: h(State, { mod: 'positive' }, 'Connected'),
      }),
      h(Sub, null, h('strong', null, 'office@example.org'), ' · Grove’s'),
      h(Sub, null, 'Grove’s mailbox: apps send and receive email as it.'),
    ),
  ],
  [
    'Card, a head too narrow for its status',
    h(
      'div',
      { style: { maxWidth: '13rem' } },
      h(
        Card,
        { empty: true },
        heading('Gmail mailbox', {
          mark: h(Mark, { 'aria-hidden': true }, '✉'),
          status: h(State, { mod: 'negative' }, 'Needs connecting'),
        }),
      ),
    ),
  ],
  [
    'Card, a title above start-aligned contents',
    h(
      Card,
      { style: { justifyItems: 'start' } },
      heading('Invite a friend'),
      h(Button, { type: 'button' }, 'Copy link'),
    ),
  ],
  [
    'Card-button',
    h(
      Card,
      { mod: 'button', href: '#' },
      h(Mark, { 'aria-hidden': true }, '☀'),
      h(Title, null, 'Weather API'),
      h(Sub, null, 'Forecasts for any place on Earth.'),
    ),
  ],
  [
    'Card',
    h(Card, {}, h('p', null, 'What a card holds, a gap from what follows.')),
  ],
  [
    'Card, empty body and visible sibling',
    h(
      'div',
      null,
      h(Card, { title: 'Helpers' }),
      h(Card, { title: 'Contact' }, h(Sub, null, 'Email or call.')),
    ),
  ],
  [
    'Card, empty state',
    h(Card, {
      title: 'Helpers',
      empty: h(Sub, null, 'Ask your Operator to start a helper.'),
    }),
  ],
]
