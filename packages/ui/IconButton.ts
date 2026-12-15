import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent, useEffect } from 'react'
import { Button } from './Button.ts'
import { classes, el, type Props } from './el.ts'
import { tips } from './float.ts'
import { Icon, type IconProps } from './Icon.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import plus from 'lucide/dist/esm/icons/plus.mjs'

let Label = el('span', 'IconButton_Label')

/** An icon control whose label also appears on hover and keyboard focus. */
export let IconButton: FunctionComponent<
  Props & { of: IconProps['of']; label: string }
> = ({ of, label, className, class: named, title: _title, ...props }) => {
  useEffect(() => tips(), [])
  return h(
    Button,
    {
      type: 'button',
      ...props,
      className: classes(
        'IconButton',
        props.mod,
        [className, named].filter(Boolean).join(' '),
      ),
      'data-tip': label,
    },
    h(Icon, { of }),
    h(Label, {}, label),
  )
}

export let description = 'An icon button with a label and tooltip.'

export let sheet = (_c: Colors): Sheet => ({})

export let specimens = (): Specimen[] => [
  ['IconButton', h(IconButton, { of: plus, label: 'Add item' })],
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
]
