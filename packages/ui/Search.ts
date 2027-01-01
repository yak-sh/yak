/** A page's search field, in its Toolbar before tabs and actions. @module */
import {
  createElement as h,
  type FunctionComponent,
  type ReactNode,
} from 'react'
import { block, type Props } from './el.ts'
import { Field } from './Field.ts'
import { Form } from './Form.ts'
import { IconButton } from './IconButton.ts'
import { Card } from './Card.ts'
// @ts-types="./lucide.d.ts"
import search from 'lucide/dist/esm/icons/search.mjs'
import type { Sheet } from './sheet.ts'
import type { Specimen } from './theme.ts'
import { Select } from './Select.ts'
import { Pills } from './Pills.ts'

let Line = block(Form, 'Search', { Status: 'span' })

/** A named search field. Children are additional query fields, such as sort
 * order. For a list already on the page, give its row and group selectors to
 * @yaks/ux/search through `items` and `groups`. Set `controls` to the id of
 * the container to search when it is outside the form's parent. A host with
 * a search field of its own (one that completes a query) gives it as `field`,
 * a Field of type `search` with a placeholder. `status` is said under it.
 * `mod='refine'` holds a field of conditions (@yaks/ux `Refine`): it stays
 * open in a title bar, and takes a line of its own on a phone. */
export let Search: FunctionComponent<
  Props & {
    label: string
    field?: ReactNode
    controls?: string
    defaultValue?: string
    items?: string
    groups?: string
    status?: string
  }
> = (
  {
    label,
    field,
    controls,
    defaultValue,
    items,
    groups,
    status,
    children,
    ...form
  },
) =>
  h(
    Line,
    {
      method: 'get',
      role: 'search',
      'aria-label': label,
      'data-key': `search:${label}`,
      'data-search-items': items,
      'data-search-groups': groups,
      ...form,
    },
    form.mod == 'refine' ? null : h(IconButton, {
      className: 'Search_Open',
      of: search,
      label,
      'aria-expanded': 'false',
    }),
    field ?? h(Field, {
      type: 'search',
      name: 'q',
      defaultValue,
      autoComplete: 'off',
      placeholder: 'Search',
      'aria-label': label,
      'aria-controls': controls,
    }),
    children,
    items || form['data-search-get'] != null
      ? h(Line.Status, {
        ...items ? { 'data-search-empty': '' } : { 'data-search-status': '' },
        role: 'status',
        hidden: true,
      }, items ? 'No matches.' : null)
      : null,
    status ? h(Line.Status, { role: 'status' }, status) : null,
  )

/** What the part presents. */
export let description =
  'Search as you type on the right of the title bar, before tabs and actions.'
/** The same line in a terminal. */
export let sheet = (): Sheet => ({
  Search: { row: true, spaced: true },
  Search_Open: { hidden: true },
})
/** The field on its own, alongside an order and in title bars. */
export let specimens = (): Specimen[] => [
  ['Search', h(Search, { label: 'Search apps', items: 'li' })],
  ...['', 'Notes'].map((q): Specimen => [
    q ? 'Search, expanded' : 'Search, title bar action',
    h(Card, {
      title: 'Apps',
      actions: h(Search, {
        label: 'Search apps',
        defaultValue: q,
        controls: 'apps-' + q,
        items: 'li',
      }),
    }, h('ul', { id: 'apps-' + q }, h('li', null, 'Notes'))),
  ]),
  [
    'Search-refine, conditions held as pills beside an order',
    h(
      'div',
      { className: 'Search_Refine' },
      h(
        Search,
        {
          mod: 'refine',
          label: 'Filter apps',
          field: h(
            Pills,
            { mod: 'field' },
            h(
              Pills.Item,
              { as: 'span' },
              'Access: public',
              h(Pills.Remove, { label: 'Remove Access: public' }),
            ),
            h(Field, {
              mod: 'bare',
              'aria-label': 'Filter apps',
              placeholder: 'Filter or search',
            }),
          ),
        },
        h(
          Select,
          { name: 'sort', 'aria-label': 'Order' },
          h('option', null, 'Newest'),
          h('option', null, 'Name'),
        ),
      ),
    ),
  ],
  [
    'Search with order',
    h(
      Search,
      { label: 'Search apps', defaultValue: 'Notes' },
      h(
        Select,
        { name: 'sort', 'aria-label': 'Order' },
        h('option', null, 'Recent'),
        h('option', null, 'Name'),
      ),
    ),
  ],
]
