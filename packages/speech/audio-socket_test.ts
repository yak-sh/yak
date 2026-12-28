import { assertEquals, assertRejects } from '@std/assert'
import { HANGUP, packet, packets, PCM, TALK_ID } from './audio-socket.ts'

let parts = async function* (...chunks: Uint8Array[]) {
  yield* chunks
}

Deno.test('AudioSocket keeps message boundaries across TCP reads', async () => {
  let id = new Uint8Array(16).fill(1)
  let audio = new Uint8Array(320).fill(2)
  let combined = new Uint8Array([
    ...packet(TALK_ID, id),
    ...packet(PCM, audio),
    ...packet(HANGUP, new Uint8Array()),
  ])
  assertEquals([...combined.subarray(19, 22)], [0x10, 0x01, 0x40])
  let read = await Array.fromAsync(
    packets(parts(
      combined.subarray(0, 2),
      combined.subarray(2, 100),
      combined.subarray(100),
    )),
  )
  assertEquals(read, [
    { type: TALK_ID, body: id },
    { type: PCM, body: audio },
    { type: HANGUP, body: new Uint8Array() },
  ])
})

Deno.test('AudioSocket reports an incomplete frame without reporting its contents', async () => {
  let error = await assertRejects(
    () =>
      Array.fromAsync(packets(parts(
        packet(TALK_ID, new Uint8Array(16).fill(1)),
        new Uint8Array([PCM, 0, 2, 1]),
      ))),
    Error,
    'AudioSocket closed with a partial message.',
  )
  assertEquals({ ...error }, {
    lastCompleteType: TALK_ID,
    partialType: PCM,
    receivedFrameBytes: 4,
    expectedFrameBytes: 5,
  })
})

Deno.test('AudioSocket distinguishes an incomplete first header from an incomplete body', async () => {
  let error = await assertRejects(
    () => Array.fromAsync(packets(parts(new Uint8Array([TALK_ID, 0])))),
    Error,
    'AudioSocket closed with a partial message.',
  )
  assertEquals({ ...error }, {
    lastCompleteType: null,
    partialType: TALK_ID,
    receivedFrameBytes: 2,
    expectedFrameBytes: null,
  })
})
