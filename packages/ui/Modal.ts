/** A dialog over the page, holding a card and a link back to what opened it. */
import type { Sheet } from './sheet.ts'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { block, type Part, type Props } from './el.ts'
import { Card } from './Card.ts'
import { Button } from './Button.ts'
import { Close, IconButton } from './IconButton.ts'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
import { layer } from './Layer.ts'
import { Surface, tagged } from './Surface.ts'
import type { Colors, Native, Specimen } from './theme.ts'

/** A dialog's frame, its card, and the backdrop that closes it. Under the
 * card's head, its `Main` pane holds what the dialog says, and `Actions`, a
 * small card floated at the pane's top right, what acts on all of it: the
 * head keeps only the title and what closes it. On a phone the actions run
 * across the top of the pane instead.
 *
 * A page with no script of its own opens one as a popover: the frame given
 * `as: 'div'` and `popover`, a button naming it in `popovertarget` opens it,
 * and its backdrop and close are buttons naming it with
 * `popovertargetaction: 'hide'`. Escape closes it as well. At a phone's width
 * it is a `Layer`, sliding up from the foot as it opens. */
type Parts = Record<
  'Body' | 'Backdrop' | 'Title' | 'Close' | 'Main' | 'Actions',
  Part
>
let Frame = block(layer('dialog'), 'Modal', {
  Body: Card,
  Backdrop: 'a',
  Title: Card.Title,
  Close: Card.Action,
  Main: 'div',
  Actions: tagged(Surface, 'aside'),
})

/** The title wraps in its own column. The caller supplies how Close acts,
 * or supplies its own Close among the actions. */
let Head = (
  { title, titleId, mark, status, leading, subtitle, actions, close, ...at }: {
    title: ReactNode
    titleId?: string
    mark?: ReactNode
    status?: ReactNode
    leading?: ReactNode
    subtitle?: ReactNode
    actions?: ReactNode
    close?: Props
  } & Omit<Props, 'title'>,
): ReactElement => {
  let closing = close && h(Close, { as: Frame.Close, ...close })
  return h(Card.TitleBar, {
    ...at,
    className: ['Modal_Head', at.className].filter(Boolean).join(' '),
    title,
    titleId,
    titleClass: 'Modal_Title',
    mark: leading || mark ? h(Fragment, null, leading, mark) : null,
    status,
    subtitle,
    actions: actions || closing ? h(Fragment, null, actions, closing) : null,
  })
}

export let Modal: Part & Parts & { Head: typeof Head } = Object.assign(Frame, {
  Head,
})

export let description = 'A dialog holding one card above the page.'

export let sheet = (_c: Colors): Sheet => ({
  Modal: { col: true, gap: true },
  Modal_Backdrop: { hidden: true },
  Modal_Head: { row: true, spaced: true },
  Modal_Title: { bold: true },
  Modal_Main: { col: true, gap: true },
  Modal_Actions: { row: true, spaced: true },
})

/** A phone's own sheet holds the card and is dragged away, so it needs no
 * backdrop. */
export let native = (_c: Colors): Native => ({
  Modal: { padding: 16 },
  Modal_Backdrop: { display: 'none' },
  Modal_Main: { gap: 12 },
})

// The guide's dialog, opened and closed with no script by its popover.
let GUIDE = 'guide-modal'
let shut = { popovertarget: GUIDE, popovertargetaction: 'hide' }

export let specimens = (): Specimen[] => [
  [
    'Native dialog',
    h('dialog', {
      open: true,
      'aria-label': 'Confirm changes',
      style: { position: 'relative' },
    }, h('form', { method: 'dialog' }, h('button', {}, 'Done'))),
  ],
  [
    'Modal: press Open, then close it',
    h(
      'div',
      null,
      h(Button, { type: 'button', popovertarget: GUIDE }, 'Open'),
      h(
        Modal,
        { id: GUIDE, popover: 'auto', 'aria-label': 'Weather API' },
        h(Modal.Backdrop, {
          as: 'button',
          type: 'button',
          ...shut,
          'aria-label': 'Close',
          tabIndex: -1,
        }),
        h(
          Modal.Body,
          null,
          h(Modal.Head, {
            title: 'Weather API',
            mark: h(Card.Mark, { 'aria-hidden': true }, '☀'),
            close: shut,
          }),
          h(
            Modal.Main,
            null,
            h('p', null, 'Forecasts for your apps, connected with your key.'),
          ),
        ),
      ),
    ),
  ],
  [
    'Modal, Body, Backdrop',
    h(
      Modal,
      {
        open: true,
        style: { position: 'relative', height: 'auto' },
        'aria-label': 'Service details',
      },
      h(Modal.Backdrop, {
        href: '#',
        'aria-label': 'Close details',
        tabIndex: -1,
        style: { position: 'absolute' },
      }),
      h(
        Modal.Body,
        null,
        h(Modal.Head, {
          title: 'Weather API',
          mark: h(Card.Mark, { 'aria-hidden': true }, '☀'),
          actions: h(IconButton, {
            as: Card.Action,
            of: ellipsis,
            label: 'More',
          }),
          close: { href: '#' },
        }),
        h(
          Modal.Main,
          null,
          h(
            Modal.Actions,
            { 'aria-label': 'Actions' },
            h(Button, { href: '#' }, 'Disconnect'),
            h('a', { href: '#' }, 'Service homepage'),
          ),
          h(
            'p',
            null,
            'Forecasts for your apps, connected with your own API key.',
          ),
        ),
      ),
    ),
  ],
]
