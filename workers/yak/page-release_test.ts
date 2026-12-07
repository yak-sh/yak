import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { browser, tick } from './page-release_fixture.ts'

let socketPage = browser()
test('page release watches only own sockets, forwards frames untouched, and never reloads without a click', async () => {
  let b = socketPage
  let other = new b.world.WebSocket('wss://ada.yaks.app/other/api/ws')
  other.fire('message', { data: '{"release":{"version":2}}' })
  await tick()
  assertEquals(b.asks.length, 0)
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  assertEquals(b.world.WebSocket.OPEN, 1)
  let frame = { data: '{"pos":{"x":1}}' }
  socket.fire('message', frame)
  assertEquals(frame.data, '{"pos":{"x":1}}')
  assertEquals(b.asks.length, 0)
  socket.fire('message', { data: '{"release":{"version":2}}' })
  await tick()
  assertEquals(b.asks, [
    'https://ada.yaks.app/cookbook/api/release?version=1&hot=1',
  ])
  assertEquals(b.events[0].options, {
    detail: { version: 2, reload: 'optional' },
    cancelable: true,
  })
  assertEquals(
    b.nodes[0].children[0].textContent,
    'A new version of this app is out',
  )
  assertEquals(b.reloads(), 0)
  b.nodes[0].children[2].click()
  assertEquals(b.nodes.length, 0)
  socket.fire('open')
  await tick()
  assertEquals(b.events.length, 1)
  b.result({ version: 3, reload: 'required' })
  socket.fire('message', { data: '{"release":{"version":3}}' })
  await tick()
  assertEquals(b.nodes[0].children.length, 2)
  assertEquals(
    b.nodes[0].children[0].textContent,
    'This app has changed. Reload to keep using it',
  )
  assertEquals(b.reloads(), 0)
  b.nodes[0].children[1].click()
  assertEquals(b.reloads(), 1)
})

test('canceling yak-release replaces the default; returning to view is throttled with no background polling', async () => {
  let b = browser(true)
  b.fire('visibilitychange')
  await tick()
  assertEquals(b.events.length, 1)
  assertEquals(b.nodes.length, 0)
  b.fire('pageshow', { persisted: true })
  b.fire('visibilitychange')
  await tick()
  assertEquals(b.asks.length, 1)
  b.time(160000)
  b.document.visibilityState = 'hidden'
  b.fire('visibilitychange')
  await tick()
  assertEquals(b.asks.length, 1)
  b.document.visibilityState = 'visible'
  b.result({ version: 3 })
  b.fire('pageshow', { persisted: true })
  await tick()
  assertEquals(b.asks.length, 2)
  assertEquals(b.events.length, 1)
  b.time(220000)
  b.result({ version: 4, reload: 'required' })
  b.fire('visibilitychange')
  await tick()
  assertEquals(b.events.length, 2)
  assertEquals(b.nodes.length, 0)
  assertEquals(b.reloads(), 0)
})

test('a release check recovers over HTTP while its socket is still closed', async () => {
  let b = browser()
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  b.result(new TypeError('Load failed'))
  socket.fire('message', { data: '{"release":{"version":2}}' })
  await tick()
  socket.fire('close', { code: 1006, wasClean: false })
  assertEquals(b.asks.length, 1)
  assertEquals(b.reports, [])

  b.result(503)
  await b.advance(1000)
  assertEquals(b.asks.length, 2)
  b.result({ version: 2, reload: 'required' })
  await b.advance(2000)
  assertEquals(b.asks.length, 3)
  assertEquals(b.nodes[0].children[1].textContent, 'Reload')
  assertEquals(b.reloads(), 0)
  await b.advance(60000)
  assertEquals(b.asks.length, 3)
})

test('a release answer whose body stops arriving is asked again, not reported', async () => {
  let b = browser()
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  b.result(
    new Response(
      new ReadableStream({
        pull: (body) => body.error(new TypeError('Failed to fetch')),
      }),
    ),
  )
  socket.fire('open')
  await tick()
  assertEquals(b.reports, [])

  b.result(
    new Response('{', { headers: { 'content-type': 'application/json' } }),
  )
  await b.advance(1000)
  await tick()
  assertEquals(b.asks.length, 2)
  assertEquals(b.reports.length, 1)
})

test('a release check past its deadline is asked again, not reported', async () => {
  let b = browser()
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  b.result('stall')
  socket.fire('open')
  await b.advance(10000)
  assertEquals(b.reports, [])
  b.result(new Error('x is undefined'))
  await b.advance(1000)
  assertEquals([b.asks.length, b.reports.length], [2, 1])
})

test('an abnormal close checks the release even if no socket opens again', async () => {
  let b = browser()
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  socket.fire('close', { code: 1000, wasClean: true })
  await b.advance(1000)
  assertEquals(b.asks.length, 0)
  socket.fire('close', { code: 1006, wasClean: false })
  await b.advance(1000)
  assertEquals(b.asks.length, 1)
  assertEquals(b.events.length, 1)
})

// The home app's pages are mounted at yaks.app's `/`, whose `/api/` is the
// platform's; their tag names the app's own (site.ts `HOME_API`).
test("a page whose tag names its api elsewhere asks that api of its releases and watches that api's sockets", async () => {
  let b = browser(false, { at: '/', href: 'https://yaks.app/', api: '/home/' })
  new b.world.WebSocket('wss://yaks.app/api/ws').fire('open')
  await tick()
  assertEquals(b.asks, [])
  new b.world.WebSocket('wss://yaks.app/home/api/ws').fire('open')
  await tick()
  assertEquals(b.asks, ['https://yaks.app/home/api/release?version=1&hot=1'])
})

// A page that loaded `had` of the platform's `part` (its store client, or the
// scripts woven into it) waits while in view and loads again once hidden
// after the release check names `now`.
let behind = async (part: 'client' | 'scripts', had: string, now: string) => {
  let b = browser(false, {
    at: '/cookbook/',
    href: 'https://ada.yaks.app/cookbook/',
    [part]: had,
  })
  let socket = new b.world.WebSocket('wss://ada.yaks.app/cookbook/api/ws')
  b.result({ version: 1, [part]: had })
  socket.fire('open')
  await tick()
  b.document.visibilityState = 'hidden'
  b.fire('visibilitychange')
  assertEquals(b.reloads(), 0)
  b.document.visibilityState = 'visible'
  b.fire('visibilitychange')
  b.result({ version: 1, [part]: now })
  socket.fire('open')
  await tick()
  assertEquals(b.reloads(), 0)
  b.document.visibilityState = 'hidden'
  b.fire('visibilitychange')
  assertEquals(b.reloads(), 1)
  assertEquals(b.storage.get('yak-reload'), 'platform')
}

test('a page running an older store client than the platform serves loads again once out of sight', () =>
  behind('client', 'client.0123456789.js', 'client.abcdefabcd.js'))

test('a page running older platform scripts than the platform serves loads again once out of sight', () =>
  behind('scripts', '0123456789', 'abcdefabcd'))
