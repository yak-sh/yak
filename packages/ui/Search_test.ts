import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Search } from './Search.ts'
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
  field.dispatchEvent(new Event('focusout', { bubbles: true }))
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
