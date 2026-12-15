/** An embedded page with its address and a choice of views. @module */
import type { Sheet } from './sheet.ts'
import { Body } from './Body.ts'
import { Check } from './Check.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** An embedded page with its address and a choice of views. */
export let Preview:
  & Part
  & Record<'Address' | 'Frame' | 'Choices' | 'Item' | 'Choice' | 'View', Part> =
    block(
      'section',
      'Preview',
      {
        Address: Body.Link,
        Frame: 'iframe',
        Choices: 'div',
        Item: 'div',
        Choice: Check,
        View: 'div',
      },
    )
/** What this part presents. */
export let description =
  'An embedded page with its address and a choice of views.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Preview: { col: true },
  Preview_Address: { fg: c.link },
  Preview_Frame: { hidden: true },
  // A terminal draws no frame, so it has no view to choose between.
  Preview_Choice: { hidden: true },
})
/** A complete example. */
export let specimens = (): Specimen[] => [
  [
    'Preview, variants',
    h(
      Preview,
      { mod: 'pane' },
      h(Preview.Frame, {
        mod: 'flat',
        title: 'Embedded page',
        srcdoc: '<p>A page.</p>',
        style: { height: '8rem' },
      }),
    ),
  ],
  ['Preview, desktop and phone', choices()],
  [
    'Preview',
    h(
      Preview,
      {},
      h(Preview.Address, { href: '#' }, 'example.com'),
      h(Preview.Frame, {
        title: 'Preview',
        srcdoc: '<p>A page preview.</p>',
        style: { height: '8rem' },
      }),
    ),
  ],
]

// A page at a desktop's width and a phone's, one shown at a time.
let choices = () =>
  h(
    Preview.Choices,
    { role: 'radiogroup', 'aria-label': 'Page width' },
    [['Desktop', 'desktop'], ['Phone', 'phone']].map(([title, width], i) =>
      h(
        Preview.Item,
        {},
        h(
          Preview.Choice,
          {},
          h(Check.Input, {
            type: 'radio',
            name: 'preview-specimen',
            value: width,
            checked: i == 0,
          }),
          title,
        ),
        h(
          Preview.View,
          {},
          h(Preview.Address, { href: '#' }, 'example.com'),
          h(Preview.Frame, {
            mod: width,
            title: `${title} view`,
            srcdoc: `<p>${title} view</p>`,
          }),
        ),
      )
    ),
  )
