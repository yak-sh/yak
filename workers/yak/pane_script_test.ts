// The layers a page opens by its address (@yaks/ui/panes-browser), pressed as a
// person would on a dashboard page: the menu opens and closes by replacing
// the address's fragment, so no press adds a history entry, and coming Back
// to a page whose address names a layer takes the layer off.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { panes } from '@yaks/ui/panes-browser'
import { desk } from './desk-pages.ts'

let page = async (hash = '', how = 'navigate') => {
  let html = await desk({ space: 'dana', apps: [], name: 'dana' }, {}).text()
  let { document, Event } = parseHTML(html)
  let on: Record<string, (e: unknown) => void> = {}
  let base = 'https://yaks.app/dana'
  let replaced: string[] = []
  let location = {
    hash,
    get href() {
      return base + this.hash
    },
    replace(to: string) {
      replaced.push(to)
      this.hash = to == '#' ? '' : to
    },
  }
  let performance = { getEntriesByType: () => [{ type: how }] }
  panes(
    document as unknown as Document,
    {
      addEventListener: (type: string, fn: (e: unknown) => void) =>
        on[type] = fn,
      location,
      performance,
    } as unknown as Parameters<typeof panes>[1],
  )
  let fire = (node: Element, type: string, props: object) =>
    node.dispatchEvent(Object.assign(
      new Event(type, {
        bubbles: true,
        cancelable: true,
      }),
      props,
    ))
  let press = (sel: string, keys = {}) =>
    !fire(document.querySelector(sel)!, 'click', { button: 0, ...keys })
  let show = (persisted = false) => on.pageshow({ persisted })
  let key = (key: string) => fire(document.body, 'keydown', { key })
  return { html, location, replaced, press, show, key }
}

test('a page with a layer loads its script', async () => {
  assert((await page()).html.includes('/_overlays.js'))
})

test('the menu opens and closes in place, adding no history entry', async () => {
  let p = await page()
  assert(p.press('.Frame_Menu[data-pane]'))
  assertEquals(p.location.hash, '#menu')
  assert(p.press('#menu .Sidebar_Close'))
  assertEquals([p.location.hash, p.replaced], ['', ['#menu', '#']])
})

test('Escape closes the layer open, and only a layer', async () => {
  for (
    let [hash, k, want] of [
      ['#menu', 'Escape', ['#']],
      ['#menu', 'Enter', []],
      ['#content', 'Escape', []],
    ] as const
  ) {
    let p = await page(hash)
    p.key(k)
    assertEquals(p.replaced, [...want], `${hash} ${k}`)
  }
})

test('a press with a modifier key is left to the browser', async () => {
  let p = await page()
  assert(!p.press('.Frame_Menu[data-pane]', { metaKey: true }))
  assertEquals(p.replaced, [])
})

test('coming Back to a page with its menu open takes the menu off', async () => {
  for (
    let [hash, how, persisted, want] of [
      ['#menu', 'back_forward', false, ['#']],
      ['#menu', 'navigate', true, ['#']],
      ['#menu', 'navigate', false, []],
      ['#content', 'back_forward', false, []],
    ] as const
  ) {
    let p = await page(hash, how)
    p.show(persisted)
    assertEquals(p.replaced, [...want], `${hash} ${how} ${persisted}`)
  }
})
