// Sidebar draws the supplied navigation and selection, including form actions.
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import type { Item } from '@yaks/dashboard/places'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { icons } from '@yaks/platform/icons'
import { brand } from '@yaks/platform/mascot'

let items: Item[] = [
  { href: '/first', label: 'First', icon: icons.bot },
  { href: '/second', label: 'Second', icon: icons.bell, count: 2 },
  {
    href: '/third',
    label: 'Third',
    icon: icons.bell,
    across: { slug: 'here', count: 4, plus: 1 },
  },
]
let drawn = (selected: string, collapsed = false) =>
  parseHTML(renderToString(h(Sidebar, {
    brand: brand('https://yaks.app'),
    home: '/',
    label: 'Menu',
    fold: { collapsed, back: selected, action: '/manage' },
    sections: [{
      id: 'places',
      label: 'Places',
      items: items.map((item) => ({
        ...item,
        current: item.href == selected,
      })),
    }],
    footer: [{
      id: 'account',
      label: 'Account',
      items: [
        {
          href: '/logout',
          label: 'Sign out',
          icon: icons['log-out'],
          submit: true,
        },
      ],
    }],
  }))).document

for (let selected of items) {
  test(`sidebar follows the supplied selection: ${selected.label}`, () => {
    let document = drawn(selected.href, true)
    let current = document.querySelector('[aria-current="page"]')!
    assertEquals(current.getAttribute('href'), selected.href)
    assertEquals(
      current.querySelector('.SideNav_Label')?.textContent,
      selected.label,
    )
    for (let link of document.querySelectorAll('.SideNav_Link')) {
      assert(link.closest('.SideNav-rail'))
      assertEquals(
        link.getAttribute('data-tip'),
        link.querySelector('.SideNav_Label')?.textContent,
      )
    }
    assertEquals(
      document.querySelector('input[name=back]')?.getAttribute('value'),
      selected.href,
    )
  })
}

test('sidebar scrolls the brand, navigation and account actions together', () => {
  let document = drawn('/first')
  let form = document.querySelector('form[action="/logout"]')!
  assertEquals(form.getAttribute('method'), 'post')
  assertEquals(form.querySelector('button')?.textContent, 'Sign out')
  let scroll = document.querySelector('.Sidebar_Scroll')!
  assert(form.closest('.Sidebar_Scroll') === scroll)
  for (
    let item of document.querySelectorAll(
      '.Sidebar_Brand, .Sidebar_Folder, .Sidebar_Close, .SideNav_Link',
    )
  ) assert(item.closest('.Sidebar_Scroll') === scroll)
  assert(document.querySelector('.Sidebar_Foot .SideNav_Rule'))
  assertEquals(document.querySelector('.Sidebar_Count')?.textContent, '2')
})

test('a plain count is quiet; only what waits is on the red badge', () => {
  let counts = [...drawn('/first').querySelectorAll('.Sidebar_Count')]
  assertEquals(
    counts.map((c) => [c.textContent, c.classList.contains('Badge-quiet')]),
    [['2', true], ['5', false]],
  )
})
