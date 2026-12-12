// Asterisk AudioSocket framing for 24 kHz signed linear PCM.
export let TALK_ID = 0x01
export let PCM = 0x13
export let HANGUP = 0x00
export let FAILURE = 0xff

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
  for await (let chunk of chunks) {
    let bytes = new Uint8Array(tail.length + chunk.length)
    bytes.set(tail)
    bytes.set(chunk, tail.length)
    let view = new DataView(bytes.buffer)
    let start = 0
    while (start + 3 <= bytes.length) {
      let end = start + 3 + view.getUint16(start + 1)
      if (end > bytes.length) break
      yield { type: bytes[start], body: bytes.subarray(start + 3, end) }
      start = end
    }
    tail = bytes.subarray(start)
  }
  if (tail.length) throw new Error('AudioSocket closed with a partial message.')
}
