import type { Sheet } from './sheet.ts'
import {
  createElement as h,
  type FunctionComponent,
  type ReactNode,
  useEffect,
} from 'react'
import { Button } from './Button.ts'
import { classes, el, type Props } from './el.ts'
import { tips } from './float.ts'
import { Icon, type IconProps } from './Icon.ts'
import { closeIcon, closeLabel } from './modal-head.ts'
import type { Colors, Native, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import plus from 'lucide/dist/esm/icons/plus.mjs'
// @ts-types="./lucide.d.ts"
import shut from 'lucide/dist/esm/icons/panel-right-close.mjs'
// @ts-types="./lucide.d.ts"
import unshut from 'lucide/dist/esm/icons/panel-right-open.mjs'
import { Badge } from './Badge.ts'
import { Dot } from './Dot.ts'

let Label = el('span', 'IconButton_Label')
let Mark = el('span', 'IconButton_Mark')

/** An icon control whose label also appears on hover and keyboard focus.
 * One that opens and closes a region (`aria-expanded`) can wear `closed`,
 * the glyph it shows while the region is closed, and `mark`, a summary of
 * what the region holds, over the button's corner while it is closed. */
export let IconButton: FunctionComponent<
  Props & {
    of: IconProps['of']
    label: string
    closed?: IconProps['of']
    mark?: ReactNode
  }
> = (
  { of, label, closed, mark, className, class: named, title: _title, ...props },
) => {
  useEffect(() => tips(), [])
  return h(
    Button,
    {
      ...props.href ? {} : { type: 'button' },
      ...props,
      className: classes(
        'IconButton',
        props.mod,
        [className, named].filter(Boolean).join(' '),
      ),
      'data-tip': label,
    },
    h(Icon, { of }),
    closed ? h(Icon, { of: closed, className: 'IconButton_Closed' }) : null,
    mark == null ? null : h(Mark, {}, mark),
    h(Label, {}, label),
  )
}

/** The X that closes a dialog, a pane or a menu, the same everywhere. The
 * caller says how it acts: an `href`, an `onClick`, or a script's attribute. */
export let Close: FunctionComponent<Props> = (props) =>
  h(IconButton, {
    ...props,
    ...closeLabel,
    of: closeIcon,
    label: closeLabel['aria-label'],
  })

export let description = 'An icon button with a label and tooltip.'

export let sheet = (_c: Colors): Sheet => ({})

/** A phone shows the glyph alone, as a browser does. */
export let native = (_c: Colors): Native => ({
  IconButton: { alignItems: 'center', justifyContent: 'center' },
  IconButton_Label: { display: 'none' },
  IconButton_Closed: { display: 'none' },
})

export let specimens = (): Specimen[] => [
  ['IconButton', h(IconButton, { of: plus, label: 'Add item' })],
  ['Close', h(Close, {})],
  [
    'Primary',
    h(IconButton, { of: plus, label: 'Add item', mod: 'go' }),
  ],
  [
    'Hover',
    h(IconButton, { of: plus, label: 'Add item', 'data-example': 'hover' }),
  ],
  [
    'Active',
    h(IconButton, { of: plus, label: 'Add item', 'data-example': 'active' }),
  ],
  [
    'Keyboard focus',
    h(IconButton, { of: plus, label: 'Add item', 'data-example': 'focus' }),
  ],
  [
    'Selected',
    h(IconButton, { of: plus, label: 'Add item', 'aria-pressed': 'true' }),
  ],
  ['Disabled', h(IconButton, { of: plus, label: 'Add item', disabled: true })],
  ['Saving', h(IconButton, { of: plus, label: 'Saving', 'aria-busy': 'true' })],
  ...[true, false].map((open): Specimen => [
    `A panel's toggle, ${open ? 'open' : 'closed'}`,
    h(IconButton, {
      of: shut,
      closed: unshut,
      label: open ? 'Hide the panel' : 'Show the panel',
      'aria-expanded': String(open),
    }),
  ]),
  [
    "A panel's toggle, closed, with what the panel holds",
    h(IconButton, {
      of: shut,
      closed: unshut,
      mark: h(Badge, null, '2'),
      label: 'Show the panel',
      'aria-expanded': 'false',
    }),
  ],
  [
    "A panel's toggle, closed, with a dot for work under way in the panel",
    h(IconButton, {
      of: shut,
      closed: unshut,
      mark: h(Dot, { mod: 'active' }),
      label: 'Show the panel, 1 running',
      'aria-expanded': 'false',
    }),
  ],
]
