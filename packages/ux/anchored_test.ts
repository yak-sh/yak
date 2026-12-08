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
  onFollow?: (follow: boolean) => string[] | undefined,
) => {
  let { document, Event } = parseHTML(
    '<html><body><main id="pane"><ul id="list"></ul></main></body></html>',
  )
  let pane = document.getElementById('pane') as HTMLElement
  let list = document.getElementById('list')!
  let rows = () => [...list.children]
  let guessed = new Set<Element>()
  // rows laid out taller than the rest, by id
  let grown = new Map<string, number>()
  let tall = (row: Element) => guessed.has(row) ? 40 : grown.get(row.id) ?? 100
  let y = 0, shown = 300
  let height = () => rows().reduce((n, row) => n + tall(row), 0)
  let clamp = (v: number) => Math.max(0, Math.min(v, height() - shown))
  Object.defineProperties(pane, {
    clientTop: { value: 0 },
    clientHeight: { get: () => shown },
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
  let reported = 0, reportedPane = 0
  let frames = new Map<number, FrameRequestCallback>(), next = 0
  let runFrame = () => {
    let due = [...frames.values()]
    frames.clear()
    for (let f of due) f(0)
  }
  let deliver = () => {
    guessed.clear()
    if (!unreported.size && height() == reported && shown == reportedPane) {
      return
    }
    reported = height()
    reportedPane = shown
    unreported.clear()
    for (let fn of sized) fn([], {} as ResizeObserver)
  }
  // A window of its own: what is set on linkedom's is set on globalThis.
  if (lazy) {
    Object.defineProperty(document, 'defaultView', {
      value: Object.assign(new EventTarget(), {
        MutationObserver: document.defaultView!.MutationObserver,
        requestAnimationFrame: (
          fn: FrameRequestCallback,
        ) => (frames.set(++next, fn), next),
        cancelAnimationFrame: (id: number) => frames.delete(id),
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
  let held = anchored(pane, {
    content: list,
    rows,
    edge,
    counts,
    onFollow: (follow) => {
      let ids = onFollow?.(follow)
      if (ids) put(ids)
    },
  })
  return {
    // A redraw, then the change heard, as a MutationObserver hears it.
    put: (ids: string[]) => (put(ids), held.hold()),
    // the reader scrolling, a wheel turned first
    scroll: (to: number) => {
      pane.dispatchEvent(new Event('wheel'))
      pane.scrollTop = to
      pane.dispatchEvent(new Event('scroll'))
    },
    // the reader's scroll before the browser tells of it with the next frame
    drag: (to: number) => {
      pane.dispatchEvent(new Event('wheel'))
      pane.scrollTop = to
    },
    // a row laid out at another height, with nothing put in or taken out
    grow: (id: string, to: number) => grown.set(id, to),
    // The browser runs frame callbacks before laying out and reporting sizes.
    frame: () => (runFrame(), deliver()),
    deliver,
    runFrame,
    pendingFrames: () => frames.size,
    held,
    resize: (to: number) => shown = to,
    top: () => pane.scrollTop,
    height,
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
  p.deliver()
  // Scrolling during delivery can reveal and lay out other observed rows.
  equal(p.top(), 0, 'delivering sizes must not scroll the pane')
  p.runFrame()
  equal([p.top(), p.held.follows()], [200, true])
})

test('a reader held above rows drawn again is not taken to follow the end the browser clamped them to', () => {
  let p = pane('end', undefined, true)
  p.frame()
  p.scroll(100)
  p.put(['a', 'b', 'c', 'd', 'e'])
  p.frame()
  p.frame()
  equal([p.top(), p.held.follows()], [100, false])
})

test('stopping an anchored list cancels a hold queued by a resize', () => {
  let p = pane('end', undefined, true)
  p.frame()
  p.put(['a', 'b', 'c', 'd', 'e'])
  p.deliver()
  p.held.stop()
  equal(p.pendingFrames(), 0)
  p.runFrame()
  equal(p.top(), 0)
})

test('a panel that grows to fit its transcript can redraw on follow, but not during resize delivery', () => {
  let p = pane(
    'end',
    undefined,
    true,
    (follow) => follow ? ['a', 'b', 'c', 'd', 'e', 'f'] : undefined,
  )
  p.frame()
  p.scroll(100)
  equal(p.held.follows(), false)
  p.resize(400)
  p.deliver()
  p.resize(450)
  p.deliver()
  equal([p.held.follows(), p.height()], [false, 500])
  equal(p.pendingFrames(), 1)
  p.runFrame()
  equal(p.held.follows(), true)
  // The redraw puts in another row. It gets its first full layout now.
  p.deliver()
  equal(p.height(), 600)
  p.runFrame()
  equal(p.top(), 150)
})

test('a row above laid out taller while the reader scrolls moves nothing they read', () => {
  let p = pane('end')
  p.put(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
  p.scroll(300)
  p.grow('b', 300)
  p.scroll(250)
  equal([p.top(), p.held.follows()], [450, false])
})

test('a line arriving before a scroll up is told of leaves the reader where they scrolled', () => {
  let p = pane('end')
  p.put(['a', 'b', 'c', 'd', 'e', 'f'])
  p.drag(180)
  p.put(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  equal([p.top(), p.held.follows()], [180, false])
})

test('a row above reported taller puts a reader away from the end back before the frame paints', () => {
  let p = pane('end', undefined, true)
  p.frame()
  p.scroll(100)
  p.grow('a', 200)
  p.deliver()
  equal(p.top(), 200)
})
