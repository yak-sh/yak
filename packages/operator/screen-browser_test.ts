import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { clock, equal, test } from '@yaks/testing'
import { camera } from '@yaks/feedback/capture'
import { parseHTML } from 'linkedom'
import { answerOf, call, offered } from '@yaks/extension/wire'
import { mint } from '@yaks/graph'
import { ActivityLists } from './operator-activity-view.ts'
import {
  handoffScreen,
  operatorScreen,
  screenAnswer,
} from './screen-browser.ts'

let at = '/manage/home/operator'
let here = 'https://yaks.app/home/operator'
let row = {
  id: mint(),
  title: 'Check the orchard',
  standing: 'waiting' as const,
}

let view = (url = here) => {
  let list = h(ActivityLists, {
    data: { watching: [row], activity: [] },
    space: 'home',
  })
  let { document } = parseHTML(
    '<html><head></head><body><aside class="Shell_Aside">' +
      renderToStaticMarkup(list) +
      '</aside><textarea>Draft</textarea></body></html>',
  )
  Object.defineProperty(document, 'URL', { value: url })
  Object.defineProperty(document, 'baseURI', { value: here })
  Object.defineProperty(document, 'location', { value: new URL(url) })
  return document as unknown as Document
}

class Socket extends EventTarget {
  readyState = 1
  sent: string[] = []
  send(frame: string) {
    this.sent.push(frame)
    this.dispatchEvent(new Event('sent'))
  }
  close() {
    this.readyState = 3
  }
  // The page's answer is the next frame it sends.
  async ask(tool: string, args = {}) {
    let answered = new Promise((done) =>
      this.addEventListener('sent', done, { once: true })
    )
    this.dispatchEvent(
      new MessageEvent('message', { data: call('test', tool, args) }),
    )
    await answered
    return answerOf(this.sent.at(-1))!
  }
}

test('a chat sends an outline, then answers a read and points to the displayed watch', async () => {
  let doc = view()
  let socket = new Socket()
  let stop = new AbortController()
  let page = operatorScreen(doc, at, undefined, stop.signal, (url) => {
    equal(url, 'wss://yaks.app' + at + '/ws')
    return socket as unknown as WebSocket
  })
  try {
    let message = new FormData()
    page.send(message)
    socket.dispatchEvent(new Event('open'))
    let { screen } = JSON.parse(String(message.get('context')))
    equal(offered(socket.sent[0])?.screen, screen.id)
    equal(screen.summary, 'Watching [ref=watching]')
    let read = await socket.ask('screen_read')
    let sidebar = JSON.parse(read.text!).screen.children[0]
    equal(sidebar.role, 'right sidebar')
    let watching = sidebar.children[0]
    equal(watching.purpose.includes('scheduled'), true)
    equal(read.text!.includes('Draft'), false)
    let item = await socket.ask('screen_read', { ref: row.id })
    equal(JSON.parse(item.text!).screen.data, row)
    let pointed = await socket.ask('screen_highlight', { ref: watching.ref })
    equal(pointed.text, here + '#highlight=watching')
    let target = doc.querySelector('[data-yak-highlight]')!
    equal(target.querySelector('h2')!.textContent, 'Watching')
    target.remove()
    equal(!!(await socket.ask('screen_highlight', { ref: row.id })).error, true)
    page.send(message)
    equal(JSON.parse(String(message.get('context'))).screen.summary, '')
  } finally {
    stop.abort()
  }
  equal(socket.readyState, 3)
})

test('the page a send opens lends the screen the send named, and no other page does', () => {
  let doc = view()
  let form = new FormData()
  // Another send begun before the page opens takes nothing from the first.
  handoffScreen(doc, form)
  handoffScreen(doc, new FormData())
  let request = String(form.get('request'))
  let { screen } = JSON.parse(String(form.get('context')))
  equal(screen, { id: request, summary: 'Watching [ref=watching]' })
  let stop = new AbortController()
  let lends = (sent?: string) => {
    let socket: Socket | undefined
    operatorScreen(doc, at, sent, stop.signal, () => {
      socket = new Socket()
      return socket as unknown as WebSocket
    })
    socket?.dispatchEvent(new Event('open'))
    return socket && offered(socket.sent[0])?.screen
  }
  try {
    equal([lends(request), lends()], [request, undefined])
  } finally {
    stop.abort()
  }
})

test('a send that leaves its page hands the screen to the page it opens', () => {
  let stop = new AbortController()
  let opened = 0
  let page = operatorScreen(view(), at, undefined, stop.signal, () => {
    opened++
    return new Socket() as unknown as WebSocket
  })
  try {
    let form = new FormData()
    let request = mint()
    form.set('request', request)
    page.send(form, true)
    equal(JSON.parse(String(form.get('context'))).screen.id, request)
    equal(opened, 0)
  } finally {
    stop.abort()
  }
})

test('a requested screenshot can finish after the message preview deadline', async () => {
  let doc = view()
  let time = clock()
  let { promise, resolve } = Promise.withResolvers<Blob>()
  let load = () => Promise.resolve({ pageImage: () => promise })
  let waiting = screenAnswer(
    doc,
    { id: 'picture', tool: 'screen_screenshot', args: {} },
    camera(doc, '', load, time),
  )
  await time.advance(4000)
  resolve(new Blob(['hi'], { type: 'image/jpeg' }))
  let shot = await waiting
  equal(shot.image, { mime: 'image/jpeg', base64: 'aGk=' })
})

test('highlighting a preview keeps its ticket out of the answer', async () => {
  let doc = view('https://ada.yaks.app/list/~abc.def/')
  let answer = await screenAnswer(doc, {
    id: 'call',
    tool: 'screen_highlight',
    args: { ref: 'watching' },
  })
  equal(answer.text?.includes('abc.def'), false)
  equal(doc.querySelector('[data-yak-highlight] h2')?.textContent, 'Watching')
})
