import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Search } from './Search.ts'
import { Shell } from './Shell.ts'
import { Toolbar } from './Toolbar.ts'
import { searchFields } from './search-fields.ts'

test('title bar search opens its own field, clears in place and returns on Escape', () => {
  let bar = renderToStaticMarkup(h(
    Toolbar,
    {},
    h(Toolbar.Text, {}, 'Apps'),
    h(Search, { label: 'Search apps' }),
  ))
  let { document, Event } = parseHTML('<body>' + bar + bar + '</body>')
  searchFields(document)
  let [first, field] = document.querySelectorAll('input')
  let [open, clear] = document.querySelectorAll('form')[1].querySelectorAll(
    'button',
  )
  let focused: string[] = []
  let edits: string[] = []
  first.addEventListener('focus', () => focused.push('wrong field'))
  field.addEventListener('focus', () => focused.push('field'))
  open.addEventListener('focus', () => focused.push('button'))
  field.addEventListener('input', () => edits.push(field.value))
  open.click()
  equal(focused, ['field'])
  equal(open.getAttribute('aria-expanded'), 'true')
  field.blur()
  equal(open.getAttribute('aria-expanded'), 'false')
  field.value = 'one'
  clear.click()
  equal(focused, ['field', 'field'])
  field.value = 'two'
  let escaped = Object.assign(
    new Event('keydown', { bubbles: true, cancelable: true }),
    { key: 'Escape' },
  )
  field.dispatchEvent(escaped)
  equal(escaped.defaultPrevented, true)
  equal(focused, ['field', 'field', 'button'])
  equal(edits, ['', ''])
})

test("a host's own field in a page's bar closes its list before Escape clears it", () => {
  let { document, Event } = parseHTML(
    '<body>' + renderToStaticMarkup(h(
      Shell.Tools,
      {},
      h(Search, {
        label: 'Search',
        field: h('input', { type: 'search', 'aria-expanded': 'true' }),
      }),
    )) + '</body>',
  )
  searchFields(document)
  let field = document.querySelector('input')!
  field.value = 'one'
  let escape = () =>
    field.dispatchEvent(Object.assign(
      new Event('keydown', { bubbles: true, cancelable: true }),
      { key: 'Escape' },
    ))
  escape()
  equal(field.value, 'one')
  field.setAttribute('aria-expanded', 'false')
  escape()
  equal(field.value, '')
})
