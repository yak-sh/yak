/**
 * A card supplies its title, subtitle and actions together. Its body (or an
 * explicit empty state) keeps it visible. Frame paints a surface whose
 * contents define their own layout.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Surface } from './Surface.ts'
import { Button } from './Button.ts'
import { IconButton } from './IconButton.ts'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
import { block, type Part, type Props } from './el.ts'
import { withContents, withHeading } from './container.ts'
import { State } from './State.ts'
import type { Colors, Native, Specimen } from './theme.ts'

let tags = {
  Head: 'header',
  Heading: 'div',
  Name: 'div',
  Title: 'h2',
  Status: 'span',
  Sep: 'span',
  Actions: 'div',
  Sub: 'p',
}

type Parts =
  & Part
  & Record<
    keyof typeof tags | 'Frame' | 'Mark' | 'Link' | 'Form' | 'Action',
    Part
  >
let Frame: Parts = block(Surface, 'Card', {
  ...tags,
  Frame: 'section',
  Mark: 'span',
  Link: 'a',
  Form: 'form',
  Action: Button,
})
Frame.Head = withHeading(Frame.Head)

type Bar<T> = {
  title?: T
  titleAs?: string
  titleId?: string
  subtitle?: T
  mark?: T
  status?: T
  actions?: T
}

let present = <T>(value: T | undefined): value is T =>
  value != null && value !== false && value !== ''

// The same composition for a React tree and a host building DOM nodes.
let bar = <T, N>(
  part: (
    name: keyof typeof tags,
    props: Props,
    ...kids: (T | N | string | null)[]
  ) => N,
  { title, titleAs, titleId, subtitle, mark, status, actions }: Bar<T>,
  attrs: Props,
  titleClass?: string,
) => {
  let label = present(title)
    ? part('Title', {
      as: titleAs,
      id: titleId,
      className: titleClass,
    }, title)
    : null
  let state = present(status)
    ? part(
      'Status',
      {},
      label ? part('Sep', { 'aria-hidden': true }, '·') : null,
      status,
    )
    : null
  let name = label || state ? part('Name', {}, label, state) : null
  let sub = present(subtitle) ? part('Sub', { as: 'div' }, subtitle) : null
  return part(
    'Head',
    attrs,
    mark ?? null,
    name || sub ? part('Heading', {}, name, sub) : null,
    present(actions) ? part('Actions', {}, actions) : null,
  )
}

let split = (props: Props) => {
  let { title, titleAs, titleId, subtitle, mark, status, actions, ...rest } =
    props as Props & Bar<ReactNode>
  return {
    head: { title, titleAs, titleId, subtitle, mark, status, actions },
    rest,
  }
}

let TitleBar: Part = ({ titleClass, ...props }) => {
  let { head, rest } = split(props)
  return bar<ReactNode, ReactElement>(
    (name, attrs, ...kids) => h(Frame[name], attrs, ...kids),
    head,
    rest,
    titleClass as string | undefined,
  )
}

/** A title bar drawn directly into a document. */
export let drawTitleBar = <N>(
  draw: (tag: string, props: Props, ...kids: (N | string | null)[]) => N,
  props: Bar<N | string>,
): N =>
  bar<N | string, N>(
    (name, { as, className: _class, ...attrs }, ...kids) =>
      draw(String(as ?? tags[name]), {
        ...attrs,
        class: 'Card_' + name,
      }, ...kids),
    props,
    { 'data-yak-heading': '' },
  )

let Body = withContents(Frame)
let Panel: Part = ({ children, ...props }) => {
  let { head, rest } = split(props)
  let { title, subtitle, mark, status, actions } = head
  return [title, subtitle, mark, status, actions].some(present)
    ? h(Body, rest, h(TitleBar, head), children)
    : h(Body, { ...rest, children })
}

/** A card with an optional title bar. Pass Card.Action buttons in actions,
 * and empty for a fallback body (true for a standalone title bar). */
export let Card: Parts & { TitleBar: Part } = Object.assign(Panel, Frame, {
  TitleBar,
})

/** The title bar on its own, for callers composing it with a different body. */
export let heading = (
  title: ReactNode,
  { as, id, ...at }: Omit<Bar<ReactNode>, 'title' | 'titleAs' | 'titleId'> & {
    id?: string
    as?: string
  } = {},
): ReactElement => h(TitleBar, { ...at, title, titleAs: as, titleId: id })

export let description =
  'A wrapping title and subtitle beside actions, above related content.'

export let sheet = (c: Colors): Sheet => ({
  Card: { gap: true },
  Card_Frame: { bg: c.card },
  Card_Head: { row: true, spaced: true },
  Card_Heading: { grow: true },
  Card_Name: { row: true, spaced: true },
  Card_Title: { fg: c.heading, bold: true, grow: true, wrap: true },
  Card_Status: { row: true, spaced: true },
  Card_Sep: { fg: c.dim },
  Card_Actions: { spaced: true },
  Card_Sub: { fg: c.muted, spaced: true, wrap: true },
})

export let native = (c: Colors): Native => ({
  Card: { backgroundColor: c.card, borderRadius: 14, padding: 16, gap: 12 },
  Card_Frame: { backgroundColor: c.card, borderRadius: 14 },
  Card_Head: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  Card_Heading: { flex: 1, gap: 2 },
  Card_Name: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 8,
  },
  Card_Title: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: '600',
    color: c.heading,
  },
  Card_Status: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  Card_Sep: { color: c.dim },
  Card_Sub: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    fontSize: 14,
    color: c.muted,
  },
  Card_Actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginLeft: 'auto',
    gap: 8,
  },
})

let { Mark, Sub, Action } = Card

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
      h(Card, { mod: 'danger', title: 'Delete this item', empty: true }),
      h(Card, { mod: 'accent', title: 'Connect', empty: true }),
    ),
  ],
  [
    'Card with a mark, link, status, subtitle and form action',
    h(Card, {
      title: h(Card.Link, { href: '#' }, 'Weather API'),
      mark: h(Mark, { 'aria-hidden': true }, '☀'),
      status: h(State, { mod: 'positive' }, 'Connected'),
      subtitle: 'Forecasts for any place on Earth.',
      actions: h(Card.Form, {}, h(Action, { type: 'button' }, 'Disconnect')),
      empty: true,
    }),
  ],
  [
    'Card with only a hidden body',
    h(Card, {
      title: 'Voice call',
      actions: h(Action, { type: 'button' }, 'Mute'),
      empty: true,
    }, h('p', { hidden: true }, 'Allow the microphone.')),
  ],
  [
    'Card with a wrapping title and two actions',
    h(
      'div',
      { style: { maxWidth: '25rem' } },
      h(Card, {
        title: 'The November meeting minutes are ready to review',
        subtitle: [
          h(Card.Link, { key: 'space', href: '#' }, 'Village council'),
          'Yesterday',
        ],
        actions: [
          h(Action, { key: 'open', href: '#' }, 'Open'),
          h(Action, { key: 'dismiss', type: 'button' }, 'Dismiss'),
        ],
      }, 'The next meeting is on Friday.'),
    ),
  ],
  [
    'Card with text and icon actions',
    h(Card, {
      title: 'Updates',
      actions: [
        h(Action, { key: 'open', href: '#' }, 'Open'),
        h(IconButton, {
          key: 'more',
          as: Action,
          of: ellipsis,
          label: 'More',
        }),
      ],
      empty: true,
    }),
  ],
  [
    'Card with just a subtitle and an action',
    h(Card, {
      subtitle: 'Yesterday',
      actions: h(Action, { type: 'button' }, 'Dismiss'),
    }, 'Your changes were saved.'),
  ],
  [
    'Card-button, a mark above its name and blurb',
    h(
      'div',
      { style: { maxWidth: '18rem' } },
      h(Card, {
        mod: 'button',
        href: '#',
        title: 'Weather API',
        mark: h(Mark, { 'aria-hidden': true }, '☀'),
        empty: true,
      }, h(Sub, null, 'Forecasts for any place on Earth.')),
    ),
  ],
  [
    'Card-button with an account',
    h(Card, {
      mod: 'button',
      href: '#',
      title: 'Gmail',
      mark: h(Mark, { 'aria-hidden': true }, '✉'),
      status: h(State, { mod: 'positive' }, 'Connected'),
      subtitle: h('strong', null, 'office@example.org'),
    }, h(Sub, null, 'Ridge’s mailbox. Apps send and receive email as it.')),
  ],
  [
    'Card, a head too narrow for its status',
    h(
      'div',
      { style: { maxWidth: '13rem' } },
      h(Card, {
        empty: true,
        title: 'Gmail mailbox',
        mark: h(Mark, { 'aria-hidden': true }, '✉'),
        status: h(State, { mod: 'negative' }, 'Needs connecting'),
      }),
    ),
  ],
  [
    'Card, a title above start-aligned contents',
    h(
      Card,
      { style: { justifyItems: 'start' }, title: 'Invite a friend' },
      h(Button, { type: 'button' }, 'Copy link'),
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
