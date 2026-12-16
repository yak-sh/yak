// Raw audio between formats: μ-law and 16-bit PCM at any rates, for a
// provider whose voice speaks PCM to a telephone line or that hears at a rate
// of its own, and μ-law with the silence around its sound trimmed.
// https://www.itu.int/rec/T-REC-G.711

import type { Raw } from './mod.ts'

let BIAS = 0x84, CLIP = 32635

/** One 16-bit sample as G.711 μ-law. */
export let mulawOf = (sample: number): number => {
  let sign = sample < 0 ? 0x80 : 0
  let s = Math.min(Math.abs(sample), CLIP) + BIAS
  let exponent = 7
  for (let mask = 0x4000; !(s & mask) && exponent > 0; mask >>= 1) exponent--
  let mantissa = (s >> (exponent + 3)) & 0x0f
  return ~(sign | (exponent << 4) | mantissa) & 0xff
}

/** One G.711 μ-law byte as a 16-bit sample. */
export let linearOf = (byte: number): number => {
  let b = ~byte & 0xff
  let t = (((b & 0x0f) << 3) + BIAS) << ((b & 0x70) >> 4)
  return b & 0x80 ? BIAS - t : t - BIAS
}

/**
 * What turns raw audio in one format into another a chunk at a time: μ-law
 * or 16-bit PCM, at any rate. A lower rate averages the samples each one
 * stands for, a higher one draws a line between two; a sample split between
 * chunks, and those the next sample out still needs, wait for the next.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { linearOf, recoded } from '@yaks/speech'
 * let pcm = (...xs: number[]) => new Uint8Array(new Int16Array(xs).buffer)
 * let down = recoded({ encoding: 'linear16', rate: 24000 }, { encoding: 'mulaw', rate: 8000 })
 * equal([...down(pcm(0, 0, 0, 900, 900))].map(linearOf), [0])
 * equal([...down(pcm(900))].map(linearOf), [924])
 * let up = recoded({ encoding: 'linear16', rate: 8000 }, { encoding: 'linear16', rate: 16000 })
 * equal([...new Int16Array(up(pcm(0, 100, 200)).buffer)], [0, 50, 100, 150])
 * ```
 */
export let recoded = (
  from: Raw,
  to: Raw,
): (bytes: Uint8Array) => Uint8Array => {
  if (from.encoding == to.encoding && from.rate == to.rate) return (b) => b
  let step = from.rate / to.rate
  // The samples in not yet passed, where the next sample out falls among
  // them, and a 16-bit sample's first byte whose second is in the next chunk.
  let held: number[] = [], at = 0, odd: number | undefined
  let decoded = (bytes: Uint8Array) => {
    if (from.encoding == 'mulaw') return Array.from(bytes, linearOf)
    let all = odd == undefined ? bytes : Uint8Array.of(odd, ...bytes)
    odd = all.length % 2 ? all[all.length - 1] : undefined
    let view = new DataView(
      all.buffer,
      all.byteOffset,
      all.length - all.length % 2,
    )
    return Array.from(
      { length: view.byteLength / 2 },
      (_, i) => view.getInt16(i * 2, true),
    )
  }
  return (bytes) => {
    let all = held.concat(decoded(bytes))
    let out: number[] = []
    if (step >= 1) {
      for (; at + step <= all.length; at += step) {
        let first = Math.floor(at),
          last = Math.max(first + 1, Math.floor(at + step))
        let sum = 0
        for (let i = first; i < last; i++) sum += all[i]
        out.push(sum / (last - first))
      }
    } else {
      for (; at + 1 < all.length; at += step) {
        let i = Math.floor(at)
        out.push(all[i] + (all[i + 1] - all[i]) * (at - i))
      }
    }
    let used = Math.floor(at)
    held = all.slice(used)
    at -= used
    if (to.encoding == 'mulaw') {
      return Uint8Array.from(out, (x) => mulawOf(Math.round(x)))
    }
    return new Uint8Array(
      Int16Array.from(
        out,
        (x) => Math.max(-32768, Math.min(32767, Math.round(x))),
      ).buffer,
    )
  }
}

/**
 * A stream of little-endian 16-bit PCM at `from` Hz as μ-law at `to` Hz
 * (`recoded`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { mulawed } from '@yaks/speech'
 * let pcm = new Uint8Array(new Int16Array([0, 0, 0, 1000, 1000, 1000]).buffer)
 * let out = new Uint8Array(
 *   await new Response(
 *     new Response(pcm).body!.pipeThrough(mulawed(24000, 8000)),
 *   ).arrayBuffer(),
 * )
 * equal(out.length, 2)
 * ```
 */
export let mulawed = (
  from: number,
  to: number,
): TransformStream<Uint8Array, Uint8Array> => {
  let recode = recoded(
    { encoding: 'linear16', rate: from },
    { encoding: 'mulaw', rate: to },
  )
  return new TransformStream({
    transform(chunk, out) {
      let samples = recode(chunk)
      if (samples.length) out.enqueue(samples)
    },
  })
}

// A μ-law sample this close to silence, below about -48 dBFS: exponent 0.
let quiet = (b: number) => (b & 0x7f) >= 0x70

/**
 * Whether raw samples hold a sound louder than a quiet line, about -36 dBFS:
 * μ-law of exponent 4 or more, or 16-bit PCM over 512.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { sounds } from '@yaks/speech'
 * equal(sounds(new Uint8Array([0xff, 0x7f, 0xc5]), { encoding: 'mulaw', rate: 8000 }), false)
 * equal(sounds(new Uint8Array([0xff, 0x10]), { encoding: 'mulaw', rate: 8000 }), true)
 * let pcm = new Uint8Array(new Int16Array([40, -600]).buffer)
 * equal(sounds(pcm, { encoding: 'linear16', rate: 24000 }), true)
 * ```
 */
export let sounds = (bytes: Uint8Array, format: Raw): boolean => {
  if (format.encoding == 'mulaw') return bytes.some((b) => (b & 0x7f) < 0x40)
  let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    if (Math.abs(view.getInt16(i, true)) > 512) return true
  }
  return false
}

/**
 * A quiet line as long as `bytes`, in their format.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { muted, sounds } from '@yaks/speech'
 * let mulaw = { encoding: 'mulaw', rate: 8000 } as const
 * let quiet = muted(new Uint8Array([0x10, 0x20, 0x30]), mulaw)
 * equal([quiet.length, sounds(quiet, mulaw)], [3, false])
 * ```
 */
export let muted = (bytes: Uint8Array, format: Raw): Uint8Array =>
  new Uint8Array(bytes.length).fill(format.encoding == 'mulaw' ? 0xff : 0)

/**
 * A stream of μ-law at `rate` Hz without the silence before its first sound
 * and after its last, but `keep` seconds of each. A provider pads every
 * clip it speaks, and speaking faster never shortens the padding, so a call
 * said a sentence at a time would pause the same between sentences at any
 * speed. Silence between sounds passes as it was, once the next sound comes.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { trimmed } from '@yaks/speech'
 * let clip = new Uint8Array([0xff, 0xff, 0xff, 0x10, 0xff, 0x10, 0xff, 0xff])
 * let out = new Uint8Array(
 *   await new Response(
 *     new Response(clip).body!.pipeThrough(trimmed(1, 1)),
 *   ).arrayBuffer(),
 * )
 * equal([...out], [0xff, 0x10, 0xff, 0x10, 0xff])
 * ```
 */
export let trimmed = (
  rate: number,
  keep = 0.05,
): TransformStream<Uint8Array, Uint8Array> => {
  let margin = Math.round(rate * keep)
  let started = false
  // The quiet run since the last sound, held until a sound follows it.
  let held: number[] = []
  return new TransformStream({
    transform(chunk, out) {
      let sent: number[] = []
      for (let b of chunk) {
        if (quiet(b)) {
          held.push(b)
          continue
        }
        sent.push(...(started ? held : held.slice(-margin)), b)
        held = []
        started = true
      }
      if (sent.length) out.enqueue(new Uint8Array(sent))
    },
    flush(out) {
      if (started && held.length) {
        out.enqueue(new Uint8Array(held.slice(0, margin)))
      }
    },
  })
}

/**
 * A stream of little-endian 16-bit mono PCM at `rate` Hz as a WAV file, a
 * file any player plays. Its length is not known as it streams, so its
 * header says the most a WAV holds, which players read to the end.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { wav } from '@yaks/speech'
 * let out = new Uint8Array(
 *   await new Response(
 *     new Response(new Uint8Array([1, 2])).body!.pipeThrough(wav(24000)),
 *   ).arrayBuffer(),
 * )
 * equal([out.length, new TextDecoder().decode(out.subarray(0, 4))], [46, 'RIFF'])
 * equal(new DataView(out.buffer).getUint32(24, true), 24000)
 * ```
 */
export let wav = (rate: number): TransformStream<Uint8Array, Uint8Array> => {
  let header = new Uint8Array(44)
  let view = new DataView(header.buffer)
  let text = (at: number, word: string) =>
    [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 0xffffffff, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, 0xffffffff - 36, true)
  return new TransformStream({
    start: (out) => out.enqueue(header),
  })
}

/** Bytes as base64, the way a JSON stream carries audio. */
export let base64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

/** Base64 as bytes. */
export let unbase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
