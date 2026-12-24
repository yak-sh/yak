/**
 * An index: groups of entries, each `Index.Group` a `Head` naming the group
 * and an `Item` per entry under it, every one a link. The entry or group
 * `Row` holds an entry beside its control or count. The entry or group
 * where you are wears `Item-on` or `Head-on`; `Item-hover` is the one under
 * the pointer. Nothing in it folds: an index shows every entry it is given.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** An index. */
export let Index: Part & Record<'Group' | 'Head' | 'Item' | 'Row', Part> =
  block(
    'nav',
    'Index',
    { Group: 'div', Head: 'a', Item: 'a', Row: 'div' },
  )

/** What it is, in a line. */
export let description = 'Groups of entries to jump to, where you are lit.'

/** Each head and entry a line of its own, the entries indented under their
 * head; where you are in the accent. */
export let sheet = (c: Colors): Sheet => ({
  Index_Head: { block: true, fg: c.heading },
  Index_Row: { row: true, spaced: true },
  'Index_Head-on': { fg: c.accent, bold: true },
  Index_Item: { block: true, indent: 2, fg: c.muted },
  'Index_Item-on': { fg: c.accent, bold: true },
  'Index_Item-hover': { fg: c.text },
})

let { Group, Head, Item, Row } = Index

/** Two groups, one entry where you are and one under the pointer. */
export let specimens = (): Specimen[] => [
  [
    'Index, Group, Head, Item, Row, Head-on, Item-on, Item-hover',
    h(
      Index,
      {},
      h(
        Group,
        {},
        h(Head, { href: '#task', mod: 'on' }, '@yaks/task'),
        h(Item, { href: '#blocked' }, 'blocked'),
        h(Item, { href: '#task', mod: 'on' }, 'task'),
      ),
      h(
        Group,
        {},
        h(Head, { href: '#doc' }, '@yaks/doc'),
        h(Row, {}, h(Item, { href: '#doc' }, 'A document'), '2'),
        h(Item, { href: '#doc', mod: 'hover' }, 'doc'),
      ),
    ),
  ],
]
