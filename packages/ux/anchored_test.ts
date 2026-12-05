/** An anchored list on a linkedom pane laid out by hand: each row 100px
 * high, one under the other, and the pane 300px tall, clamped to them. */
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { anchored } from './anchored.ts'

let pane = (edge: 'start' | 'end', counts?: (row: Element) => boolean) => {
  let { document, Event } = parseHTML(
    '<html><body><main id="pane"><ul id="list"></ul></main></body></html>',
  )
  let pane = document.getElementById('pane') as HTMLElement
  let list = document.getElementById('list')!
  let rows = () => [...list.children]
  let y = 0
  let height = () => rows().length * 100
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
      li.getBoundingClientRect = () =>
        ({ top: rows().indexOf(li) * 100 - y, height: 100 }) as DOMRect
      return li
    }))
  }
  put(['a', 'b', 'c', 'd', 'e'])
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
