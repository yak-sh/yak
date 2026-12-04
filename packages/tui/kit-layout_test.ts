import { test } from '@yaks/testing'
import { assertStringIncludes } from '@std/assert'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { everforest, kit, kits, rosepine, sheet, stylesheet } from '@yaks/ui'
import { print } from './print.ts'

test('compact sections and split rows carry words and controls in both themes and both doors', async () => {
  let node = h(
    'section',
    {},
    kit.Toolbar.specimens()[0][1],
    kit.Tabs.specimens()[0][1],
    kit.Section.specimens()[0][1],
    kit.Rows.specimens()[0][1],
  )
  for (let theme of [everforest, rosepine]) {
    let composition = { kits, theme }
    let html = renderToString(node)
    let terminal = print(node, 120, sheet(composition))
    for (
      let text of [
        'Available',
        'An item',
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
