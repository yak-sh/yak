import { act } from '@yaks/react/testing'
import { equal, lend, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { palette } from './palette.ts'
import type { Search } from './jump.ts'
import { bindPalette } from './palette-keys.ts'

let page = () => {
  let { document, Event } = parseHTML(`<html><body>
    <header class="Toolbar"><input type="search" value="Inbox">
      <button data-jump><span>Search everywhere</span></button></header>
    <textarea></textarea><select></select><div contenteditable><em></em></div>
    <label role="textbox"></label>
  </body></html>`)
  let key = (target: Element, key: string, mods = {}) =>
    !target.dispatchEvent(Object.assign(
      new Event('keydown', { bubbles: true, cancelable: true }),
      { key, ...mods },
    ))
  let get = (selector: string) => document.querySelector<HTMLElement>(selector)!
  return { document, Event, key, get }
}

test('slash leaves fields alone, Ctrl/Cmd-K works anywhere, and the title bar carries its query', () => {
  let { document, key, get } = page()
  let queries: string[] = []
  let bind = () => bindPalette(document, (q) => queries.push(q))
  bind()
  bind()
  for (let field of ['textarea', 'input', 'select', 'em', 'label']) {
    equal(key(get(field), '/'), false)
  }
  equal(key(get('input'), 'k', { isComposing: true, ctrlKey: true }), false)
  equal(key(document.body, 'k', { altKey: true }), false)
  equal(key(document.body, '/'), true)
  equal(key(get('textarea'), 'k', { ctrlKey: true }), true)
  equal(key(get('input'), 'k', { metaKey: true }), true)
  get('span').click()
  equal(queries, ['', '', '', 'Inbox'])
})

let inbox = { title: 'Inbox', href: '/inbox', group: 'Updates' }
let index = { title: 'Index', href: '/index', group: 'Docs' }

type Pending = { q: string; signal: AbortSignal; show: Parameters<Search>[2] }

let withPalette = async (
  run: (
    p: ReturnType<typeof page> & {
      opened: string[]
      field: () => HTMLInputElement
      requests: Pending[]
    },
  ) => Promise<void>,
) => {
  let p = page()
  let { document, get } = p
  let back = lend('document', document)
  let create = document.createElement.bind(document)
  // Linkedom leaves native dialogs and text selection to its host.
  document.createElement = ((tag: string) => {
    let element = create(tag)
    if (tag == 'dialog') {
      Object.assign(element, {
        showModal: () => element.setAttribute('open', ''),
        close: () => element.removeAttribute('open'),
      })
    }
    if (tag == 'input') Object.assign(element, { select: () => {} })
    return element
  }) as typeof document.createElement
  let requests: Pending[] = []
  let opened: string[] = []
  let field = () => get('dialog input') as HTMLInputElement
  document.addEventListener('click', (e) => {
    let link = (e.target as Element).closest('a')
    if (!link) return
    e.preventDefault()
    opened.push(link.href)
  })
  bindPalette(
    document,
    palette(document, () => (q, signal, show) => {
      requests.push({ q, signal, show })
      show([inbox, index])
      return Promise.resolve()
    }),
  )
  try {
    await run({ ...p, requests, field, opened })
  } finally {
    await act(() => {
      document.dispatchEvent(new p.Event('yak-leave'))
    })
    back()
  }
}

test('the field comes first in tab order, keeps the full active label, and tapping outside closes search', () =>
  withPalette(async ({ get, document, field, key, requests }) => {
    await act(() => {
      key(document.body, '/')
    })
    let first = get('dialog :is(button, input):not([tabindex="-1"])')
    equal(first == field(), true)
    let title =
      'Which plants should move to the south side of the garden next spring?'
    let group = 'Conversation · Garden'
    await act(() => requests[0].show([{ ...inbox, title, group }]))
    let id = field().getAttribute('aria-activedescendant')!
    equal(document.getElementById(id)?.textContent, title + group)
    await act(() => get('button[aria-label="Close search"]').click())
    equal(document.querySelector('dialog'), null)
  }))

test('an excerpt marks the matched words in the same option that opens the conversation', () =>
  withPalette(async ({ get, document, field, key, requests, opened }) => {
    await act(() => {
      key(document.body, '/')
    })
    let chat = {
      title: 'Planning next spring',
      group: 'Conversation · Garden',
      href: '/chat#row-2',
      subtitle: '…move the \x01tomatoes\x02 beside the \x01fence\x02.',
    }
    await act(() => requests[0].show([inbox, chat]))
    await act(() => {
      key(field(), 'ArrowDown')
    })
    let option = get('[aria-selected=true]')
    equal(
      option.textContent,
      chat.title + chat.group + '…move the tomatoes beside the fence.',
    )
    equal([...option.querySelectorAll('mark')].map((m) => m.textContent), [
      'tomatoes',
      'fence',
    ])
    await act(() => {
      key(field(), 'Enter')
    })
    equal(opened, [chat.href])
  }))

test('arrows keep the chosen destination as more matches arrive, Enter follows its link', () =>
  withPalette(async ({ get, document, field, key, opened, requests }) => {
    await act(() => {
      key(document.body, '/')
    })
    equal(get('[aria-selected=true]').textContent, 'InboxUpdates')
    await act(() => {
      key(field(), 'ArrowDown')
    })
    equal(get('[aria-selected=true]').textContent, 'IndexDocs')
    await act(() => requests[0].show([index, inbox]))
    equal(get('[aria-selected=true]').textContent, 'IndexDocs')
    await act(() => {
      key(field(), 'Enter')
    })
    equal(opened, ['/index'])
    equal(document.querySelector('dialog'), null)
    equal(requests[0].signal.aborted, true)
  }))

test('a new search and Escape discard pending results, clicking a result after reopening follows it', () =>
  withPalette(
    async ({ get, document, field, key, Event, opened, requests }) => {
      await act(() => get('span').click())
      equal(field().value, 'Inbox')
      await act(() => {
        field().value = 'ind'
        field().dispatchEvent(new Event('input', { bubbles: true }))
      })
      equal(requests.map(({ q, signal }) => [q, signal.aborted]), [[
        'Inbox',
        true,
      ], ['ind', false]])
      await act(() => requests[0].show([]))
      equal(get('[aria-selected=true]').textContent, 'InboxUpdates')
      await act(() => {
        key(field(), 'Escape')
      })
      equal(document.querySelector('dialog'), null)
      equal(requests[1].signal.aborted, true)
      await act(() => {
        key(document.body, 'k', { metaKey: true })
      })
      await act(() => get('[role=option]').click())
      equal(opened, ['/inbox'])
    },
  ))
