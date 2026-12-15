import { test } from '@yaks/testing'
import { assertStringIncludes } from '@std/assert'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import {
  Button,
  everforest,
  kits,
  rosepine,
  Rows,
  Section,
  sheet,
  stylesheet,
  Tabs,
  Toolbar,
} from '@yaks/ui'
import { print } from './print.ts'

test('compact sections and split rows carry words and controls in both themes and both doors', async () => {
  let node = h(
    'section',
    {},
    h(Toolbar, { as: 'div', mod: 'plain' }, h(Button, {}, 'Refresh')),
    h(Tabs, {}, h(Tabs.Tab, { mod: 'line' }, 'Selected')),
    h(
      Section,
      { mod: 'compact' },
      h(Section.Title, { mod: 'compact' }, 'Available'),
      h(
        Rows,
        {},
        h(
          Rows.Item,
          { as: 'article', mod: 'split' },
          h('div', {}, 'An item'),
          h(Button, { type: 'button' }, 'Hide'),
          h(Rows.Detail, { mod: 'inset' }, 'More about this item.'),
        ),
        h(Rows.Note, {}, '2 more'),
      ),
    ),
  )
  for (let theme of [everforest, rosepine]) {
    let composition = { kits, theme }
    let html = renderToString(node)
    let terminal = print(node, 120, sheet(composition))
    for (
      let text of [
        'Available',
        'An item',
        'Hide',
        'More about this item.',
        'Refresh',
        'Selected',
        '2 more',
      ]
    ) {
      assertStringIncludes(html, text)
      assertStringIncludes(terminal, text)
    }
    let css = await stylesheet(composition)
    assertStringIncludes(css, '.Rows_Detail-inset')
  }
})
