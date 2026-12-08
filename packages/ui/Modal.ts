/** A dialog over the page, holding a card and a link back to what opened it. */
import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { block, type Part, type Props } from './el.ts'
import { Card } from './Card.ts'
import { Button } from './Button.ts'
import { Icon } from './Icon.ts'
import { layer } from './Layer.ts'
import { Surface, tagged } from './Surface.ts'
import {
  closeIcon,
  closeLabel,
  closeStyle,
  headStyle,
  iconStyle,
  titleStyle,
} from './modal-head.ts'
import type { Colors, Specimen } from './theme.ts'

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
  Head: 'header',
  Title: Card.Title,
  Close: Button,
  Main: 'div',
  Actions: tagged(Surface, 'aside'),
})
let Header = Frame.Head

/** The title wraps in its own column. The caller supplies how Close acts,
 * or no Close where what holds the head shuts it (a side-car's pane). */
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
  let closing = close && h(
    Frame.Close,
    {
      ...close.href ? {} : { type: 'button' },
      ...close,
      ...closeLabel,
      mod: 'quiet',
      style: closeStyle,
    },
    h(Icon, { of: closeIcon, style: iconStyle }),
  )
  return h(
    Header,
    { as: Card.Head, ...at, style: headStyle },
    h(
      Card.Name,
      null,
      leading,
      mark,
      h(Frame.Title, { id: titleId, style: titleStyle }, title),
      status &&
        h(Card.Status, null, h(Card.Sep, { 'aria-hidden': true }, '·'), status),
      subtitle,
      actions && h(Card.Actions, null, actions),
    ),
    closing,
  )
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
          h(Modal.Head, { title: 'Weather API', close: shut }),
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
        h(Modal.Head, { title: 'Weather API', close: { href: '#' } }),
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
