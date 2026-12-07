/** Transient page-wide feedback for an action whose control has gone away. @module */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import { More } from './More.ts'
import { Surface } from './Surface.ts'
import type { Specimen } from './theme.ts'

/** Mount the empty live region in the page shell before adding messages. */
let Region = block('div', 'Toast', { Item: Surface.Raised })
export let Toast: Part & { Item: Part } = Object.assign(
  (props: Props) =>
    h(Region, {
      role: 'status',
      'aria-atomic': 'false',
      'aria-relevant': 'additions',
      ...props,
    }),
  { Item: Region.Item },
)

export let description =
  'A short confirmation that stays visible across a page change.'

export let sheet = (): Sheet => ({
  Toast: { col: true },
  Toast_Item: { wrap: true },
})

export let specimens = (): Specimen[] => [
  [
    'Page confirmation',
    h(Toast, { mod: 'inline' }, h(Toast.Item, null, 'Changes saved.')),
  ],
  [
    'Toast arriving: open to play it',
    h(
      More,
      null,
      h(More.Summary, null, 'Save'),
      h(
        More.Body,
        null,
        h(Toast, { mod: 'inline' }, h(Toast.Item, null, 'Changes saved.')),
      ),
    ),
  ],
]
