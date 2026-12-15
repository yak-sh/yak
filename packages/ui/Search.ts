/** A page's search field, in its Toolbar before tabs and actions. @module */
import { createElement as h, type FunctionComponent } from 'react'
import { block, type Props } from './el.ts'
import { Field } from './Field.ts'
import { Form } from './Form.ts'
import { Glyph } from './Glyph.ts'
import type { Sheet } from './sheet.ts'
import type { Specimen } from './theme.ts'
import { Select } from './Select.ts'

let Line = block(Form, 'Search', { Box: 'div', Status: 'span' })

/** A named search field. Children are additional query fields, such as sort
 * order. For a list already on the page, give its row and group selectors to
 * @yaks/ux/search through `items` and `groups`. Set `controls` to the id of
 * the container to search when it is outside the form's parent. */
export let Search: FunctionComponent<
  Props & {
    label: string
    controls?: string
    defaultValue?: string
    items?: string
    groups?: string
  }
> = ({ label, controls, defaultValue, items, groups, children, ...form }) =>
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
    h(
      Line.Box,
      null,
      h(Glyph, { of: 'search' }),
      h(Field, {
        type: 'search',
        name: 'q',
        defaultValue,
        autoComplete: 'off',
        placeholder: 'Search',
        'aria-label': label,
        'aria-controls': controls,
      }),
    ),
    children,
    items || form['data-search-get'] != null
      ? h(Line.Status, {
        ...items ? { 'data-search-empty': '' } : { 'data-search-status': '' },
        role: 'status',
        hidden: true,
      }, items ? 'No matches.' : null)
      : null,
  )

/** What the part presents. */
export let description =
  'Search as you type on the right of the title bar, before tabs and actions.'
/** The same line in a terminal. */
export let sheet = (): Sheet => ({
  Search: { row: true, spaced: true },
  Search_Box: { row: true },
})
/** The field alone and beside an order. */
export let specimens = (): Specimen[] => [
  ['Search', h(Search, { label: 'Search apps', items: 'li' })],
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
