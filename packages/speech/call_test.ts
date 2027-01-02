// A call's line: what it charges, and what ends it or loses it.
import { clock, equal, test, until } from '@yaks/testing'
import { calling, pageLine, talkingCall } from './testing.ts'

test('a call charges what it used as it goes, so the object restarted under it and the stream opened again charge it all once', async () => {
  let charged: { seconds: number; heard: number }[] = []
  let lost: unknown[] = []
  let time = clock()
  // Each opening hears a cent's worth a frame, and charges every 10 ms.
  let opening = () => {
    let cents = 0
    return calling(undefined, {
      time,
      every: 10,
      back: 20,
      charge: (used) => Promise.resolve(void charged.push(used)),
      listen: () => ({
        send: () => void cents++,
        spent: () => ({ seconds: cents, dollars: cents / 100 }),
        close: () => ({ seconds: cents, dollars: cents / 100 }),
      }),
      report: (e) => void lost.push(e),
    })
  }
  let sum = () => charged.reduce((n, u) => n + u.heard, 0)
  let audio = { audio: 'AQI=' }
  let first = opening()
  for (let i = 0; i < 3; i++) first.frame(audio)
  // Charged before anything ended it.
  await time.advance(10)
  await until(() => sum() == 0.03)
  first.frame(audio)
  // The object restarts: the line it carried drops before the call ended,
  // and the provider opens the stream again.
  first.hangup(1006)
  await first.call.ended
  let again = opening()
  for (let i = 0; i < 2; i++) again.frame(audio)
  again.frame({ stop: true })
  await again.call.ended
  equal(sum().toFixed(2), '0.06')
  await time.advance(20)
  equal(lost, [])
})

test('a line that drops is reported lost once its stream has not opened again', async () => {
  for (let code of [1006, 1011]) {
    let lost: unknown[] = []
    let time = clock()
    let c = calling(undefined, {
      time,
      back: 10,
      report: (e) => void lost.push(e),
    })
    c.hangup(code)
    await c.call.ended
    equal(c.done[0].ended, `close ${code}`)
    await time.advance(9)
    equal(lost, [])
    await time.advance(1)
    equal(lost.length, 1)
    equal(
      (lost[0] as Error).message,
      `A call's line closed with ${code} before it ended`,
    )
  }
})

test('a line that sends nothing is lost, and the call lets its sockets go', async () => {
  let lost: unknown[] = [], closed: string[] = []
  let time = clock()
  let c = calling(undefined, {
    time,
    quiet: 10,
    back: 5,
    report: (e) => void lost.push(e),
    listen: () => ({
      send: () => {},
      spent: () => ({ seconds: 0, dollars: 0 }),
      close: () => (closed.push('speech'), { seconds: 0, dollars: 0 }),
    }),
  })
  await time.advance(6)
  c.frame({ audio: 'AQI=' })
  await time.advance(6)
  equal(c.done, [])
  await time.advance(4)
  await c.call.ended
  equal([c.done[0].ended, closed], ['quiet', ['speech']])
  await time.advance(5)
  equal((lost[0] as Error).message, "A call's line went quiet before it ended")
})

test("a browser's line that never sent a frame was left before it was answered: the call ends, and nothing is lost", async () => {
  for (let framed of [false, true]) {
    let lost: unknown[] = []
    let time = clock()
    let c = calling(undefined, {
      time,
      quiet: 10,
      back: 5,
      browser: true,
      report: (e) => void lost.push(e),
    })
    if (framed) {
      c.frame({ audio: 'AQI=' })
    }
    await time.advance(10)
    await c.call.ended
    equal(c.done[0].ended, framed ? 'quiet' : 'left')
    await time.advance(5)
    equal(lost.length, framed ? 1 : 0)
  }
})

test("a browser's line quiet while its page is hidden ends the call, and nothing is lost", async () => {
  for (let shown of [false, true]) {
    let lost: unknown[] = []
    let time = clock()
    let c = talkingCall(false, {
      time,
      quiet: 10,
      back: 5,
      browser: true,
      report: (e) => void lost.push(e),
    }, pageLine)
    c.frame({ audio: btoa('ab'.repeat(960)) })
    c.frame({ away: true })
    if (shown) c.frame({ away: false })
    await time.advance(10)
    await c.call.ended
    equal(c.done[0].ended, shown ? 'quiet' : 'away')
    await time.advance(5)
    equal(lost.length, shown ? 1 : 0)
  }
})

test('a line opened again for a call ends the one it replaced, which is not lost', async () => {
  let lost: unknown[] = []
  let time = clock()
  let opening = () =>
    calling(undefined, { time, back: 5, report: (e) => void lost.push(e) })
  let first = opening(), again = opening()
  await first.call.ended
  equal(first.done[0].ended, 'again')
  again.frame({ stop: true })
  await again.call.ended
  await time.advance(5)
  equal(lost, [])
})

test('a line closed cleanly ends the call quietly, with or without the provider saying it stopped', async () => {
  for (let code of [1000, 1001, undefined]) {
    let c = calling()
    c.hangup(code)
    await c.call.ended
    equal(c.done[0].ended, `close ${code ?? 1005}`)
  }
  let c = calling()
  c.frame({ stop: true })
  c.hangup(1000)
  await c.call.ended
  equal(c.done.map((d) => d.ended), ['stop'])
})

test('a line that drops as its caller hangs up is not lost, and one dropped mid-call is, though the caller has left by the time it is reported', async () => {
  for (let on of [false, true]) {
    let lost: unknown[] = []
    let time = clock()
    let held = on
    let c = calling(undefined, {
      time,
      back: 10,
      held: () => Promise.resolve(held),
      report: (e) => void lost.push(e),
    })
    c.hangup(1006)
    held = false
    await c.call.ended
    await time.advance(10)
    equal(lost.length, on ? 1 : 0)
  }
})

test('a dropped line whose provider cannot say whether the call is on is reported lost', async () => {
  let lost: unknown[] = []
  let time = clock()
  let c = calling(undefined, {
    time,
    back: 10,
    held: () => Promise.reject(new Error('unreachable')),
    report: (e) => void lost.push((e as Error).message),
  })
  c.hangup(1006)
  await c.call.ended
  await time.advance(10)
  equal(lost, ['unreachable', "A call's line closed with 1006 before it ended"])
})
