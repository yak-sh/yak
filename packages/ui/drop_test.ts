// The drop zone's one listener (./drop-browser.ts), acted on as a person
// would: files dragged over and let go, a choice, a removal, a send.
import { equal as assertEquals, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Field } from './Field.ts'
import { drops, type Page, sent } from './drop-browser.ts'

// What a browser's DataTransfer holds of it: files in, a list out.
class Held {
  list: File[] = []
  items = { add: (f: File) => this.list.push(f) }
  get files() {
    return this.list
  }
}

let page = (multiple = true) => {
  let { document, window } = parseHTML(
    `<!doctype html><html><body><form>${
      renderToString(
        h(Field, {
          type: 'file',
          name: 'file',
          'aria-label': 'Files',
          multiple,
        }),
      )
    }</form><p id="away"></p></body></html>`,
  )
  let on: Record<string, (e: unknown) => void> = {}
  drops({
    document,
    addEventListener: (type: string, fn: (e: never) => void) =>
      on[type] = fn as (e: unknown) => void,
    DataTransfer: Held,
    Event: window.Event,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  } as unknown as Page)
  let input = document.querySelector('.Drop_File') as HTMLInputElement
  let zone = document.querySelector('.Drop_Zone')!
  let files: File[] = []
  // What linkedom's input does not reflect.
  Object.defineProperties(input, {
    files: { get: () => files, set: (v) => files = v },
    multiple: { get: () => input.hasAttribute('multiple') },
  })
  input.addEventListener('change', (e) => on.change(e))
  let carrying = (list: File[], target: Element = zone) => ({
    target,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true
    },
    dataTransfer: { types: ['Files'], files: list, dropEffect: '' },
  })
  // What becomes of files held over `target`: whether the page keeps them
  // from opening in its place, and the effect it shows.
  let held = (target: Element, taken = false) => {
    let e = carrying([], target)
    e.defaultPrevented = taken
    on.dragover(e)
    return [e.defaultPrevented, e.dataTransfer.dropEffect]
  }
  return {
    files: () => files.map((f) => f.name),
    held,
    away: document.getElementById('away')!,
    over: () => on.dragover(carrying([])),
    lit: () => zone.classList.contains('Drop_Zone-over'),
    drop: (...names: string[]) =>
      on.drop(carrying(names.map((n) =>
        new File(['abc'], n, {
          type: n.endsWith('.png') ? 'image/png' : 'text/plain',
        })
      ))),
    shown: () =>
      [...document.querySelectorAll('.Drop_Item')].map((li) =>
        [
          li.querySelector('img') ? 'picture' : '',
          li.querySelector('.Drop_Name')!.textContent,
          li.querySelector('.Drop_Size')!.textContent,
        ].filter(Boolean).join(' ')
      ),
    sent: (share: number | null) => {
      sent(input, share)
      let bar = document.querySelector('.Drop_Progress') as
        | HTMLProgressElement
        | null
      return bar && bar.value / bar.max
    },
    remove: (i: number) =>
      (document.querySelectorAll('.Drop_Item button')[i] as HTMLElement)
        .click(),
  }
}

test('files over the zone light it, and letting go lights it no more', () => {
  let p = page()
  p.over()
  assertEquals(p.lit(), true)
  p.drop('a.txt')
  assertEquals(p.lit(), false)
})

test('a drop chooses its files and shows each, a picture as a picture', () => {
  let p = page()
  p.drop('notes.txt', 'cat.png')
  assertEquals(p.files(), ['notes.txt', 'cat.png'])
  assertEquals(p.shown(), ['notes.txt 3 B', 'picture cat.png 3 B'])
})

test('a zone for one file takes the first of a drop', () => {
  let p = page(false)
  p.drop('site.zip', 'other.zip')
  assertEquals(p.files(), ['site.zip'])
})

test('removing a file takes it out of what the form sends', () => {
  let p = page()
  p.drop('a.txt', 'b.txt', 'c.txt')
  p.remove(1)
  assertEquals(p.files(), ['a.txt', 'c.txt'])
  assertEquals(p.shown(), ['a.txt 3 B', 'c.txt 3 B'])
})

test('a file held beside a zone is kept from opening in place of the page, and one a part took is left to it', () => {
  let p = page()
  assertEquals(p.held(p.away), [true, 'none'])
  assertEquals(p.held(p.away, true), [true, ''])
  assertEquals(p.lit(), false)
})

test('a form sending a chosen file shows how much is sent, and takes the bar away when done', () => {
  let p = page(false)
  p.drop('book.pdf')
  assertEquals(p.sent(.25), .25)
  assertEquals(p.sent(.5), .5)
  assertEquals(p.sent(null), null)
})
