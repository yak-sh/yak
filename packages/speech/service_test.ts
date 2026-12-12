import { assertEquals } from '@std/assert'
import { HANGUP, packet, PCM, TALK_ID } from './audio-socket.ts'
import type { talk } from './mod.ts'
import { call } from './service.ts'

Deno.test('a phone call exchanges PCM using only its approved voice setup', async () => {
  let input = new Uint8Array(960).fill(1)
  let output = new Uint8Array(960).fill(2)
  let { readable, writable } = new TransformStream<Uint8Array>()
  let writer = writable.getWriter()
  let sent = Promise.withResolvers<Uint8Array>()
  let closed = 0
  let media = {
    readable,
    write: (bytes: Uint8Array) => {
      sent.resolve(bytes)
      return Promise.resolve(bytes.length)
    },
    close: () => closed++,
  }
  let spent = () => ({ seconds: 0, dollars: 0 })
  let toVoice: Uint8Array[] = []
  let stopped = 0
  let speak: typeof talk = (setup) => {
    assertEquals(setup.model, 'gpt-live-1.1')
    assertEquals(setup.fallback, false)
    assertEquals(setup.instructions, 'Only the public PR information.')
    assertEquals(setup.tools, undefined)
    assertEquals(setup.format, { encoding: 'linear16', rate: 24000 })
    return {
      send: (bytes) => {
        toVoice.push(bytes)
        setup.told.audio(output.subarray(0, 100))
        setup.told.audio(output.subarray(100))
      },
      say: () => {},
      tell: () => {},
      spent,
      close: () => (stopped++, spent()),
    }
  }
  let using = call(
    media,
    {
      port: 14619,
      key: 'fixture',
      instructions: 'Only the public PR information.',
    },
    new AbortController().signal,
    undefined,
    speak,
  )
  await writer.write(packet(TALK_ID, new Uint8Array(16)))
  await writer.write(packet(PCM, input))
  assertEquals(await sent.promise, packet(PCM, output))
  await writer.write(packet(HANGUP, new Uint8Array()))
  await using
  assertEquals(toVoice, [input])
  assertEquals([closed, stopped], [1, 1])
})
