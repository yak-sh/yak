import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { parseHTML } from 'linkedom'
import { equal, lend, ok, test } from '@yaks/testing'
import { Repl } from './repl.ts'
import { type Answer, request, type RpcClient } from './rpc.ts'

let TOOLS = [
  {
    name: 'note_save',
    description: 'Save a note.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, pin: { type: 'boolean' } },
      required: ['title'],
    },
    annotations: { destructiveHint: false },
  },
  { name: 'note_erase', inputSchema: { type: 'object' } },
]

let LISTS: Record<string, unknown[]> = {
  'tools/list': TOOLS,
  'resources/list': [{ uri: 'notes://guide/start', name: 'start' }],
  'prompts/list': [{
    name: 'tidy',
    arguments: [{ name: 'what', required: true }],
  }],
}

// A server answering the three lists, and every call with all three parts of a
// tool's reply.
let server = () => {
  let sent: Record<string, unknown>[] = []
  let n = 0
  let answer = (method: string, params?: Record<string, unknown>): Answer => ({
    request: request(++n, method, params),
    status: 200,
    response: {
      result: {
        content: [{ type: 'text', text: 'no room' }],
        structuredContent: { saved: 0 },
        isError: true,
      },
    },
    text: '',
  })
  let client: RpcClient = {
    next: () => n + 1,
    send: (method, params) => {
      sent.push({ method, ...params })
      return Promise.resolve(answer(method, params))
    },
    list: (method) =>
      Promise.resolve({
        items: LISTS[method] as never[],
        answer: { ...answer(method), response: { result: {} } },
      }),
  }
  return { client, sent }
}

// The view on a page of its own, at an address, over words kept in memory.
let page = async (at: string) => {
  let { document, window } = parseHTML(
    '<html><body><main></main></body></html>',
  )
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let { client, sent } = server()
  let words = new Map<string, string>()
  let heard = new Set<() => void>()
  let kept = new Map<string, string>()
  let props = {
    client,
    desk: {
      text: (place: string) => words.get(place) ?? '',
      type: (place: string, text: string) => {
        words.set(place, text)
        for (let fn of heard) fn()
      },
      follow: (fn: () => void) => {
        heard.add(fn)
        fn()
        return () => heard.delete(fn)
      },
    },
    storage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
    slot: 'calls',
    signIn: (at: string) => `/login?return=${at}`,
    leave: () => {},
  }
  let go = (at: string) => act(() => render(h(Repl, { ...props, at }), root))
  await go(at)
  let $ = (s: string) => root.querySelector(s) as HTMLElement
  let button = (label: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent == label)!
  let fire = (el: Element, type: string) =>
    act(() => {
      el.dispatchEvent(new window.Event(type, { bubbles: true }))
    })
  let type = async (s: string, text: string) => {
    let field = $(s) as HTMLTextAreaElement
    field.value = text
    await fire(field, 'input')
  }
  let close = async () => {
    await act(() => render(null, root))
    back()
  }
  return { root, go, $, button, fire, type, sent, words, close }
}

test('the form and the JSON are one value, shown as the request', async () => {
  let p = await page('tools/note_save')
  await p.type('#repl-tools-note_save-title', 'Cake')
  equal(JSON.parse((p.$('#repl-json') as HTMLTextAreaElement).value), {
    title: 'Cake',
  })
  await p.type('#repl-json', '{"title": "Pie"}')
  equal(
    (p.$('#repl-tools-note_save-title') as HTMLTextAreaElement).value,
    'Pie',
  )
  let shown = JSON.parse(p.$('.Repl_Copy .Copy_Text').textContent!)
  equal(shown.method, 'tools/call')
  equal(shown.params, { name: 'note_save', arguments: { title: 'Pie' } })
  equal(p.sent, [])
  await p.close()
})

test('a reply shows its text, its structuredContent and isError', async () => {
  let p = await page('tools/note_save')
  await p.fire(p.button('Send'), 'click')
  let parts = [...p.root.querySelectorAll('.Repl_Reply section')].map((s) => [
    s.getAttribute('aria-label'),
    s.querySelector('.Body_Source')!.textContent,
  ])
  equal(parts, [
    ['Text', 'no room'],
    ['structuredContent', '{\n  "saved": 0\n}'],
  ])
  ok(p.$('.Repl_Reply').textContent!.includes('isError: true'))
  await p.close()
})

test('a destructive call is sent only once confirmed', async () => {
  let p = await page('tools/note_erase')
  await p.fire(p.button('Send'), 'click')
  equal(p.sent, [])
  await p.fire(p.button('Send anyway'), 'click')
  equal(p.sent, [{
    method: 'tools/call',
    name: 'note_erase',
    arguments: {},
  }])
  await p.close()
})

test('a past call is listed, and runs again with its arguments edited', async () => {
  let p = await page('tools/note_save')
  await p.type('#repl-json', '{"title": "Cake"}')
  await p.fire(p.button('Send'), 'click')
  await p.go('history')
  let link = p.$('.Repl_List a')
  equal(link.textContent, 'note_save')
  await p.go(decodeURIComponent(link.getAttribute('href')!.slice(1)))
  equal(JSON.parse((p.$('#repl-json') as HTMLTextAreaElement).value), {
    title: 'Cake',
  })
  await p.type('#repl-json', '{"title": "Pie"}')
  await p.fire(p.button('Send'), 'click')
  equal(p.sent.map((s) => s.arguments), [{ title: 'Cake' }, { title: 'Pie' }])
  await p.go('history')
  equal(p.root.querySelectorAll('.Repl_List .Rows_Item').length, 2)
  await p.close()
})

test('the filter narrows the list', async () => {
  let p = await page('tools')
  await p.type('[type=search]', 'erase')
  equal(
    [...p.root.querySelectorAll('.Repl_List a')].map((a) => a.textContent),
    ['note_erase'],
  )
  await p.close()
})

test('a resource is read by its uri, and a prompt got with its arguments', async () => {
  let p = await page('resources')
  let open = () =>
    p.go(decodeURIComponent(p.$('.Repl_List a').getAttribute('href')!.slice(1)))
  await open()
  await p.fire(p.button('Read'), 'click')
  await p.go('prompts')
  await open()
  await p.type('#repl-prompts-tidy-what', 'notes')
  await p.fire(p.button('Send'), 'click')
  equal(p.sent, [
    { method: 'resources/read', uri: 'notes://guide/start' },
    { method: 'prompts/get', name: 'tidy', arguments: { what: 'notes' } },
  ])
  await p.close()
})
