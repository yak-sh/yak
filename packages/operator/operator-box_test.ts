// The box's files: an empty one is never held, and the box says so by name.
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { markup } from '@yaks/html'
import { browserDrafts } from '@yaks/draft/browser'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { Ask, within } from './operator-box.ts'
import { mountAsk } from './operator-box-browser.ts'

// A file of `size` bytes; an empty one has none.
let file = (name: string, size = 3) => new File(['x'.repeat(size)], name)

test('an empty file is left out by name, and the files around it are held', () => {
  let { kept, left } = within(
    [file('a.png'), file('empty.txt', 0), file('b.pdf')],
    { count: 10 },
  )
  equal(
    [kept.map((f) => f.name), left],
    [['a.png', 'b.pdf'], 'empty.txt is empty, so it was left out.'],
  )
})

test('empty files are named together and do not count toward the most', () => {
  let { kept, left } = within(
    [file('x.txt', 0), file('y.txt', 0), file('p.txt'), file('q.txt')],
    { count: 2 },
  )
  equal(
    [kept.map((f) => f.name), left],
    [['p.txt', 'q.txt'], 'x.txt and y.txt are empty, so they were left out.'],
  )
})

test('an empty file is named before the files past the most', () => {
  let { kept, left } = within(
    [file('x.txt', 0), file('p.txt'), file('q.txt'), file('r.txt')],
    { count: 2 },
  )
  equal(
    [kept.map((f) => f.name), left],
    [
      ['p.txt', 'q.txt'],
      'x.txt is empty, so it was left out. Up to 2 files go at a time, so the rest were left out.',
    ],
  )
})

// What a browser's DataTransfer holds of files: files in, a list out.
class Held {
  list: File[] = []
  items = { add: (f: File) => this.list.push(f) }
  get files() {
    return this.list
  }
}

// The box as a person drives it: what they pick, drop and send, and what it says.
type Box = {
  pick: (...list: File[]) => void
  drop: (...list: File[]) => void
  submit: () => void
  held: () => string[]
  said: () => string | null | undefined
  sent: () => number
}

let place = 'operator:files'
let asking = {
  at: '/manage/clerk/operator',
  here: '/clerk/operator',
  operator: 'Elihu',
  request: mint(),
  base: '',
  count: 10,
  reads: ['application/pdf'],
}

// The box mounted over what the server drew, as the page mounts it. Its
// renderer writes through the global document, so the page's globals are set
// while the box is mounted and used, and the box is closed before they are
// restored.
let boxTest = (name: string, run: (b: Box) => void) =>
  test(name, () => {
    let { document, window } = parseHTML(
      '<html><body><section data-talk-view><div data-ask></div></section></body></html>',
    )
    let root = document.querySelector('[data-ask]')!
    root.innerHTML = markup(h(Ask, { asking, place }))
    let input = root.querySelector<HTMLInputElement>('input[type=file]')!
    let form = root.querySelector<HTMLFormElement>('#ask')!
    let field = root.querySelector<HTMLTextAreaElement>('[name=say]')!
    let files: File[] = []
    Object.defineProperty(input, 'files', {
      get: () => files,
      set: (next: File[]) => {
        files = next
      },
    })
    let event = (type: string, extra: Record<string, unknown> = {}) =>
      Object.assign(
        new window.Event(type, { bubbles: true, cancelable: true }),
        extra,
      )
    let sent: unknown[] = []
    let globals = { document, DataTransfer: Held }
    let prior = Object.keys(globals).map((key) =>
      [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
    )
    let asked: ReturnType<typeof mountAsk> | undefined
    try {
      for (let [key, value] of Object.entries(globals)) {
        Object.defineProperty(globalThis, key, { value, configurable: true })
      }
      asked = mountAsk({
        root,
        asking,
        drafts: browserDrafts(null, 'files', { stash: false }),
        place,
        onSend: (b) => {
          sent.push(b)
        },
      })
      run({
        pick: (...list) => {
          files = list
          input.dispatchEvent(event('change'))
        },
        drop: (...list) => {
          field.dispatchEvent(
            event('drop', { dataTransfer: { types: ['Files'], files: list } }),
          )
        },
        submit: () => {
          form.dispatchEvent(event('submit'))
        },
        held: () => files.map((f) => f.name),
        said: () => root.querySelector('.Drop_Said')?.textContent,
        sent: () => sent.length,
      })
    } finally {
      asked?.close()
      for (let [key, descriptor] of prior) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    }
  })

boxTest(
  'an empty file picked is not held, and the box says so by name',
  (b) => {
    b.pick(file('notes.txt', 0))
    equal([b.held(), b.said()], [[], 'notes.txt is empty, so it was left out.'])
  },
)

boxTest(
  'an empty file dropped with others is left out, and the rest are held',
  (b) => {
    b.drop(file('notes.txt', 0), file('agenda.pdf'))
    equal(
      [b.held(), b.said()],
      [['agenda.pdf'], 'notes.txt is empty, so it was left out.'],
    )
  },
)

boxTest(
  'a box holding only an empty file sends nothing; with a file held, it sends',
  (b) => {
    b.pick(file('notes.txt', 0))
    b.submit()
    equal(b.sent(), 0)
    b.pick(file('agenda.pdf'))
    b.submit()
    equal(b.sent(), 1)
  },
)
