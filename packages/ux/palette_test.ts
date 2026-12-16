import { act } from '@yaks/react/testing'
import { equal, lend, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { palette } from './palette.ts'
import type { Destination, Search } from './jump.ts'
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
      picked: [string, Destination][]
      field: () => HTMLInputElement
      requests: Pending[]
    },
  ) => Promise<void>,
) => {
  let p = page()
  let { document, get } = p
  // Linkedom's window reads what it lacks from the global one, which another
  // test may have given a history; these pages have none of their own.
  for (let name of ['history', 'location']) {
    Object.defineProperty(document.defaultView, name, {
      configurable: true,
      value: undefined,
    })
  }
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
  let picked: [string, Destination][] = []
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
    }, (q, row) => picked.push([q, row])),
  )
  try {
    await run({ ...p, requests, field, opened, picked })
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
    let group = 'Conversation'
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
      group: 'Conversation',
      fullText: true,
      href: '/chat#row-2',
      subtitle: '…move the \x01tomatoes\x02 beside the \x01fence\x02.',
    }
    let page = { ...inbox, group: 'Page', subtitle: 'Your account' }
    await act(() => requests[0].show([page, chat]))
    equal(get('[role=option]').textContent, 'InboxPageYour account')
    equal(document.querySelectorAll('[role=option]').length, 2)
    await act(() => {
      key(field(), 'ArrowDown')
    })
    let option = get('[aria-selected=true]')
    equal(get('hr').nextElementSibling === option, true)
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

test('the chosen shortcut runs after closing and may fall back to its link', () =>
  withPalette(
    async ({ get, document, key, requests, field, opened, picked }) => {
      let runs = 0
      let invite = {
        title: 'Invite a friend',
        href: '/invite',
        group: 'Action',
        run: () => {
          equal(document.querySelector('dialog'), null)
          return ++runs == 1
        },
      }
      await act(() => get('span').click())
      await act(() => requests[0].show([invite]))
      await act(() => {
        key(field(), 'Enter')
      })
      equal(picked, [['Inbox', invite]])
      equal(runs, 1)
      equal(opened, [])
      await act(() => {
        key(document.body, '/')
      })
      await act(() => requests[1].show([invite]))
      await act(() => get('[role=option]').click())
      equal(runs, 2)
      equal(opened, [invite.href])
    },
  ))

test('clearing the palette cancels the query and shows the opening choices', () =>
  withPalette(async ({ get, field, requests }) => {
    await act(() => get('span').click())
    await act(() => get('dialog [data-tip="Clear search"]').click())
    equal(field().value, '')
    equal(requests.map(({ q, signal }) => [q, signal.aborted]), [
      ['Inbox', true],
      ['', false],
    ])
  }))
