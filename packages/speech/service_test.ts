import { assertEquals } from '@std/assert'
import { HANGUP, packet, PCM, TALK_ID } from './audio-socket.ts'
import type { Fired, talk } from './mod.ts'
import { call, opening } from './service.ts'

Deno.test('a phone call bridges PCM and G.711 using only its approved voice setup', async () => {
  let input = new Uint8Array(320)
  input.set([0x00, 0x7d])
  let output = new Uint8Array(160).fill(0xff)
  output[0] = 0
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
    assertEquals(setup.model, 'gpt-live-1.2')
    assertEquals(setup.fallback, false)
    assertEquals(setup.instructions, 'Only the public PR information.')
    assertEquals(setup.tools, undefined)
    assertEquals(setup.format, { encoding: 'mulaw', rate: 8000 })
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
  let decoded = new Uint8Array(320)
  decoded.set([0x84, 0x82]) // -32124 in little-endian PCM.
  assertEquals(await sent.promise, packet(PCM, decoded))
  await writer.write(packet(HANGUP, new Uint8Array()))
  await using
  let encoded = new Uint8Array(160).fill(0xff)
  encoded[0] = 0x80
  assertEquals(toVoice, [encoded])
  assertEquals([closed, stopped], [1, 1])
})

Deno.test('a model socket answered in place of opening says its HTTP status', () => {
  let made: unknown[] = [], heard: Fired[] = []
  let fire: (event: unknown) => void = () => {}
  let socket = opening((url, headers) => {
    made.push([url, headers])
    return {
      addEventListener: (_: string, f: typeof fire) => void (fire = f),
    } as unknown as ReturnType<NonNullable<Parameters<typeof opening>[0]>>
  })('wss://voice.invalid', { authorization: 'Bearer k', protocols: [] })
  socket.addEventListener('error', (event) => void heard.push(event))
  fire({ message: 'Unexpected server response: 401' })
  fire({ message: 'read ECONNRESET' })
  assertEquals(made, [['wss://voice.invalid', { authorization: 'Bearer k' }]])
  assertEquals([heard[0].status, heard[1].status], [401, undefined])
})
