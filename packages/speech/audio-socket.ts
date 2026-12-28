// Asterisk AudioSocket framing for 8 kHz signed linear PCM.
import { mulawOf } from './audio.ts'

export let TALK_ID = 0x01
export let PCM = 0x10
export let HANGUP = 0x00
export let FAILURE = 0xff

/** Asterisk's PCM samples as G.711 μ-law bytes for the voice provider. */
export let mulaw = (pcm: Uint8Array): Uint8Array => {
  let view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  return Uint8Array.from(
    { length: pcm.length / 2 },
    (_, i) => mulawOf(view.getInt16(i * 2, true)),
  )
}

/** The voice provider's G.711 μ-law bytes as Asterisk's PCM samples. */
export let pcm = (bytes: Uint8Array): Uint8Array => {
  let samples = new Uint8Array(bytes.length * 2)
  let view = new DataView(samples.buffer)
  for (let [i, byte] of bytes.entries()) {
    let code = ~byte & 0xff
    let magnitude = (((code & 0x0f) << 3) + 132) << ((code >> 4) & 7)
    view.setInt16(i * 2, code & 0x80 ? 132 - magnitude : magnitude - 132, true)
  }
  return samples
}

export let packet = (type: number, audio: Uint8Array) => {
  let bytes = new Uint8Array(3 + audio.length)
  bytes[0] = type
  new DataView(bytes.buffer).setUint16(1, audio.length)
  bytes.set(audio, 3)
  return bytes
}

/** Messages start and end independently of the TCP chunks carrying them. */
export async function* packets(chunks: AsyncIterable<Uint8Array>) {
  let tail = new Uint8Array()
  let lastType: number | undefined
  for await (let chunk of chunks) {
    let bytes = new Uint8Array(tail.length + chunk.length)
    bytes.set(tail)
    bytes.set(chunk, tail.length)
    let view = new DataView(bytes.buffer)
    let start = 0
    while (start + 3 <= bytes.length) {
      let end = start + 3 + view.getUint16(start + 1)
      if (end > bytes.length) break
      lastType = bytes[start]
      yield { type: lastType, body: bytes.subarray(start + 3, end) }
      start = end
    }
    tail = bytes.subarray(start)
  }
  if (tail.length) {
    // The tracker copies these fields. Keep only framing metadata, never
    // audio bytes or the call identifier, and keep the fault message stable.
    throw Object.assign(
      new Error('AudioSocket closed with a partial message.'),
      {
        lastCompleteType: lastType ?? null,
        partialType: tail[0],
        receivedFrameBytes: tail.length,
        expectedFrameBytes: tail.length >= 3
          ? 3 + new DataView(
            tail.buffer,
            tail.byteOffset,
            tail.byteLength,
          ).getUint16(1)
          : null,
      },
    )
  }
}
