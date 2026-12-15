import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { fitList, fitScript } from './fit-list.ts'

/** A side with eight apps in a list whose box the page makes `room` tall,
 * its rows 32 apart from 130 down, More one row below the last shown. */
let side = (room: number) => {
  let apps = Array.from({ length: 8 }, (_, i) => `<a>App ${i + 1}</a>`).join('')
  let { document, window, MutationObserver } = parseHTML(
    `<aside data-fit-scroll><nav data-fit-list>${apps}
      <button data-fit-more hidden aria-expanded="false"><span data-fit-label>More</span></button>
    </nav><footer>Settings</footer><script></script></aside>`,
  )
  let view = document.querySelector<HTMLElement>('aside')!
  let list = document.querySelector<HTMLElement>('nav')!
  let more = list.querySelector<HTMLButtonElement>('button')!
  let rows = [...list.querySelectorAll('a')]
  let shown = () => [...rows, more].filter((row) => !row.hidden)
  let box = (bottom: number) => ({ top: 0, bottom }) as DOMRect
  Object.defineProperty(view, 'clientHeight', { value: 800 })
  Object.defineProperties(list, {
    clientTop: { value: 0 },
    clientHeight: { get: () => room, configurable: true },
    getBoundingClientRect: { value: () => box(room), configurable: true },
  })
  for (let row of [...rows, more]) {
    row.getBoundingClientRect = () => box(130 + shown().indexOf(row) * 32)
  }
  return {
    document,
    window,
    MutationObserver,
    list,
    more,
    rows,
    style: () => ({ borderBottomWidth: '0px', paddingBottom: '10px' }),
    said: () => shown().map((row) => row.textContent),
    resize: (to: number) => room = to,
  }
}

let five = ['App 1', 'App 2', 'App 3', 'App 4', 'App 5', 'More']

test('a fitted list keeps whole rows in its box and reveals the rest on request', () => {
  let at = side(330)
  let changed = () => {}
  let next = 0
  let frames = new Map<number, () => void>()
  let draw = () => {
    let pending = [...frames.values()]
    frames.clear()
    for (let fit of pending) fit()
  }
  let win = {
    getComputedStyle: at.style,
    requestAnimationFrame: (fit: () => void) => {
      frames.set(next, fit)
      return next++
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    ResizeObserver: class {
      constructor(fit: () => void) {
        changed = fit
      }
      observe() {}
      disconnect() {}
    },
  } as unknown as Parameters<typeof fitList>[1]
  let all = at.rows.map((row) => row.textContent)
  let press = () => at.more.dispatchEvent(new at.window.Event('click'))
  let stop = fitList(at.list, win)
  assertEquals(at.said(), five)
  press()
  assertEquals(at.said(), [...all, 'Less'])
  assertEquals(at.more.dataset.tip, 'Less')
  assertEquals(at.more.getAttribute('aria-expanded'), 'true')
  at.resize(230)
  changed()
  draw()
  assertEquals(at.said(), [...all, 'Less'], 'open, the list stays whole')
  press()
  assertEquals(at.said(), ['App 1', 'App 2', 'More'])
  assertEquals(at.more.getAttribute('aria-expanded'), 'false')
  at.resize(400)
  changed()
  changed()
  assertEquals(at.said(), ['App 1', 'App 2', 'More'])
  assertEquals(frames.size, 1)
  draw()
  assertEquals(at.said(), all)
  changed()
  stop()
  assertEquals(frames.size, 0)
})

test('the list is fitted by its script as the page is drawn, before the module comes', () => {
  let at = side(330)
  // As the page runs it: the function's own text, alone, from its script.
  new Function('document', 'window', fitScript())(
    { currentScript: at.document.querySelector('script') },
    { getComputedStyle: at.style },
  )
  assertEquals(at.said(), five)
})

test('a list drawn again whole is fitted before the frame that would show it', async () => {
  let at = side(330)
  let frames: (() => void)[] = []
  let stop = fitList(
    at.list,
    {
      getComputedStyle: at.style,
      requestAnimationFrame: (run: () => void) => frames.push(run),
      cancelAnimationFrame: () => {},
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      MutationObserver: at.MutationObserver,
    } as unknown as Parameters<typeof fitList>[1],
  )
  assertEquals(at.said(), five)
  // The side drawn again from its rows: every row shown, as its markup says.
  for (let row of at.rows) row.hidden = false
  await Promise.resolve()
  assertEquals(at.said(), five, 'fitted before any frame')
  assertEquals(frames.length, 0)
  stop()
})

test('a list fitted again as the last fit left it, in the same room, is not written', () => {
  let at = side(330)
  let fit = () =>
    new Function('document', 'window', fitScript())(
      { currentScript: at.document.querySelector('script') },
      { getComputedStyle: at.style },
    )
  let writes = 0
  for (let row of [...at.rows, at.more]) {
    let own = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(row),
      'hidden',
    ) ??
      Object.getOwnPropertyDescriptor(
        at.window.HTMLElement.prototype,
        'hidden',
      )!
    Object.defineProperty(row, 'hidden', {
      get: () => own.get!.call(row),
      set: (to) => (writes++, own.set!.call(row, to)),
    })
  }
  let written = () => [writes, writes = 0][0]
  fit()
  assertEquals(written() > 0, true)
  fit()
  assertEquals(written(), 0)
  at.resize(230)
  fit()
  assertEquals(at.said(), ['App 1', 'App 2', 'More'])
})

test('repeated fits do not move the sidebar when all rows fit in a fractional box', () => {
  let at = side(364)
  // The last row ends at 354px. The actual content box ends at 354.25,
  // but adding clientHeight (364) to the top and subtracting the padding
  // gives 353.75. When More shows, the sidebar's flex rules grow the box.
  Object.defineProperties(at.list, {
    clientHeight: { get: () => at.more.hidden ? 364 : 674 },
    getBoundingClientRect: {
      value: () => ({ top: -.25, bottom: at.more.hidden ? 364.25 : 674.25 }),
    },
  })
  let fit = new Function('document', 'window', fitScript())
  let bottoms = Array.from({ length: 4 }, () => {
    fit(
      { currentScript: at.document.querySelector('script') },
      { getComputedStyle: at.style },
    )
    return at.list.getBoundingClientRect().bottom
  })
  assertEquals(bottoms, [364.25, 364.25, 364.25, 364.25])
  assertEquals(at.said(), at.rows.map((row) => row.textContent))
})
