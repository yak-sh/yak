/** A searchable overlay: paint only; its caller owns the query and choices. */
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import { Field } from './Field.ts'
import { Icon } from './Icon.ts'
import { Combobox } from './Combobox.ts'
import { Notice } from './Notice.ts'
import { Card } from './Card.ts'
import type { Colors, Specimen } from './theme.ts'
import type { Sheet } from './sheet.ts'
// @ts-types="./lucide.d.ts"
import glass from 'lucide/dist/esm/icons/search.mjs'
// @ts-types="./lucide.d.ts"
import away from 'lucide/dist/esm/icons/arrow-up-right.mjs'

/** A veil, query line, grouped choices and their feedback. `Search` holds a
 * searching `Combobox` and its `Notice` inside a card, as a dialog does. */
export let Palette:
  & Part
  & Record<
    'Box' | 'Line' | 'Search' | 'Page' | 'Head' | 'Hit' | 'Message',
    Part
  > = block(
    'div',
    'Palette',
    {
      Box: 'div',
      Line: 'div',
      Search: 'div',
      Page: 'a',
      Head: 'div',
      Hit: 'div',
      Message: 'div',
    },
  )
export let description = 'A query and its choices above the current page.'
export let sheet = (c: Colors): Sheet => ({
  Palette_Box: { col: true },
  Palette_Line: { row: true },
  Palette_Search: { col: true },
  Palette_Head: { fg: c.muted },
  'Palette_Hit-sel': { inverse: true },
  Palette_Message: { fg: c.muted },
})
let query = () => [
  h(Icon, { key: 'icon', of: glass }),
  h(Field, {
    key: 'field',
    mod: 'bare',
    placeholder: 'Search…',
    'aria-label': 'Search',
  }),
]

export let specimens = (): Specimen[] => [
  [
    'Palette',
    h(
      Palette.Box,
      {},
      h(Palette.Line, {}, ...query()),
      h(Palette.Head, {}, 'Projects'),
      h(Palette.Hit, { mod: 'sel' }, 'A selected result'),
      h(Palette.Message, {}, 'Type to search'),
    ),
  ],
  [
    'Palette, Page, Head-demoted',
    h(
      Palette,
      { style: { position: 'relative' } },
      h(
        Palette.Box,
        {},
        h(
          Palette.Line,
          {},
          ...query(),
          h(
            Palette.Page,
            {
              href: '#results',
              'aria-label': 'Open as a page',
              'data-tip': 'Open as a page',
            },
            h(Icon, { of: away }),
          ),
        ),
        h(Palette.Head, { mod: 'demoted' }, 'Mail'),
        h(Palette.Hit, {}, 'A letter'),
      ),
    ),
  ],
  [
    'Palette.Search, in a card',
    h(
      Card,
      {},
      h(
        Palette.Search,
        {},
        h(Combobox, {
          inline: true,
          type: 'search',
          placeholder: 'Search everywhere',
          'aria-label': 'Search everywhere',
          options: [
            { value: 'planner', label: 'Garden planner', note: 'App' },
            { value: 'updates', label: 'All updates', note: 'Page' },
          ],
          onText: () => {},
          onChoose: () => {},
        }),
        h(Notice, { role: 'status' }, 'Searching…'),
      ),
    ),
  ],
  [
    'Palette-drag',
    h(
      Palette,
      { mod: 'drag', style: { position: 'relative' } },
      h(Palette.Box, {}, h(Palette.Head, {}, 'Projects')),
    ),
  ],
]
