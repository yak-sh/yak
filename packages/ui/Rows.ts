/**
 * A list of rows, one `Rows.Item` each, and a `Rows.More` saying what was
 * left out. A row of like things is a `Rows.Main`, a thing's `Rows.Name`
 * over the `Rows.Meta` that describes it, each on one line unless marked
 * `wrap`. `Rows.Status`
 * and `Rows.Actions` line up across the list. On a narrow list, actions sit
 * below the name unless marked `compact` for a menu or short control.
 * `Status-count` reserves space for a count even while empty, and
 * `Rows.Signal` holds one status icon beside the actions.
 * A count can drop its visible `Rows.Unit` on narrow lists. Give the
 * control its full label for screen readers.
 * Put longer content in `Rows.Detail` (`plain` for no inset).
 * A list of things to pick from holds its `Tile`s directly, each
 * pressed to pick it, the one picked `on`. `Rows-nested` hangs the list off
 * what it belongs to, indented under a rule. `Rows-quiet` is a list of what
 * is kept but no longer live (archived), muted, its links too. `Rows-held`
 * holds its place, as tall as a handful of rows, before its rows arrive, so
 * what loads into it moves nothing after it.
 * A list with no rows shows its `empty` content, if supplied. Otherwise it
 * takes no space, except when `held` reserves it for rows still loading.
 *
 * `Rows-ordered` is a list put in order by dragging its rows: a row that can
 * be picked up says so under the pointer, and the row a dragged one would
 * land before is marked `Rows_Item-before` (after the last,
 * `Rows_Item-after`). A row that opens in place is a `Rows.Line`, its
 * `Rows.Toggle` (a glyph, pressed to open and close it) beside what it says,
 * then, while open, a `Rows.Detail` beneath it.
 *
 * A row that opens its thing leads with the thing's `Rows.Mark` (its
 * picture) and names it with a `Rows.Open` inside its `Rows.Name`: the link's
 * target is the whole row, lit under the pointer, while what sits in its
 * `Rows.Actions` stays pressable on its own.
 *
 * `Item-split` puts an action beside the row's content; `Detail-inset`
 * spans both columns on a padded background. `Rows.Note` is a full-size
 * line below the rows, whether none are present or more were left out.
 *
 * @module
 */

import { toggle } from './DisclosureMark.ts'
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { withContents } from './container.ts'
import {
  block,
  type DrawBlock,
  drawBlock,
  type Part,
  type Props,
} from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Dot } from './Dot.ts'
import { Tile } from './Tile.ts'
import { Button } from './Button.ts'
import { Card } from './Card.ts'
import { ErrorNotice } from './ErrorNotice.ts'
import { Badge } from './Badge.ts'
import { Icon } from './Icon.ts'
import { Menu } from './Menu.ts'
// @ts-types="./lucide.d.ts"
import lock from 'lucide/dist/esm/icons/lock.mjs'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'

let tags = {
  Item: 'div',
  More: 'div',
  Note: 'p',
  Kind: 'div',
  Link: 'div',
  Line: 'div',
  Toggle: 'button',
  Detail: 'div',
  Main: 'div',
  Name: 'strong',
  Meta: 'span',
  Status: 'div',
  Unit: 'span',
  Signal: 'span',
  Actions: 'div',
  Mark: 'img',
  Open: 'a',
  Form: 'form',
}

let parts = block('div', 'Rows', tags)
parts.Toggle = toggle(parts.Toggle)
let list = withContents(parts)

/** A list of rows. */
export let Rows: Part & Record<keyof typeof tags, Part> = Object.assign(
  (props: Props) =>
    h(list, {
      empty: [props.mod].flat().includes('held') || undefined,
      ...props,
    }),
  parts,
)

/** The same parts for hosts building DOM nodes directly. */
export let drawRows: DrawBlock<keyof typeof tags> = drawBlock(
  'div',
  'Rows',
  tags,
  { Toggle: 'DisclosureMark' },
)

/** What it is, in a line. */
export let description = 'A list of rows, and what was left out.'

/** A nested list is indented; what was left out is muted. */
export let sheet = (c: Colors): Sheet => ({
  'Rows-nested': { indent: 2 },
  Rows_More: { fg: c.muted },
  Rows_Note: { fg: c.muted },
  Rows_Kind: { fg: c.muted },
  'Rows-ruled': { gap: true },
  'Rows-quiet': { fg: c.muted },
  Rows_Line: { row: true },
  Rows_Toggle: { fg: c.muted, width: 2 },
  Rows_Detail: { indent: 2 },
  Rows_Main: { spaced: true },
  Rows_Meta: { fg: c.muted, ellipsis: true },
  Rows_Signal: { fg: c.muted },
  Rows_Status: { fg: c.muted, spaced: true },
  Rows_Actions: { spaced: true },
  Rows_Name: { bold: true, ellipsis: true },
  'Rows_Detail-plain': { indent: 0 },
  Rows_Mark: { hidden: true },
})

/** The same rows on a native host, a name over what describes it. */
export let native = (c: Colors): Native => ({
  Rows: { gap: 12 },
  Rows_Item: { gap: 4 },
  Rows_Link: { gap: 2 },
  Rows_Name: {
    display: 'flex',
    fontSize: 16,
    fontWeight: '700',
    color: c.text,
  },
  Rows_Meta: { display: 'flex', fontSize: 14, color: c.muted },
})

let { Item, More } = Rows
let row = (id: string, title: string) =>
  h(
    Item,
    { key: id },
    h(
      Rows.Link,
      { href: '#' },
      h(Tile, {}, h(Tile.Id, {}, id), h(Tile.Title, {}, title)),
    ),
  )
let line = (open: boolean, id: string, title: string) =>
  h(
    Rows.Line,
    {},
    h(Rows.Toggle, {
      type: 'button',
      'aria-expanded': open,
      'aria-label': 'Details',
    }),
    h(Tile, {}, h(Tile.Id, {}, id), h(Tile.Title, {}, title)),
  )
let pick = () => {}
let choice = (title: string, sub: string, mod?: string, tone = 'positive') =>
  h(
    Tile,
    { mod, onClick: pick },
    h(Tile.Icon, { mod: tone }, h(Dot, { mod: ['check', tone] })),
    h(Tile.Title, {}, title),
    h(Tile.Sub, { mod: mod == 'dim' && 'negative' }, sub),
    h(Tile.End, {}, h(Tile.Count, {}, '3')),
  )

let person = (name: string, meta: string, ...actions: string[]) =>
  h(
    Item,
    { key: name },
    h(
      Rows.Main,
      {},
      h(Rows.Name, null, name),
      h(Rows.Meta, null, meta),
    ),
    actions.length > 0 &&
      h(
        Rows.Actions,
        {},
        actions.map((a) =>
          h(Rows.Form, { key: a }, h(Button, { type: 'button' }, a))
        ),
      ),
  )

// A thing's picture, as a square drawn from its first letter.
let picture = (letter: string, fill: string) =>
  'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${fill}"/><text x="32" y="43" font-family="system-ui,sans-serif" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`,
  )
let opens = (name: string, meta: string, fill: string, errors = 0) =>
  h(
    Item,
    { key: name },
    h(Rows.Mark, { src: picture(name[0], fill), alt: '' }),
    h(
      Rows.Main,
      {},
      h(Rows.Name, null, h(Rows.Open, { href: '#' }, name)),
      h(Rows.Meta, null, meta),
    ),
    h(
      Rows.Status,
      { mod: 'count' },
      errors
        ? h(
          Badge,
          { as: 'button', type: 'button', 'aria-label': `${errors} errors` },
          errors,
          h(Rows.Unit, null, ' errors'),
        )
        : null,
    ),
    h(
      Rows.Actions,
      { mod: 'compact' },
      h(
        Rows.Signal,
        { role: 'img', 'aria-label': 'Private', 'data-tip': 'Private' },
        h(Icon, { of: lock }),
      ),
      h(
        Menu.Fold,
        {},
        h(
          Menu.Summary,
          { mod: 'icon', 'aria-label': `More for ${name}`, 'data-tip': 'More' },
          h(Icon, { of: ellipsis }),
        ),
        h(
          Menu,
          { mod: ['below', 'end'] },
          h(Menu.Item, { as: 'a', href: '#' }, 'Edit data'),
        ),
      ),
    ),
  )

/** A list, one of people, one nested under it, and tiles to pick from. */
export let specimens = (): Specimen[] => [
  [
    'Rows, Item-split, Meta, Detail-inset, Note',
    h(
      Rows,
      {},
      h(
        Item,
        { as: 'article', mod: 'split' },
        h('div', {}, 'An item', h(Rows.Meta, { mod: 'line' }, 'Available')),
        h(Button, { type: 'button' }, 'Hide'),
        h(Rows.Detail, { mod: 'inset' }, 'More about this item.'),
      ),
      h(Rows.Note, {}, '2 more'),
    ),
  ],
  [
    'Rows, Item, Mark, Name, Open, Meta, Status, Actions-compact',
    h(
      Card,
      { title: 'Apps' },
      h(
        Rows,
        {},
        opens(
          'Recipes',
          'ada.yaks.app/recipes · changed 2 days ago',
          '#4f7a5a',
        ),
        opens(
          'Book club',
          'ada.yaks.app/books · changed 4 minutes ago by an agent',
          '#3f6b8a',
          2,
        ),
        opens(
          'The neighbourhood garden and community seed exchange',
          'ada.yaks.app/garden · changed 3 days ago',
          '#845b3c',
          12,
        ),
      ),
    ),
  ],
  [
    'Rows, Name-wrap, Meta-wrap, Detail-plain',
    h(
      Rows,
      {},
      h(
        Item,
        {},
        h(
          Rows.Main,
          null,
          h(
            Rows.Name,
            { mod: 'wrap' },
            'Community garden membership and seed exchange',
          ),
          h(
            Rows.Meta,
            { mod: 'wrap' },
            'Waiting for the nameservers to change at the registrar where the domain was bought.',
          ),
        ),
        h(
          Rows.Detail,
          { mod: 'plain' },
          'Membership includes seeds and access to the shared garden.',
        ),
      ),
    ),
  ],
  [
    'Rows, Item, More',
    h(
      Rows,
      {},
      row('T-1', 'first'),
      row('T-2', 'second'),
      h(More, {}, '48 more'),
    ),
  ],
  [
    'Rows, empty',
    h(Rows, {
      as: 'ul',
      empty: h(
        Rows.Note,
        null,
        'No invoices. Create an invoice to see it here.',
      ),
    }),
  ],
  [
    'Rows, Item, Main, Name, Meta, Actions',
    h(
      Card,
      {},
      h(
        Rows,
        {},
        person('Dana', 'dana@example.com · editor'),
        person('sam', 'sam@example.com · viewer', 'Resend', 'Take off'),
      ),
    ),
  ],
  [
    'Error beside a row action',
    h(
      Rows,
      { style: { inlineSize: '30rem', maxInlineSize: '100%' } },
      h(
        Item,
        { style: { minBlockSize: '5rem' } },
        h(Rows.Main, null, h(Rows.Name, { mod: 'line' }, 'Dana')),
        h(
          Rows.Actions,
          { mod: 'feedback' },
          h(Button, { type: 'button' }, 'Resend'),
          h(
            ErrorNotice.Slot,
            { mod: 'side' },
            h(
              ErrorNotice,
              null,
              'The invitation could not be sent. Try again.',
            ),
          ),
        ),
      ),
    ),
  ],
  [
    'Rows-ruled',
    h(
      Rows,
      { mod: 'ruled' },
      h(Item, {}, h(Rows.Kind, {}, 'task'), 'Inspect the model'),
      h(Item, {}, h(Rows.Kind, {}, 'session'), 'Working on the model'),
    ),
  ],
  ['Rows-nested', h(Rows, { mod: 'nested' }, row('C-3', 'a comment'))],
  ['Rows-quiet', h(Rows, { mod: 'quiet' }, row('I-4', 'an archived belief'))],
  [
    'Rows-held',
    h(
      Rows,
      { mod: 'held' },
      h(Rows.Note, null, 'Available for this space'),
      row('oakmeadow.com', '$10 first year'),
    ),
  ],
  [
    'Rows-ordered, Line, Detail, Item-before',
    h(
      Rows,
      { mod: 'ordered' },
      h(
        Item,
        { draggable: true },
        line(true, 'M-1', 'signal over noise'),
        h(
          Rows.Detail,
          {},
          'The words a person said, typed over where they stand.',
        ),
      ),
      h(
        Item,
        { draggable: true, mod: 'before' },
        line(false, 'M-2', 'the map'),
      ),
      h(Item, { draggable: true }, line(false, 'M-3', 'the one idea')),
    ),
  ],
  [
    'Rows-ordered, Item-after',
    h(
      Rows,
      { mod: 'ordered' },
      h(Item, { draggable: true }, 'First row'),
      h(Item, { draggable: true, mod: 'after' }, 'Last row'),
    ),
  ],
  [
    'Rows of tiles to pick from: Tile-on, Tile-hover, Tile-dim',
    h(
      Rows,
      {},
      choice('Picked', 'the one shown beside the list', 'on'),
      choice('Under the pointer', 'a terminal has none', 'hover'),
      choice('Not yet', 'needs the one before it', 'dim', 'caution'),
      choice('Another', 'waiting to be picked'),
    ),
  ],
]
