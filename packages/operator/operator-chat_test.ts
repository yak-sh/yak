import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { mint } from '@yaks/graph'
import { act } from '@yaks/react/testing'
import { render } from '@yaks/react/draw'
import { equal, lend, test } from '@yaks/testing'
import { type Chat, conversation } from '@yaks/ux/conversation'
import { OperatorChat, type OperatorChatProps } from './operator-chat.ts'

let open = (reply: (req: Request) => Response | Promise<Response>) => {
  let { document, Event } = parseHTML(
    '<html><head><base href="https://host.test/play/demos/"><script data-yak-at="/play/"></script></head><body><main></main></body></html>',
  )
  let root = document.querySelector('main')!
  let back = [
    lend('document', document),
    lend('localStorage', undefined),
    lend(
      'fetch',
      async (url: URL, init: RequestInit) =>
        await reply(new Request(url, init)),
    ),
  ]
  let field = () => root.querySelector('textarea')!
  return {
    root,
    field,
    draw: (props: OperatorChatProps = {}) =>
      act(() => render(h(OperatorChat, props), root)),
    type: (text: string) =>
      act(() => {
        field().value = text
        field().dispatchEvent(new Event('input', { bubbles: true }))
      }),
    send: () =>
      act(() => {
        root.querySelector('form')!.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
      }),
    [Symbol.dispose]() {
      render(null, root)
      for (let restore of back) restore()
    },
  }
}

let frames = (...chats: Chat[]) =>
  new Response(
    chats.map((chat) => 'data: ' + JSON.stringify(chat) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )

test('an app follows a named conversation and opens the result it created', async () => {
  let agent = 'Light & sound'
  let chat: Chat = { agent, thread: mint(), lines: [] }
  let posted: unknown, requested = ''
  let props = { agent, share: '#s={eid}', instructions: 'Create a pattern.' }
  let link = 'https://host.test/play/#s=' + mint()
  using app = open(async (req) => {
    if (req.method == 'POST') {
      posted = await req.json()
      chat.lines.push({ id: mint(), from: 'user', text: 'Blink twice' })
      return Response.json({ ...chat, busy: true })
    }
    requested = req.url
    if (!req.headers.get('accept')?.includes('text/event-stream')) {
      return Response.json(chat)
    }
    if (!posted) return frames(chat)
    chat.lines.push({ id: mint(), from: 'agent', text: 'Open result', link }, {
      id: mint(),
      from: 'agent',
      text:
        '[Help](https://host.test/play/help) [Bad](javascript:alert) <script>bad()</script>',
    })
    return frames({ ...chat, busy: true }, chat)
  })
  await app.draw(props)
  equal(
    requested,
    'https://host.test/play/api/operator/chat?agent=Light+%26+sound',
  )
  await app.type('Blink twice')
  await app.send()
  equal(posted, { ...props, say: 'Blink twice', thread: chat.thread })
  equal(app.field().value, '')
  equal(
    app.root.querySelector('.Transcript_Bubble')?.textContent,
    'Blink twice',
  )
  equal(app.root.querySelector('script'), null)
  equal(
    [...app.root.querySelectorAll('a[href]')].map((a) =>
      a.getAttribute('href')
    ),
    [
      link,
      'https://host.test/play/help',
    ],
  )
  equal(await conversation(props).read(), chat)
})

test('a refused send keeps the draft, changing agent opens a separate thread', async () => {
  let chat = { agent: 'Operator', thread: mint(), lines: [] }
  let other = { ...chat, thread: mint(), agent: 'Tutor' }
  using app = open((req) =>
    req.method == 'POST'
      ? Response.json({ error: { message: 'Please try again.' } }, {
        status: 429,
      })
      : frames(new URL(req.url).search ? other : chat)
  )
  await app.draw()
  await app.type('Keep this')
  await app.send()
  equal(
    app.root.querySelector('[role=alert]')?.textContent,
    'Please try again.',
  )
  equal(app.field().value, 'Keep this')
  await app.draw({ agent: 'Tutor' })
  equal(app.field().value, '')
})

test('a signed-out visitor can follow the sign-in link instead of composing', async () => {
  let signIn = 'https://host.test/login'
  using app = open(() =>
    Response.json({ error: { message: 'Sign in first.', signIn } }, {
      status: 401,
    })
  )
  await app.draw()
  equal(app.field(), null)
  equal(app.root.querySelector('a')?.getAttribute('href'), signIn)
})

test('a visitor change hides the prior conversation and reopens under the new visitor', async () => {
  let first = {
    agent: 'Operator',
    thread: mint(),
    lines: [{ id: mint(), from: 'user' as const, text: 'Private message' }],
  }
  let current: Chat = first
  using app = open((req) => {
    if (req.method != 'POST') return frames(current)
    current = { agent: 'Operator', thread: mint(), lines: [] }
    return Response.json({ error: { message: 'Visitor changed.' } }, {
      status: 409,
    })
  })
  await app.draw()
  equal(
    app.root.querySelector('.Transcript_Bubble')?.textContent,
    'Private message',
  )
  await app.type('From the original visitor')
  await app.send()
  equal(app.field(), null)
  equal(app.root.querySelector('.Transcript_Bubble'), null)
  await act(() => app.root.querySelector('button')!.click())
  equal(app.field().value, '')
})
