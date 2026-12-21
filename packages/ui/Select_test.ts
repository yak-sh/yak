/** A Select holds a native select a form sends, in a box ending in its
 * caret; a Field given `choose` is one. */
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Field } from './Field.ts'
import { Select } from './Select.ts'

let drawn = (node: Parameters<typeof renderToString>[0]) =>
  parseHTML(`<body>${renderToString(node)}</body>`).document

let options = [
  h('option', { value: 'test' }, 'Test'),
  h('option', { value: 'live' }, 'Live'),
]

test('a Select is a box holding a native select ready to submit, and its caret', () => {
  let doc = drawn(h(
    Select,
    {
      id: 'mode',
      name: 'mode',
      defaultValue: 'live',
      required: true,
      className: 'Mode',
    },
    options,
  ))
  let box = doc.querySelector('.Select')!
  let select = box.querySelector('select.Select_Native')!
  equal(box.localName, 'span')
  equal(box.classList.contains('Mode'), true)
  equal(select.id, 'mode')
  equal(select.getAttribute('name'), 'mode')
  equal(select.hasAttribute('required'), true)
  equal(select.querySelector('option[selected]')?.getAttribute('value'), 'live')
  equal(box.lastElementChild?.classList.contains('Select_Caret'), true)
  equal(box.lastElementChild?.getAttribute('aria-hidden'), 'true')
})

test('a Field given choose draws the Select', () => {
  let doc = drawn(h(Field, { choose: true, name: 'mode' }, options))
  equal(doc.querySelector('.Select > select')?.getAttribute('name'), 'mode')
})

test("a fold's button ends in the caret, and its options say they are options", () => {
  let doc = drawn(h(
    'details',
    {},
    h(Select.Button, {}, h(Select.Value, {}, 'Studio')),
    h(Select.List, {}, h(Select.Option, { href: '/a' }, 'A')),
  ))
  let button = doc.querySelector('summary.Select_Button')!
  equal(button.lastElementChild?.className, 'Select_Caret')
  equal(doc.querySelector('.Select_List')?.getAttribute('role'), 'listbox')
  equal(doc.querySelector('a.Select_Option')?.getAttribute('role'), 'option')
})
