// The one listener behind a page's menus (@yaks/ui/menus-browser), acted on as a
// person would, over the dashboard's space picker (pages.ts `chooser`).
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { foldMenus } from '@yaks/ui/menus-browser'
import { desk } from './desk-pages.ts'

let page = async () => {
  let html = await desk({
    space: 'dana',
    apps: [],
    name: 'dana',
    spaces: [
      { slug: 'dana', title: 'Dana', owner: true, own: true },
      { slug: 'grove', title: 'Grove', owner: true, own: false },
    ],
  }, {}).text()
  let { document, Event } = parseHTML(html)
  foldMenus(document as unknown as Document)
  let menu = document.querySelector('details[data-menu]') as HTMLDetailsElement
  let at = (q: string) => {
    let node = document.querySelector(q)
    assert(node, q)
    return node
  }
  let focused: Element | null = null
  ;(menu.querySelector('summary') as HTMLElement).focus = function () {
    focused = this
  }
  let fire = (type: string, node: Element, extra = {}) =>
    node.dispatchEvent(Object.assign(
      new Event(type, {
        bubbles: true,
        cancelable: true,
      }),
      extra,
    ))
  return {
    html,
    menu,
    opened: () => {
      menu.setAttribute('open', '')
      fire('toggle', menu, { newState: 'open' })
    },
    isOpen: () => menu.hasAttribute('open'),
    click: (q: string) => fire('click', at(q)),
    focus: (q: string) => fire('focusin', at(q)),
    key: (key: string, q = '.Menu_Item') => fire('keydown', at(q), { key }),
    focused: () => focused,
  }
}

test('the page that draws a menu loads its script', async () => {
  let { html } = await page()
  assert(html.includes('/_overlays.js'))
})

test('a click outside the open menu closes it; one inside leaves it open', async () => {
  let p = await page()
  p.opened()
  p.click('.Menu_Ask')
  assertEquals(p.isOpen(), true)
  p.click('main')
  assertEquals(p.isOpen(), false)
})

test('focus moving outside the open menu closes it', async () => {
  let p = await page()
  p.opened()
  p.focus('.Menu_Item')
  assertEquals(p.isOpen(), true)
  p.focus('.Sidebar_Foot button[type="submit"]')
  assertEquals(p.isOpen(), false)
})

test('Escape closes the open menu and gives focus back to its summary', async () => {
  let p = await page()
  p.opened()
  p.key('Tab')
  assertEquals(p.isOpen(), true)
  p.key('Escape')
  assertEquals(p.isOpen(), false)
  assertEquals(p.focused(), p.menu.querySelector('summary'))
})
