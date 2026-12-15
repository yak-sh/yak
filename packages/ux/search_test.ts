import { equal, test } from '@yaks/testing'
import { Search } from '@yaks/ui/Search'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { searchFor, searchLists } from './search.ts'

test('title bar search filters only its list, including rows added while typing', async () => {
  let search = render(h(Search, {
    label: 'Search apps',
    controls: 'apps',
    items: 'li',
  }))
  let { document, Event } = parseHTML(
    `<header>${search}</header><nav><ul><li>Home</li></ul></nav>
    <main><ul id="apps"><li>Notes</li></ul></main>`,
  )
  searchLists(document)
  let list = document.getElementById('apps')!
  let field = searchFor(list.firstElementChild!)!.querySelector('input')!
  let type = (q: string) => {
    field.value = q
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  let visible = () =>
    [...document.querySelectorAll('li:not([hidden])')].map((e) => e.textContent)
  type('calendar')
  equal(visible(), ['Home'])
  list.innerHTML = '<li>Notes</li><li>Calendar</li>'
  await Promise.resolve()
  equal(visible(), ['Home', 'Calendar'])
  type('')
  equal(visible(), ['Home', 'Notes', 'Calendar'])
})
