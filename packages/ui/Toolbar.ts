/** A compact heading and its adjacent controls, ruled off from what it heads
 * as a surface's head is. `Toolbar-plain` wraps controls in a row without a
 * background or edge. @module */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Tabs } from './Tabs.ts'
import { Button } from './Button.ts'
import { Search } from './Search.ts'
import { Surface } from './Surface.ts'

/** A compact heading and its adjacent controls. */
export let Toolbar: Part & Record<'Text' | 'Title' | 'Sub' | 'Label', Part> =
  block(Surface.Bar, 'Toolbar', {
    Text: 'div',
    Title: 'h1',
    Sub: 'p',
    Label: 'span',
  })
/** What this part presents. */
export let description = 'A compact heading and its adjacent controls.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Toolbar: { row: true, spaced: true },
  'Toolbar-plain': { row: false, spaced: false },
  Toolbar_Text: { col: true },
  Toolbar_Title: { bold: true },
  Toolbar_Sub: { fg: c.muted },
})
let page = (current: string): Specimen => [
  'Toolbar, Tabs-page, ' + (current || 'search'),
  h(
    'div',
    { style: { background: 'var(--bg-fill, var(--bg))' } },
    h(
      Toolbar,
      {},
      h(Toolbar.Text, {}, h(Toolbar.Title, { as: 'h2' }, 'All updates')),
      h(Search, {
        label: 'Search updates',
        defaultValue: current ? '' : 'recipes',
      }),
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
      {},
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
