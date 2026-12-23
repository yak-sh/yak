import { clock, equal, test, throws } from '@yaks/testing'
import { follow, type Line, PROBE } from './follow.ts'

let remote = { url: 'https://tracker.invalid/base', secret: 'test-only' }

// A line held open by the test, what it was opened with and what it was sent.
let held = () => {
  let time = clock(), stop = new AbortController(), heard = 0
  let sent: string[] = [], closed = 0
  let opened = Promise.withResolvers<{ url: string; auth: string }>()
  let line: Line = {
    send: (data) => void sent.push(String(data)),
    close: () => void closed++,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  }
  let over = follow(remote, (url, { authorization }) => {
    queueMicrotask(() => opened.resolve({ url, auth: authorization }))
    return line
  }, time)(() => heard++, stop.signal)
  // Settled where a test awaits it.
  over.catch(() => {})
  let event = (kind: 'onopen' | 'onmessage' | 'onclose', data?: unknown) =>
    (line[kind] as unknown as (e: unknown) => void)({
      data: JSON.stringify(data),
    })
  return {
    time,
    stop,
    sent,
    over,
    event,
    opened: opened.promise,
    heard: () => heard,
    closed: () => closed,
  }
}

test('a follower hears the line open and each move, and ends at its stop', async () => {
  let f = held()
  let { url, auth } = await f.opened
  equal(url, 'wss://tracker.invalid/base/changes?scope=platform')
  equal(auth.startsWith('Bearer '), true)
  f.event('onopen')
  equal(f.heard(), 1)
  f.event('onmessage', { changed: true })
  f.event('onmessage', { clock: 1 })
  equal(f.heard(), 2)
  f.stop.abort()
  await f.over
  equal(f.closed(), 1)
})

test('a line that closes, or answers no probe, is over', async () => {
  let shut = held()
  await shut.opened
  shut.event('onclose')
  await throws(() => shut.over)
  let quiet = held()
  await quiet.opened
  quiet.event('onopen')
  await quiet.time.advance(PROBE)
  equal(quiet.sent.length, 1)
  await quiet.time.advance(PROBE)
  await throws(() => quiet.over)
  equal(quiet.closed(), 1)
})
