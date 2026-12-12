import { assertEquals, assertRejects } from '@std/assert'
import { HANGUP, packet, packets, PCM, TALK_ID } from './audio-socket.ts'

let parts = async function* (...chunks: Uint8Array[]) {
  yield* chunks
}

Deno.test('AudioSocket keeps message boundaries across TCP reads', async () => {
  let id = new Uint8Array(16).fill(1)
  let audio = new Uint8Array(960).fill(2)
  let combined = new Uint8Array([
    ...packet(TALK_ID, id),
    ...packet(PCM, audio),
    ...packet(HANGUP, new Uint8Array()),
  ])
  assertEquals([...combined.subarray(19, 22)], [0x13, 0x03, 0xc0])
  let read = await Array.fromAsync(
    packets(parts(
      combined.subarray(0, 2),
      combined.subarray(2, 550),
      combined.subarray(550),
    )),
  )
  assertEquals(read, [
    { type: TALK_ID, body: id },
    { type: PCM, body: audio },
    { type: HANGUP, body: new Uint8Array() },
  ])
})

Deno.test('AudioSocket reports a truncated message', async () => {
  await assertRejects(
    () => Array.fromAsync(packets(parts(new Uint8Array([PCM, 0, 2, 1])))),
    Error,
    'partial message',
  )
})
