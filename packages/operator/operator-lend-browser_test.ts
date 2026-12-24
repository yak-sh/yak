// The chat beside a tab lends the browser through its store socket: it says
// so as the socket opens, a call that comes down goes to the panel and never
// to the store's own listener, and the answer goes up the socket it came down.
import { equal, test } from '@yaks/testing'
import { answerOf, call, LENDS, offered } from '@yaks/extension/wire'
import { lending } from './operator-lend-browser.ts'

// A socket as a browser opens one: what it sent, and frames to hear.
class Fake extends EventTarget {
  readyState = 1
  sent: string[] = []
  send(data: string) {
    this.sent.push(data)
  }
  hear(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
}

test('a call comes down to the panel, and its answer goes back up', () => {
  let asked: string[] = []
  let sockets: Fake[] = []
  let lent = lending(
    (c) => asked.push(c.id),
    () => {
      let ws = new Fake()
      sockets.push(ws)
      return ws as unknown as WebSocket
    },
  )
  let [one, two] = [lent.connect('wss://a', []), lent.connect('wss://a', [])]
  let store: string[] = []
  one.addEventListener('message', (e) => store.push(e.data))
  for (let ws of sockets) ws.dispatchEvent(new Event('open'))
  sockets[0].hear(call('c1', 'browser_text'))
  sockets[0].hear('{"frames":[]}')
  sockets[1].hear(call('c2', 'browser_page'))
  equal([asked, store], [['c1', 'c2'], ['{"frames":[]}']])
  lent.answered({ id: 'c2', text: 'Hi' })
  lent.answered({ id: 'c2', text: 'again' })
  equal(sockets.map((ws) => ws.sent.slice(1).map((f) => answerOf(f)?.id)), [
    [],
    ['c2'],
  ])
  equal(sockets.map((ws) => ws.sent[0]), [LENDS, LENDS])
  equal(two == (sockets[1] as unknown as WebSocket), true)
})

test('a screen reconnects under the same id without lending the extension', () => {
  let screen = crypto.randomUUID()
  let ws: Fake
  let page = lending(() => {}, () => {
    ws = new Fake()
    return ws as unknown as WebSocket
  }, screen)
  for (let i = 0; i < 2; i++) {
    let socket = page.connect('wss://a', [])
    socket.dispatchEvent(new Event('open'))
    equal(offered(ws!.sent[0]), { screen })
    socket.dispatchEvent(new Event('close'))
  }
})
