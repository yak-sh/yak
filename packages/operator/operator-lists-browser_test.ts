import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { bindLists } from './operator-lists-browser.ts'
import { type Listed, listRows, operatorLists } from './operator-lists.ts'
import { ListsSlot, SLOT } from './operator-lists-view.ts'
import { graph } from '../dashboard/page-graph_fixture_test.ts'

let slot = { person: 'ada', space: 'club', action: '/a', back: '/here' }
let page = () => {
  let at = (part: 'waits' | 'other') =>
    renderToStaticMarkup(h(ListsSlot, { part, slot }))
  let { document } = parseHTML(`<html><body>
<a data-plus="0" data-count="2">2</a>
<i data-alerts-offer data-badge="2"></i>
<main>${at('waits')}</main>
<div class="Talk_Lists" hidden>${at('other')}</div>
</body></html>`)
  let doc = document as unknown as Document
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  let stop = bindLists([...doc.querySelectorAll<HTMLElement>(`[${SLOT}]`)], g)
  return { doc, g, stop }
}
let ask = {
  eid: crypto.randomUUID(),
  title: 'Pick a day',
  ask: '',
  choices: [],
}
let list = (more: Partial<Listed>): Listed => ({
  server: 'mcp:a',
  title: 'What needs you',
  waits: true,
  asks: [],
  lines: [],
  ...more,
})

test('lists that come after the page are drawn in their places and counted once', () => {
  let { doc, g } = page()
  equal(g.open, [operatorLists('club')])
  let rows = listRows('ada', 'club', [
    list({ asks: [ask] }),
    list({ title: 'Working now', waits: false, lines: ['One thing'] }),
  ])
  g.set(operatorLists('club'), rows)
  g.set(operatorLists('club'), rows)
  equal(doc.querySelectorAll('main .Asks_Item').length, 1)
  let column = doc.querySelector('.Talk_Lists')!
  equal(column.hasAttribute('hidden'), false)
  equal(column.querySelector('.Card_Title')?.textContent, 'Working now')
  equal(doc.querySelector('[data-plus]')?.textContent, '3')
  equal(doc.querySelector('[data-badge]')?.getAttribute('data-badge'), '3')
  equal(g.open, [])
})

test('a person whose lists hold nothing sees no column and the count they had', () => {
  let { doc, g } = page()
  g.set(operatorLists('club'), [])
  equal(doc.querySelector('.Talk_Lists')?.hasAttribute('hidden'), true)
  equal(doc.querySelector('[data-plus]')?.textContent, '2')
  equal(doc.querySelectorAll(`[${SLOT}]`).length, 0)
})

test('a page left before its lists come draws none', () => {
  let { doc, g, stop } = page()
  stop()
  g.set(operatorLists('club'), listRows('ada', 'club', [list({ asks: [ask] })]))
  equal(doc.querySelectorAll('.Asks_Item').length, 0)
  equal(g.open, [])
})
