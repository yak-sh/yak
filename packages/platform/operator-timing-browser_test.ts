import { equal, test } from '@yaks/testing'
import { type SeenTurnPart, turnClock } from './operator-timing-browser.ts'

test('Send measures the first displayed words and still records a later receipt', async () => {
  let at = 100, shown = true
  let frames: FrameRequestCallback[] = []
  let parts: SeenTurnPart[] = []
  let turns = turnClock((part) => parts.push(part), {
    performance: { now: () => at, timeOrigin: 1000 } as Performance,
    document: { visibilityState: 'visible' } as Document,
    requestAnimationFrame: (frame) => frames.push(frame),
  })
  let frame = (ms: number) => {
    at += ms
    frames.splice(0).forEach((fn) => fn(at))
  }
  turns.start('turn')
  let reply = turns.visible('turn', 'reply', () => shown)
  frame(20)
  equal(parts, [])
  frame(20)
  await reply
  at += 20
  turns.received('turn')
  await turns.visible('turn', 'acknowledgment')
  equal(parts, [
    { turn: 'turn', name: 'reply', at: 1100, ms: 40, received: 60 },
  ])
  turns.start('hidden')
  shown = false
  await turns.visible('hidden', 'acknowledgment', () => shown)
  equal(parts.length, 1)
})
