import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { fitList, fitScript } from './fit-list.ts'

test('a fitted list leaves room for the rest of the sidebar and reveals overflow on request', () => {
  let apps = Array.from(
    { length: 8 },
    (_, i) => `<a href="/app-${i + 1}">App ${i + 1}</a>`,
  ).join('')
  let { document, window } = parseHTML(
    `<aside data-fit-scroll><nav data-fit-list>${apps}
      <button data-fit-more hidden aria-expanded="false"><span data-fit-label>More</span></button>
    </nav><footer>Settings</footer></aside>`,
  )
  let view = document.querySelector<HTMLElement>('aside')!
  let list = document.querySelector<HTMLElement>('nav')!
  let footer = document.querySelector<HTMLElement>('footer')!
  let more = list.querySelector<HTMLButtonElement>('button')!
  let rows = [...list.querySelectorAll('a')]
  let height = 380
  let scroll = 0
  let changed = () => {}
  let next = 0
  let frames = new Map<number, () => void>()
  let draw = () => {
    let pending = [...frames.values()]
    frames.clear()
    for (let fit of pending) fit()
  }
  let win = {
    getComputedStyle: () => ({ paddingBottom: '10px' }),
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
  let visible = () => [...rows, more].filter((row) => !row.hidden)
  let box = (bottom: number) => ({ top: 0, bottom }) as DOMRect
  Object.defineProperties(view, {
    clientHeight: { get: () => height },
    clientTop: { value: 0 },
    scrollTop: { get: () => scroll },
    getBoundingClientRect: { value: () => box(height) },
  })
  for (let row of [...rows, more]) {
    row.getBoundingClientRect = () =>
      box(130 + visible().indexOf(row) * 32 - scroll)
  }
  footer.getBoundingClientRect = () => box(148 + visible().length * 32 - scroll)
  let stop = fitList(list, win)
  let said = () => visible().map((row) => row.textContent)
  let press = () => more.dispatchEvent(new window.Event('click'))
  assertEquals(said(), ['App 1', 'App 2', 'App 3', 'App 4', 'App 5', 'More'])
  press()
  assertEquals(said(), [...rows.map((row) => row.textContent), 'Less'])
  assertEquals(more.getAttribute('aria-expanded'), 'true')
  height = 280
  scroll = 115
  changed()
  draw()
  press()
  assertEquals(said(), ['App 1', 'App 2', 'More'])
  assertEquals(more.getAttribute('aria-expanded'), 'false')
  height = 445
  changed()
  changed()
  assertEquals(said(), ['App 1', 'App 2', 'More'])
  assertEquals(frames.size, 1)
  draw()
  assertEquals(said(), rows.map((row) => row.textContent))
  changed()
  stop()
  assertEquals(frames.size, 0)
})

test('the list is fitted by its script as the page is drawn, before the module comes', () => {
  let apps = Array.from({ length: 8 }, (_, i) => `<a>App ${i + 1}</a>`).join('')
  let { document } = parseHTML(
    `<aside data-fit-scroll><div class="paper"><nav data-fit-list>${apps}
      <button data-fit-more hidden aria-expanded="false"><span data-fit-label>More</span></button>
    </nav><footer>Settings</footer><script></script></div></aside>`,
  )
  let view = document.querySelector<HTMLElement>('aside')!
  let paper = document.querySelector<HTMLElement>('.paper')!
  let list = document.querySelector<HTMLElement>('nav')!
  let more = list.querySelector<HTMLElement>('button')!
  let rows = [...list.querySelectorAll('a')]
  let shown = () => [...rows, more].filter((row) => !row.hidden)
  let box = (bottom: number) => ({ top: 0, bottom }) as DOMRect
  Object.defineProperties(view, {
    clientHeight: { value: 380 },
    clientTop: { value: 0 },
    scrollTop: { value: 0 },
    getBoundingClientRect: { value: () => box(380) },
  })
  for (let row of [...rows, more]) {
    row.getBoundingClientRect = () => box(130 + shown().indexOf(row) * 32)
  }
  paper.getBoundingClientRect = () => box(148 + shown().length * 32)
  // As the page runs it: the function's own text, alone, from its script.
  let script = document.querySelector('script')!
  new Function('document', 'window', fitScript())(
    { currentScript: script },
    { getComputedStyle: () => ({ paddingBottom: '10px' }) },
  )
  assertEquals(shown().map((row) => row.textContent), [
    'App 1',
    'App 2',
    'App 3',
    'App 4',
    'App 5',
    'More',
  ])
})

test('a list drawn again whole is fitted before the frame that would show it', async () => {
  let apps = Array.from({ length: 8 }, (_, i) => `<a>App ${i + 1}</a>`).join('')
  let { document, MutationObserver } = parseHTML(
    `<aside data-fit-scroll><nav data-fit-list>${apps}
      <button data-fit-more hidden aria-expanded="false"><span data-fit-label>More</span></button>
    </nav><footer>Settings</footer></aside>`,
  )
  let view = document.querySelector<HTMLElement>('aside')!
  let list = document.querySelector<HTMLElement>('nav')!
  let footer = document.querySelector<HTMLElement>('footer')!
  let more = list.querySelector<HTMLElement>('button')!
  let rows = [...list.querySelectorAll('a')]
  let shown = () => [...rows, more].filter((row) => !row.hidden)
  let box = (bottom: number) => ({ top: 0, bottom }) as DOMRect
  Object.defineProperties(view, {
    clientHeight: { value: 380 },
    clientTop: { value: 0 },
    scrollTop: { value: 0 },
    getBoundingClientRect: { value: () => box(380) },
  })
  for (let row of [...rows, more]) {
    row.getBoundingClientRect = () => box(130 + shown().indexOf(row) * 32)
  }
  footer.getBoundingClientRect = () => box(148 + shown().length * 32)
  let frames: (() => void)[] = []
  let stop = fitList(
    list,
    {
      getComputedStyle: () => ({ paddingBottom: '10px' }),
      requestAnimationFrame: (run: () => void) => frames.push(run),
      cancelAnimationFrame: () => {},
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      MutationObserver,
    } as unknown as Parameters<typeof fitList>[1],
  )
  assertEquals(shown().length, 6)
  // The side drawn again from its rows: every row shown, as its markup says.
  for (let row of rows) row.hidden = false
  await Promise.resolve()
  assertEquals(shown().length, 6, 'fitted before any frame')
  assertEquals(frames.length, 0)
  stop()
})
