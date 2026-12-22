/**
 * Transient page-wide feedback for an action whose control has gone away.
 * `Toast` is the live region, and each `Toast.Item` a notice in it. A notice
 * that matters more says so: `Toast_Item-big` marks a moment,
 * `Toast_Item-gain` something come to the person, in `--rarity` where one is
 * set, `Toast_Item-special` a rare one, glowing a while, and
 * `Toast_Item-harm` that something went wrong. How long one stays is the
 * caller's.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import { More } from './More.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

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

export let sheet = (c: Colors): Sheet => ({
  Toast: { col: true },
  Toast_Item: { wrap: true },
  'Toast_Item-big': { fg: c.accent, bold: true },
  'Toast_Item-gain': { fg: c.number },
  'Toast_Item-special': { fg: c.special, bold: true },
  'Toast_Item-harm': { fg: c.negative, bold: true },
})

let notice = (mod: string | undefined, words: string) =>
  h(Toast, { mod: 'inline' }, h(Toast.Item, { mod }, words))

export let specimens = (): Specimen[] => [
  [
    'Page confirmation',
    h(Toast, { mod: 'inline' }, h(Toast.Item, null, 'Changes saved.')),
  ],
  ['A moment', notice('big', 'Level 5 reached.')],
  ['Something gained', notice('gain', 'Boar tusk ×2')],
  ['Something rare', notice('special', 'Legendary: Ember blade')],
  ['Harm', notice('harm', 'You fainted.')],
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
