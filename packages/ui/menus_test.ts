import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Menu } from './Menu.ts'
import { menus } from './menus.ts'

let { document, Event } = parseHTML(`<html><body><div id="home">
  <button data-menu-trigger="actions" aria-expanded="false">a moment ago</button>
  <button data-menu-trigger="actions" aria-expanded="false">yesterday</button>
  ${
  renderToString(
    h(
      Menu,
      { id: 'actions', role: 'menu', hidden: true, mod: 'float' },
      h(Menu.Item, { role: 'menuitem', type: 'button' }, 'Copy'),
      h(Menu.Item, { role: 'menuitem', type: 'button' }, 'Quote'),
    ),
  )
}
  </div><button id="outside">Elsewhere</button></body></html>`)
let [trigger, other] = document.querySelectorAll<HTMLElement>(
  '[data-menu-trigger]',
)
let panel = document.getElementById('actions')!
Object.defineProperties(panel, {
  offsetWidth: { value: 180 },
  offsetHeight: { value: 160 },
})
let choices = [...panel.querySelectorAll<HTMLElement>('[role=menuitem]')]
let focused = ''
for (let node of document.querySelectorAll<HTMLElement>('button')) {
  node.focus = () => void (focused = node.textContent!)
}
for (let t of [trigger, other]) {
  t.getBoundingClientRect = () => new DOMRect(260, 520, 60, 20)
}
let click = (node: Element) =>
  node.dispatchEvent(new Event('click', { bubbles: true }))
let key = (node: Element, key: string) =>
  node.dispatchEvent(
    Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), {
      key,
    }),
  )
menus(document as unknown as Document)

// A window 320 × 600 wide while `fn` runs.
let windowed = (fn: () => void) => () => {
  let width = Object.getOwnPropertyDescriptor(globalThis, 'innerWidth')
  let height = Object.getOwnPropertyDescriptor(globalThis, 'innerHeight')
  try {
    Object.defineProperties(globalThis, {
      innerWidth: { value: 320, configurable: true },
      innerHeight: { value: 600, configurable: true },
    })
    fn()
  } finally {
    if (width) Object.defineProperty(globalThis, 'innerWidth', width)
    else Reflect.deleteProperty(globalThis, 'innerWidth')
    if (height) Object.defineProperty(globalThis, 'innerHeight', height)
    else Reflect.deleteProperty(globalThis, 'innerHeight')
  }
}

test(
  'a timestamp menu escapes clipping, closes after an action and outside clicks, and returns focus on Escape',
  windowed(() => {
    click(trigger)
    assertEquals(panel.parentElement, document.body)
    assertEquals([panel.style.left, panel.style.top], ['134px', '356px'])
    assertEquals(panel.hidden, false)
    assertEquals(trigger.getAttribute('aria-expanded'), 'true')
    assertEquals(focused, 'Copy')
    key(choices[0], 'ArrowDown')
    assertEquals(focused, 'Quote')
    key(choices[1], 'Escape')
    assertEquals(panel.hidden, true)
    assertEquals(panel.parentElement?.id, 'home')
    assertEquals(focused, 'a moment ago')
    key(trigger, 'ArrowDown')
    click(document.getElementById('outside')!)
    assertEquals(panel.hidden, true)
    click(trigger)
    click(choices[0])
    assertEquals(panel.hidden, true)
    assertEquals(trigger.getAttribute('aria-expanded'), 'false')
  }),
)

test(
  'a menu shared by several triggers hears which one opened it',
  windowed(() => {
    let openers: string[] = []
    panel.addEventListener('menu-open', (e) => {
      openers.push((e as CustomEvent<HTMLElement>).detail.textContent!)
    })
    click(trigger)
    click(other)
    click(other)
    assertEquals(openers, ['a moment ago', 'yesterday'])
    assertEquals(panel.hidden, true)
  }),
)
