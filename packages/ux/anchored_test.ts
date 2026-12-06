/** An anchored list on a linkedom pane laid out by hand: each row 100px
 * high, one under the other, and the pane 300px tall, clamped to them.
 * Drawn `lazy`, a row just put in is 40px, as a browser guesses a row
 * drawn with `content-visibility: auto`, until the next `frame` lays it out;
 * the frame's ResizeObserver reports only what it newly watches or what
 * changed size since the last frame, as a browser's does. */
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { anchored } from './anchored.ts'

let pane = (
  edge: 'start' | 'end',
  counts?: (row: Element) => boolean,
  lazy = false,
) => {
  let { document, Event } = parseHTML(
    '<html><body><main id="pane"><ul id="list"></ul></main></body></html>',
  )
  let pane = document.getElementById('pane') as HTMLElement
  let list = document.getElementById('list')!
  let rows = () => [...list.children]
  let guessed = new Set<Element>()
  let tall = (row: Element) => guessed.has(row) ? 40 : 100
  let y = 0
  let height = () => rows().reduce((n, row) => n + tall(row), 0)
  let clamp = (v: number) => Math.max(0, Math.min(v, height() - 300))
  Object.defineProperties(pane, {
    clientTop: { value: 0 },
    clientHeight: { value: 300 },
    scrollHeight: { get: height },
    scrollTop: { get: () => y = clamp(y), set: (v: number) => y = clamp(v) },
  })
  pane.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
  let put = (ids: string[]) => {
    list.replaceChildren(...ids.map((id) => {
      let li = document.createElement('li')
      li.id = id
      if (lazy) guessed.add(li)
      li.getBoundingClientRect = () => {
        let above = rows().slice(0, rows().indexOf(li))
        let top = above.reduce((n, row) => n + tall(row), 0) - y
        return { top, height: tall(li) } as DOMRect
      }
      return li
    }))
  }
  let sized: ResizeObserverCallback[] = [], unreported = new Set<Element>()
  let reported = 0
  // A window of its own: what is set on linkedom's is set on globalThis.
  if (lazy) {
    Object.defineProperty(document, 'defaultView', {
      value: Object.assign(new EventTarget(), {
        MutationObserver: document.defaultView!.MutationObserver,
        ResizeObserver: class {
          constructor(fn: ResizeObserverCallback) {
            sized.push(fn)
          }
          observe(el: Element) {
            unreported.add(el)
          }
          unobserve(el: Element) {
            unreported.delete(el)
          }
          disconnect() {}
        },
      }),
    })
  }
  put(['a', 'b', 'c', 'd', 'e'])
  guessed.clear()
  let held = anchored(pane, { content: list, rows, edge, counts })
  return {
    // A redraw, then the change heard, as a MutationObserver hears it.
    put: (ids: string[]) => (put(ids), held.hold()),
    // the reader scrolling, a wheel turned first
    scroll: (to: number) => {
      pane.dispatchEvent(new Event('wheel'))
      pane.scrollTop = to
      pane.dispatchEvent(new Event('scroll'))
    },
    // the browser's next frame: rows laid out whole, then sizes reported
    frame: () => {
      guessed.clear()
      if (!unreported.size && height() == reported) return
      reported = height()
      unreported.clear()
      for (let fn of sized) fn([], {} as ResizeObserver)
    },
    held,
    top: () => pane.scrollTop,
  }
}

test('a list whose newest come at its top shows them to a reader at the top, and holds one further down', () => {
  let p = pane('start')
  p.put(['z', 'a', 'b', 'c', 'd', 'e'])
  equal([p.top(), p.held.follows()], [0, true])
  p.scroll(150)
  equal(p.held.follows(), false)
  p.put(['x', 'y', 'z', 'a', 'b', 'c', 'd', 'e'])
  equal(p.top(), 350)
  p.scroll(0)
  equal(p.held.follows(), true)
})

test('a list whose newest come at its end follows it until its reader leaves', () => {
  let p = pane('end')
  equal(p.top(), 200)
  p.put(['a', 'b', 'c', 'd', 'e', 'f'])
  equal(p.top(), 300)
  p.scroll(120)
  p.put(['z', 'a', 'b', 'c', 'd', 'e', 'f', 'g'])
  equal([p.top(), p.held.follows()], [220, false])
  p.held.newest()
  equal([p.top(), p.held.follows()], [500, true])
})

test('items arriving at the edge its reader left are unseen when they count, until the reader is back', () => {
  let p = pane('end', (row) => !row.id.startsWith('step'))
  p.scroll(100)
  p.put(['z', 'a', 'b', 'c', 'd', 'e', 'step1'])
  equal(p.held.unseen(), false)
  p.put(['z', 'a', 'b', 'c', 'd', 'e', 'step1', 'f'])
  equal(p.held.unseen(), true)
  p.held.newest()
  equal(p.held.unseen(), false)
  p.put(['z', 'a', 'b', 'c', 'd', 'e', 'step1', 'f', 'g'])
  equal(p.held.unseen(), false)
})

test('an item new among those the reader knew, as items regroup, is no arrival', () => {
  let p = pane('end')
  p.scroll(0)
  p.put(['a', 'bc', 'd', 'e'])
  equal([p.held.follows(), p.held.unseen()], [false, false])
  p.put(['a', 'bc', 'd', 'e', 'f'])
  equal(p.held.unseen(), true)
})

test('rows drawn again, short until the browser lays them out, put a reader following the end back at it once laid out', () => {
  let p = pane('end', undefined, true)
  p.frame()
  equal(p.top(), 200)
  p.put(['a', 'b', 'c', 'd', 'e'])
  equal(p.top(), 0)
  p.frame()
  equal([p.top(), p.held.follows()], [200, true])
})

test('a reader held above rows drawn again is not taken to follow the end the browser clamped them to', () => {
  let p = pane('end', undefined, true)
  p.frame()
  p.scroll(100)
  p.put(['a', 'b', 'c', 'd', 'e'])
  p.frame()
  equal([p.top(), p.held.follows()], [100, false])
})
