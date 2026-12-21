/** A Select opens the kit's list, walks it with keys and typing, picks as a
 * browser's select does, and shuts on Escape; a phone keeps its own. */
import { cleanup, equal, lend, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { selecting } from './select.ts'

let native = `<form><label for="sort">Sort</label><span class="Select">
  <select id="sort" name="sort" class="Select_Native">
    <option value="recent" selected>Recent</option>
    <option value="name">Name</option>
    <option value="new">Newest</option>
  </select><span class="Select_Caret"></span></span><button>Go</button></form>`

let fold = `<details><summary class="Select_Button">Studio</summary>
  <div class="Menu Select_List" role="listbox">
    <a class="Menu_Item Select_Option" role="option" href="/studio" aria-current="true">Studio</a>
    <a class="Menu_Item Select_Option" role="option" href="/acme">Acme</a>
    <a class="Menu_Item Select_Option" role="option" href="/zed">Zed</a>
  </div></details>`

// A page whose elements keep the focus as a browser's do, under a fine
// pointer or a phone's. linkedom's pages share their element prototypes, and
// a window writes through to `globalThis`, so both are lent for the test.
let page = (html: string, coarse = false) => {
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  let focused: Element | null = null
  Object.defineProperty(document, 'activeElement', {
    get: () => focused?.isConnected ? focused : null,
  })
  cleanup(lend(
    'focus',
    function (this: HTMLElement) {
      focused = this
      this.dispatchEvent(new window.Event('focusin', { bubbles: true }))
    },
    window.HTMLElement.prototype,
  ))
  cleanup(lend('matchMedia', (q: string) => ({
    matches: coarse && q == '(pointer: coarse)',
  })))
  for (let s of document.querySelectorAll<HTMLSelectElement>('select')) {
    let value = s.value
    Object.defineProperty(s, 'value', {
      get: () => value,
      set: (v: string) => void (value = v),
    })
  }
  selecting(document as unknown as Document)
  let changes: string[] = []
  document.addEventListener('change', (e: Event) => {
    changes.push((e.target as HTMLSelectElement).value)
  })
  let fire = (target: Element, type: string, more: object = {}) => {
    let e = Object.assign(
      new window.Event(type, { bubbles: true, cancelable: true }),
      {
        button: 0,
        ...more,
      },
    )
    target.dispatchEvent(e)
    return e
  }
  let press = (key: string) =>
    fire(document.activeElement ?? document.body, 'keydown', { key })
  let active = () => document.activeElement?.textContent?.trim()
  return { document, window, fire, press, active, changes }
}

test('a press on a native select opens the list on its chosen option', () => {
  let { document, fire, active } = page(native)
  let select = document.querySelector('select')!
  let down = fire(select, 'mousedown')
  equal(down.defaultPrevented, true)
  let list = document.querySelector('[role=listbox]')!
  equal(list.getAttribute('aria-label'), 'Sort')
  equal(
    [...list.querySelectorAll('[role=option]')].map((o) => o.textContent),
    ['Recent', 'Name', 'Newest'],
  )
  equal(active(), 'Recent')
  equal(document.querySelector('.Select')!.hasAttribute('data-open'), true)
})

test('keys walk the list and Enter picks, as a browser pick fires change', () => {
  let { document, fire, press, active, changes } = page(native)
  let select = document.querySelector('select')!
  fire(select, 'mousedown')
  press('ArrowDown')
  equal(active(), 'Name')
  press('End')
  equal(active(), 'Newest')
  press('ArrowDown')
  equal(active(), 'Newest')
  press('Home')
  press('Enter')
  equal(changes, [], 'picking the chosen one changes nothing')
  select.focus()
  press('ArrowDown')
  press('n')
  equal(active(), 'Name')
  press('n')
  equal(active(), 'Newest')
  press('Enter')
  equal(changes, ['new'])
  equal(select.value, 'new')
  equal(document.querySelector('[role=listbox]'), null)
  equal(document.activeElement, select)
})

test('Escape shuts the list and leaves the value', () => {
  let { document, fire, press, changes } = page(native)
  let select = document.querySelector('select')!
  fire(select, 'mousedown')
  press('ArrowDown')
  let esc = press('Escape')
  equal(esc.defaultPrevented, true)
  equal(document.querySelector('[role=listbox]'), null)
  equal(document.activeElement, select)
  equal(changes, [])
})

test('a click on an option picks it, and a press elsewhere shuts the list', () => {
  let { document, fire, changes } = page(native)
  let select = document.querySelector('select')!
  fire(select, 'mousedown')
  fire(document.querySelectorAll('[role=option]')[1], 'click')
  equal(changes, ['name'])
  fire(select, 'mousedown')
  fire(document.querySelector('button')!, 'mousedown')
  equal(document.querySelector('[role=listbox]'), null)
})

test('a phone keeps its own select', () => {
  let { document, fire } = page(native, true)
  let down = fire(document.querySelector('select')!, 'mousedown')
  equal(down.defaultPrevented, false)
  equal(document.querySelector('[role=listbox]'), null)
})

test("a fold's links are walked by key and found by typing, and Escape shuts it", () => {
  let { document, window, press, active } = page(fold)
  let details = document.querySelector('details')!
  let summary = document.querySelector('summary')!
  summary.focus()
  press('ArrowDown')
  equal(details.open, true)
  // the open fold's list takes the focus once its toggle is heard
  details.dispatchEvent(new window.Event('toggle'))
  press('ArrowDown')
  press('z')
  equal(active(), 'Zed')
  press('ArrowUp')
  equal(active(), 'Acme')
  press('Escape')
  equal(details.open, false)
  equal(document.activeElement, summary)
})

test('an option with a logo or a note is listed as an identity, and found by its name', () => {
  let spaces = `<label for="to">Space</label><span class="Select">
  <select id="to" name="to" class="Select_Native">
    <option value="" disabled selected>Pick a space</option>
    <option value="loved" data-note="Yours" data-logo="/loved.png">Loved First</option>
    <option value="oak" data-note="Member">Oak Studio</option>
  </select></span>`
  let { document, fire, press } = page(spaces)
  fire(document.querySelector('select')!, 'mousedown')
  let rows = [...document.querySelectorAll('[role=option]')]
  equal(rows.map((o) => o.querySelector('.Identity_Name')?.textContent), [
    undefined,
    'Loved First',
    'Oak Studio',
  ])
  equal(rows[1].querySelector('img')?.getAttribute('src'), '/loved.png')
  equal(rows[2].querySelector('.Identity_Avatar')?.textContent, 'O')
  equal(rows[2].querySelector('.Identity_Note')?.textContent, 'Member')
  press('o')
  equal(
    document.activeElement?.querySelector('.Identity_Name')?.textContent,
    'Oak Studio',
  )
})
