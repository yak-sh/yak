/** A summary control and the panel it reveals. @module */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { Surface } from './Surface.ts'
import { Time } from './Time.ts'

/** A summary control and the panel it reveals, a raised surface. */
export let Popover:
  & Part
  & Record<'Trigger' | 'Count' | 'Line' | 'Time' | 'Body', Part> = block(
    'aside',
    'Popover',
    {
      Trigger: Button,
      Count: 'span',
      Line: 'p',
      Time: Time as Part,
      Body: Surface.Raised,
    },
  )
/** What this part presents. */
export let description = 'A summary control and the panel it reveals.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Popover: { col: true },
  Popover_Trigger: { row: true },
  Popover_Count: { fg: c.muted },
  Popover_Body: { col: true },
  Popover_Time: { fg: c.muted },
})
/** A complete example. */
export let specimens = (): Specimen[] => [
  [
    'Native popover',
    h(
      'div',
      {},
      h(
        'button',
        { type: 'button', popoverTarget: 'specimen-native-popover' },
        'Show details',
      ),
      h(
        'div',
        { id: 'specimen-native-popover', popover: 'auto' },
        'Nothing running',
      ),
    ),
  ],
  [
    'Popover with a scrollable body',
    h(
      Popover,
      null,
      h(
        Popover.Trigger,
        { type: 'button', popoverTarget: 'specimen-popover' },
        'Show activity',
      ),
      h(
        Popover.Body,
        { id: 'specimen-popover', popover: 'auto' },
        h(
          'div',
          { style: { maxBlockSize: '5rem', overflow: 'auto' } },
          [
            'Created a draft',
            'Edited the name',
            'Added a page',
            'Published the app',
          ]
            .map((line) => h('p', { key: line }, line)),
        ),
      ),
    ),
  ],
  [
    'Popover, variants',
    h(
      Popover,
      { mod: 'responsive', 'data-open': '' },
      h(Popover.Trigger, {}, 'Activity', h(Popover.Count, {}, '+2')),
      h(
        Popover.Body,
        {},
        h(
          Popover.Line,
          {},
          'Working · ',
          h(Popover.Time, {
            at: '2026-11-09T15:41:48Z',
            now: 1794238920000,
            timeZone: 'UTC',
            lasting: true,
          } as never),
        ),
      ),
    ),
  ],
  [
    'Popover',
    h(
      Popover,
      { 'data-open': '' },
      h(Popover.Trigger, { 'aria-expanded': 'true' }, 'Activity'),
      h(Popover.Body, {}, h(Popover.Line, {}, 'Nothing running')),
    ),
  ],
]
