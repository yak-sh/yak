import { equal, test } from '@yaks/testing'
import { Search } from '@yaks/ui/Search'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { matches, searchFor, searchLists } from './search.ts'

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
  list.removeAttribute('data-searching')
  list.innerHTML = '<li>Notes</li><li>Calendar</li>'
  await Promise.resolve()
  equal(visible(), ['Home', 'Calendar'])
  equal(list.hasAttribute('data-searching'), true)
  type('')
  equal(visible(), ['Home', 'Notes', 'Calendar'])
  equal(list.hasAttribute('data-searching'), false)
  list.innerHTML =
    '<li><b>Inbox</b><span>All updates</span><i>Today</i></li><li>Small updates</li>'
  type('"all updates"')
  equal(visible(), ['Home', 'InboxAll updatesToday'])
})

test('a search inside another form filters its rows and leaves that form’s submit alone', () => {
  let { document, Event } = parseHTML(
    `<form><div data-search-items="label"><input type="search">
    <span data-search-empty hidden></span>
    <label>Loved First</label><label>Oak Studio</label></div></form>`,
  )
  searchLists(document)
  let field = document.querySelector('input')!
  field.value = 'oak'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  equal(
    [...document.querySelectorAll('label:not([hidden])')].map((e) =>
      e.textContent
    ),
    ['Oak Studio'],
  )
  let sent = new Event('submit', { bubbles: true, cancelable: true })
  document.querySelector('form')!.dispatchEvent(sent)
  equal(sent.defaultPrevented, false)
})

test('a page filter keeps quoted words together in the same field', () => {
  equal(matches('"all updates"', 'Read ALL updates here'), true)
  equal(matches('"all updates"', 'Small updates'), false)
  equal(matches('"all updates"', 'All', 'Updates'), false)
  equal(matches('"all updates"', 'All pending updates'), false)
  equal(matches('all updates', 'Updates', 'All'), true)
  equal(matches('"updates"', 'UpdatesDaily'), false)
  equal(matches('""', 'Any text'), false)
})
