import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { type Frame, frameAt, frameName, recording } from './record.ts'

// A CDP session that answers every command, and sends the frames a test
// shows it, each [base64, Chrome's timestamp in s].
let session = () => {
  let sent: [string, unknown][] = []
  let hear: (said: unknown) => void = () => {}
  return {
    sent,
    show: (data: string, timestamp: number, id: number) =>
      hear({ data, sessionId: id, metadata: { timestamp } }),
    cdp: {
      send: (method: string, params?: unknown) => {
        sent.push([method, params])
        return Promise.resolve({})
      },
      on: (_: string, h: (said: unknown) => void) => {
        hear = h
      },
    },
  }
}

test('a recording names each frame for when it was shown, and runs to its stop', async () => {
  let clock = 1000
  let s = session()
  let frames: Frame[] = []
  let stop = await recording(
    s.cdp,
    { width: 1280, height: 720 },
    (frame) => Promise.resolve(void frames.push(frame)),
    () => clock,
  )
  assertEquals(s.sent[0], ['Page.startScreencast', {
    format: 'jpeg',
    quality: 85,
    maxWidth: 1280,
    maxHeight: 720,
    everyNthFrame: 1,
  }])
  clock = 1100
  s.show('AAAA', 50.0, 1)
  clock = 1600
  s.show('BBBB', 50.4125, 2)
  clock = 3600
  let ms = await stop()
  assertEquals(frames, [
    { name: 'rec-000000.jpg', image: 'AAAA' },
    { name: 'rec-000413.jpg', image: 'BBBB' },
  ])
  // The last frame came 413 ms in and 2 s before the stop.
  assertEquals(ms, 2413)
  assertEquals(s.sent.map(([m]) => m).sort(), [
    'Page.screencastFrameAck',
    'Page.screencastFrameAck',
    'Page.startScreencast',
    'Page.stopScreencast',
  ])
})

test('Chrome hears a frame was taken only once it is sent, and a repeat is not sent', async () => {
  let s = session()
  let gate = Promise.withResolvers<void>()
  let names: string[] = []
  let stop = await recording(s.cdp, { width: 1, height: 1 }, (frame) => {
    names.push(frame.name)
    return gate.promise
  }, () => 0)
  let acks = () => s.sent.filter(([m]) => m == 'Page.screencastFrameAck').length
  s.show('AAAA', 1, 1)
  s.show('AAAA', 1.1, 2)
  s.show('BBBB', 1.2, 3)
  await Promise.resolve()
  assertEquals([names, acks()], [['rec-000000.jpg'], 0])
  gate.resolve()
  await stop()
  assertEquals([names, acks()], [['rec-000000.jpg', 'rec-000200.jpg'], 3])
})

test('a frame’s name says when it was shown', () => {
  assertEquals(frameName(1234.4), 'rec-001234.jpg')
  assertEquals(frameAt('/tmp/x/rec-001234.jpg'), 1234)
  assertEquals(frameAt('end.png'), null)
})
