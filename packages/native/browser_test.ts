import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { type Composition, composition, kit } from '@yaks/ui'
import { Button, Check, Field, Select } from '@yaks/ui/parts'
import { css, Draw } from './browser.ts'
import { phone, still } from './ui.ts'

let look = {
  tags: {},
  classes: { Button: { paddingVertical: 10, padding: 4, color: 'red' } },
}
let html = (node: Parameters<typeof still>[0]) =>
  renderToStaticMarkup(h(Draw, { node: still(node, look)! }))

test('a native style keeps its meaning as CSS, whatever order it was written in', () => {
  assertEquals(
    css({
      paddingTop: 1,
      paddingVertical: 2,
      padding: 3,
      borderLeftWidth: 4,
      borderWidth: 5,
      lineHeight: 20,
    }),
    {
      lineHeight: '20px',
      borderWidth: 5,
      borderLeftWidth: 4,
      paddingTop: 1,
      paddingBottom: 2,
      paddingLeft: 3,
      paddingRight: 3,
    },
  )
  assertEquals(Object.keys(css({ borderLeftWidth: 4, borderWidth: 5 })), [
    'borderWidth',
    'borderLeftWidth',
  ])
})

test('each node is drawn as elements that say what it is', () => {
  let button = html(h(Button, { type: 'button' }, 'Save'))
  assert(button.includes('role="button"') && button.includes('Save'))
  assert(button.includes('padding-top:10px'))
  assert(
    html(h(Field, { placeholder: 'Your name' })).includes(
      'placeholder="Your name"',
    ),
  )
  assert(
    html(
      h(Check, {}, h(Check.Input, { type: 'checkbox', defaultChecked: true })),
    )
      .includes('aria-checked="true"'),
  )
  assert(
    html(h(Select, { defaultValue: 'b' }, h('option', { value: 'b' }, 'Bee')))
      .includes('Bee'),
  )
})

test("the iPhone's column says what the phone does not draw as the kit's own", () => {
  let part = (name: string, node = h('p', {}, name)) => ({
    ...kit[name],
    specimens: () => [[name, node]] as [string, typeof node][],
  })
  let c: Composition = {
    ...composition,
    kits: {
      some: {
        Button: part('Button'),
        Composer: {
          ...kit.Composer,
          specimens: () => kit.Composer.specimens().slice(0, 1),
        },
        Card: part('Card'),
        Table: part('Table', h('canvas', { 'aria-label': 'A map' })),
      },
    },
    skin: { Card: { native: () => ({ Card: { display: 'none' } }) } },
  }
  let drawn = phone(c)
  let of = (name: string) => [
    drawn[`ui/some/${name}`].says,
    drawn[`ui/some/${name}`].specimens[0].says,
  ]
  assertEquals(of('Button'), ['', ''])
  assertEquals(of('Card'), ['Left out on a phone.', 'left out'])
  assert(of('Composer')[1].includes('own control draws Composer'))
  assert(of('Table')[0].startsWith('No native entry'))
  assertEquals(of('Table')[1], 'only a browser draws its canvas')
})

test('a tree holding a script paints', () => {
  let drawn = html(h('div', {}, h('script', {}, 'let a'), h('p', {}, 'Apps')))
  assert(drawn.includes('Apps') && !drawn.includes('let a'))
})

test('a still keeps the words in a textarea, and leaves no window behind it', () => {
  let before = 'window' in globalThis
  let drawn = html(h('textarea', { defaultValue: 'Bring soup' }))
  assert(drawn.includes('Bring soup'))
  assertEquals('window' in globalThis, before)
})
