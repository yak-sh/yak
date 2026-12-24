import { equal, test } from '@yaks/testing'
import { type SeenTurnPart, turnClock } from './operator-timing-browser.ts'

let clock = () => {
  let at = 100
  let frames: FrameRequestCallback[] = []
  let parts: SeenTurnPart[] = []
  let doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  let turns = turnClock((part) => parts.push(part), {
    performance: { now: () => at, timeOrigin: 1000 } as Performance,
    document: doc as unknown as Document,
    requestAnimationFrame: (frame) => frames.push(frame),
  })
  return {
    turns,
    parts,
    wait: (ms: number) => at += ms,
    frame: (ms: number) => {
      at += ms
      frames.splice(0).forEach((fn) => fn(at))
    },
    showing: (visible: boolean) => {
      doc.visibilityState = visible ? 'visible' : 'hidden'
      doc.dispatchEvent(new Event('visibilitychange'))
    },
  }
}

test('Send measures the first displayed words and still records a later receipt', async () => {
  let { turns, parts, wait, frame, showing } = clock()
  turns.start('turn')
  let reply = turns.visible('turn', 'reply')
  frame(20)
  equal(parts, [])
  frame(20)
  await reply
  showing(false)
  wait(20)
  turns.received('turn')
  await turns.visible('turn', 'acknowledgment')
  equal(parts, [
    { turn: 'turn', name: 'reply', at: 1100, ms: 40 },
    { turn: 'turn', name: 'received', at: 1100, ms: 60 },
  ])
})

test('a tab hidden between paint frames reports the receipt, not time until the tab reopened', async () => {
  let { turns, parts, wait, frame, showing } = clock()
  turns.start('turn')
  wait(1780)
  turns.received('turn')
  let ack = turns.visible('turn', 'acknowledgment')
  frame(13)
  equal(parts, [{ turn: 'turn', at: 1100, name: 'received', ms: 1780 }])
  showing(false)
  wait(202825)
  showing(true)
  frame(0)
  await ack
  equal(parts, [{ turn: 'turn', at: 1100, name: 'received', ms: 1780 }])
})

test('a conversation hidden before its receipt does not measure a paint after it reopens', async () => {
  let { turns, parts, wait } = clock()
  turns.start('turn')
  turns.obscured()
  wait(1300)
  turns.received('turn')
  await turns.visible('turn', 'acknowledgment')
  equal(parts, [{ turn: 'turn', at: 1100, name: 'received', ms: 1300 }])
})

test('the receipt and acknowledgment leave the reply clock running after navigation', async () => {
  let { turns, parts, wait, frame } = clock()
  turns.start('turn')
  wait(2772)
  turns.received('turn')
  let ack = turns.visible('turn', 'acknowledgment')
  frame(17)
  frame(16)
  await ack
  let at = turns.handoff('turn')!
  turns.close()
  let next = clock()
  next.wait(3200)
  next.turns.resume('turn', at)
  let reply = next.turns.visible('turn', 'reply')
  next.frame(17)
  next.frame(16)
  await reply
  equal(parts, [
    { turn: 'turn', at: 1100, name: 'received', ms: 2772 },
    { turn: 'turn', at: 1100, name: 'acknowledgment', ms: 2805 },
  ])
  equal(next.parts, [{ turn: 'turn', at: 1100, name: 'reply', ms: 3233 }])
})

test('the reply heard before its paint splits the first word into delivery and drawing', async () => {
  let { turns, parts, wait, frame } = clock()
  turns.start('turn')
  wait(1900)
  turns.heard('turn')
  turns.heard('turn')
  let reply = turns.visible('turn', 'reply')
  frame(16)
  frame(16)
  await reply
  turns.heard('turn')
  equal(parts, [
    { turn: 'turn', at: 1100, name: 'heard', ms: 1900 },
    { turn: 'turn', at: 1100, name: 'reply', ms: 1932 },
  ])
})
