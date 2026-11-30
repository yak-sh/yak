import type { Sheet } from '@yaks/tui/theme'
import { createElement as h, type FunctionComponent, useEffect } from 'react'
import { Button } from './Button.ts'
import { el, type Props } from './el.ts'
import { tips } from './float.ts'
import { Icon, type IconProps } from './Icon.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import plus from 'lucide/dist/esm/icons/plus.mjs'

let Press = el(Button, 'IconButton')
let Label = el('span', 'IconButton_Label')

/** An icon control whose label also appears on hover and keyboard focus. */
export let IconButton: FunctionComponent<
  Props & { of: IconProps['of']; label: string }
> = ({ of, label, ...props }) => {
  useEffect(() => tips(), [])
  return h(
    Press,
    { type: 'button', ...props, 'data-tip': label },
    h(Icon, { of }),
    h(Label, {}, label),
  )
}

export let description = 'An icon button with a label and tooltip.'

export let sheet = (_c: Colors): Sheet => ({})

export let specimens = (): Specimen[] => [
  ['IconButton', h(IconButton, { of: plus, label: 'Add item' })],
]
