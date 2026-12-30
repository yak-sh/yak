import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { socketAhead } from './socket-ahead.ts'

// A parsed page running the program: the sockets it made and those it holds,
// and `lapse()`, which runs its timers.
let page = (head: string) => {
  let { document, MutationObserver, Event } = parseHTML(
    `<!doctype html><html><head>${head}</head><body></body></html>`,
  )
  Object.defineProperty(document, 'baseURI', {
    value: 'https://try.yaks.test/box/',
  })
  let made: { url: string; closed: boolean; close: () => void }[] = []
  let timers: (() => void)[] = []
  class WebSocket {
    closed = false
    constructor(public url: string) {
      made.push(this)
    }
    close() {
      this.closed = true
    }
  }
  let win: Record<string | symbol, unknown> = { MutationObserver, WebSocket }
  new Function(
    'window',
    'document',
    'location',
    'WebSocket',
    'setTimeout',
    socketAhead,
  )(
    win,
    document,
    { host: 'try.yaks.test' },
    WebSocket,
    (run: () => void) => timers.push(run),
  )
  document.dispatchEvent(new Event('DOMContentLoaded'))
  return {
    made,
    held: () =>
      win[Symbol.for('yaks.sockets')] as Map<string, unknown> | undefined,
    lapse: () => timers.forEach((run) => run()),
  }
}
let asks = '<link rel="preconnect" href="api/ws">'

test('a page that asks for its store socket has one opened and held by its address', () => {
  let { made, held } = page(asks)
  equal(made.map((s) => s.url), ['wss://try.yaks.test/box/api/ws'])
  equal(held()!.has('wss://try.yaks.test/box/api/ws'), true)
})

test('a page that does not ask, or asks for another host, opens none', () => {
  equal(page('<link rel="preconnect" href="https://f.test">').made, [])
  equal(page('<link rel="preconnect" href="https://f.test/api/ws">').made, [])
})

test('a socket nobody takes is closed, and one taken is left alone', () => {
  let left = page(asks)
  left.lapse()
  equal(left.made[0].closed, true)
  equal(left.held()!.size, 0)
  let taken = page(asks)
  taken.held()!.clear()
  taken.lapse()
  equal(taken.made[0].closed, false)
})
