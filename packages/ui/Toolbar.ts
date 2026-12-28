/** A compact heading and its adjacent controls, ruled off from what it heads
 * as a surface's head is. `Toolbar-plain` wraps controls in a row without a
 * background or edge. @module */
import type { Sheet } from './sheet.ts'
import { Children, createElement as h, isValidElement } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Tabs } from './Tabs.ts'
import { Button } from './Button.ts'
import { Icon } from './Icon.ts'
import { IconButton } from './IconButton.ts'
// @ts-types="./lucide.d.ts"
import Plus from 'lucide/dist/esm/icons/plus.mjs'
// @ts-types="./lucide.d.ts"
import ScanSearch from 'lucide/dist/esm/icons/scan-search.mjs'
import { Search } from './Search.ts'
import { Surface } from './Surface.ts'

let Bar = block(Surface.Bar, 'Toolbar', {
  Text: 'div',
  Title: 'h1',
  Sub: 'p',
  Label: 'span',
  Actions: 'div',
})

/** What a list page's New says and where it leads. */
export type Making = { label: string; href: string }

// What a list page makes, last on the right of its title bar, in a `Toolbar` or
// a `Shell.Bar`: `label` says what, such as `New task`.
let New: Part = ({ label, ...props }) =>
  h(
    Button,
    { mod: 'go', 'aria-label': label, 'data-tip': label, ...props },
    h(Icon, { of: Plus }),
    h(Bar.Label, null, String(label)),
  )

/** Controls following Toolbar.Text stay together when the title and
 * actions need separate lines. Leading controls stay with the title. */
export let Toolbar:
  & Part
  & Record<'Text' | 'Title' | 'Sub' | 'Label' | 'New', Part> = Object.assign(
    ({ children, ...props }: Props) => {
      let parts = Children.toArray(children)
      let title = parts.findIndex((part) =>
        isValidElement(part) && part.type == Bar.Text
      )
      if (title < 0 || title == parts.length - 1) return h(Bar, props, children)
      return h(
        Bar,
        props,
        ...parts.slice(0, title + 1),
        h(Bar.Actions, null, ...parts.slice(title + 1)),
      )
    },
    Bar,
    { New },
  )
/** What this part presents. */
export let description = 'A compact heading and its adjacent controls.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Toolbar: { row: true, spaced: true },
  'Toolbar-plain': { row: false, spaced: false },
  Toolbar_Text: { col: true },
  Toolbar_Actions: { row: true, spaced: true },
  Toolbar_Title: { bold: true },
  Toolbar_Sub: { fg: c.muted },
})
let page = (current: string): Specimen => [
  'Toolbar, Tabs-page, ' + (current || 'search'),
  h(
    'div',
    {
      className: 'Toolbar_Page',
      style: {
        width: '34rem',
        maxWidth: '100%',
      },
    },
    h(
      Toolbar,
      {},
      h(
        Toolbar.Text,
        {},
        h(Toolbar.Title, { as: 'h2' }, 'All updates'),
        h(Toolbar.Sub, {}, 'Your workspace'),
      ),
      h(Search, {
        label: 'Search updates',
        defaultValue: current ? '' : 'recipes',
      }),
      h(IconButton, { of: ScanSearch, label: 'Search everywhere (/)' }),
      h(
        Tabs,
        { as: 'nav', mod: 'page', 'aria-label': 'Updates views' },
        ...['Inbox', 'Archived'].map((label) =>
          h(Tabs.Tab, {
            href: '#Toolbar',
            mod: label == current && 'on',
            'aria-current': label == current ? 'page' : undefined,
          }, label)
        ),
      ),
      h(Toolbar.New, { href: '#Toolbar', label: 'New task' }),
    ),
    h('div', { style: { padding: 'var(--gap)' } }, current || 'Search results'),
  ),
]

/** A complete example. */
export let specimens = (): Specimen[] => [
  ...['Inbox', 'Archived', ''].map(page),
  [
    'Toolbar-plain',
    h(
      Toolbar,
      { as: 'div', mod: 'plain' },
      h(Button, {}, 'Refresh'),
      h(Button, {}, 'Show all'),
    ),
  ],
  [
    'Toolbar, variants',
    h(
      'div',
      {},
      h(
        Toolbar,
        { mod: 'compact' },
        h(Toolbar.Text, {}, h(Toolbar.Title, { as: 'h2' }, 'Preview')),
        h(Button, {}, h(Toolbar.Label, {}, 'Open')),
      ),
      h(Toolbar, { mod: 'narrow' }, 'Page'),
    ),
  ],
  [
    'Toolbar',
    h(
      Toolbar,
      { style: { width: '28rem', maxWidth: '100%' } },
      h(
        Toolbar.Text,
        {},
        h(Toolbar.Title, { as: 'h2' }, 'Conversation'),
        h(Toolbar.Sub, {}, 'Your workspace'),
      ),
      h(Search, { label: 'Search conversation' }),
      h(Button, {}, 'Open'),
    ),
  ],
]
