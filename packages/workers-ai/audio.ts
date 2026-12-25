// Workers AI music uses a prompt instead of chat and returns a temporary URL.
// Prices are Cloudflare's output-second/track tariffs, never text token guesses.
// https://developers.cloudflare.com/ai/models/elevenlabs/music-v2/
// https://developers.cloudflare.com/ai/models/minimax/music-2.6/
import { ModelError, type Request } from '@yaks/model'
import { matchesMediaType } from '@yaks/blob'
import { call, type Observe, original } from '@yaks/outside'

export let music = (model: string) =>
  model == 'elevenlabs/music-v2' || model == 'minimax/music-2.6'

let obj = (v: unknown): Record<string, unknown> =>
  v != null && typeof v == 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : {}

/** Music models read the conversation's words as their prompt, not tools. */
export let musicInput = (req: Request): Record<string, unknown> => {
  if (req.questions || req.items.some((i) => 'bytes' in i)) {
    throw new ModelError(
      'music_input',
      'Music takes text, not questions/images',
    )
  }
  let prompt = [
    req.instructions,
    ...req.items.flatMap((i) =>
      i.kind == 'user' || i.kind == 'assistant' || i.kind == 'instruction'
        ? [i.text]
        : []
    ),
  ].filter(Boolean).join('\n\n')
  if (!prompt.trim()) {
    throw new ModelError('music_input', 'Music needs a prompt')
  }
  if (req.model == 'minimax/music-2.6' && prompt.length > 2000) {
    throw new ModelError(
      'music_input',
      'MiniMax music prompts allow 2000 chars',
    )
  }
  let native = req.input ?? {}
  // The catalog's raw schema omits MiniMax's native conditional requirement:
  // vocals need explicit lyrics or the caller's permission to generate them.
  // https://platform.minimax.io/docs/api-reference/music-generation
  let sent: Record<string, unknown> = req.model == 'elevenlabs/music-v2'
    ? { output_format: 'mp3_48000_192', ...native, prompt }
    : {
      lyrics_optimizer: false,
      is_instrumental: false,
      format: 'mp3',
      ...native,
      prompt,
    }
  if (req.model == 'minimax/music-2.6') {
    if (
      sent.is_instrumental != true && sent.lyrics_optimizer != true &&
      !(typeof sent.lyrics == 'string' && sent.lyrics.trim())
    ) {
      throw new ModelError(
        'music_input',
        'MiniMax vocals require input.lyrics or input.lyrics_optimizer:true; ' +
          'use input.is_instrumental:true only for music without vocals',
      )
    }
    if (typeof sent.lyrics == 'string' && sent.lyrics.length > 3500) {
      throw new ModelError('music_input', 'MiniMax lyrics allow 3500 chars')
    }
  }
  return sent
}

// An ID3v2 tag's size is four syncsafe bytes; it is not an audio frame.
let tag = (b: Uint8Array) =>
  String.fromCharCode(...b.subarray(0, 3)) == 'ID3'
    ? 10 + ((b[6] & 127) * 2097152 + (b[7] & 127) * 16384 +
      (b[8] & 127) * 128 + (b[9] & 127)) +
      (b[5] & 16 ? 10 : 0)
    : 0

/** MPEG layer III output seconds, summed per frame, including VBR streams. */
export let audioSeconds = (b: Uint8Array): number => {
  let seconds = 0
  for (let p = tag(b); p + 4 <= b.length;) {
    let version = (b[p + 1] >> 3) & 3
    let rate = (b[p + 2] >> 2) & 3
    let index = b[p + 2] >> 4
    if (
      b[p] != 255 || (b[p + 1] & 224) != 224 ||
      ((b[p + 1] >> 1) & 3) != 1 || version == 1 || rate == 3 ||
      index == 0 || index == 15
    ) {
      p++
      continue
    }
    let hz = [44100, 48000, 32000][rate] /
      (version == 3 ? 1 : version == 2 ? 2 : 4)
    let kbps = (version == 3
      ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[index]
    let samples = version == 3 ? 1152 : 576
    let size = Math.floor(samples / 8 * kbps * 1000 / hz) +
      ((b[p + 2] >> 1) & 1)
    if (p + size > b.length) {
      throw new ModelError('media_payload', 'Truncated music frame')
    }
    seconds += samples / hz
    p += size
  }
  if (!seconds) {
    throw new ModelError('media_format', 'Music has no MP3 frames to price')
  }
  return seconds
}

/** Dollars per generated second (ElevenLabs) or track/lyrics (MiniMax). */
export let audioPrice = (
  model: string,
  input: unknown,
  seconds: number,
): number => {
  if (model == 'minimax/music-2.6') {
    return 0.15 + (obj(input).lyrics_optimizer == true ? 0.01 : 0)
  }
  if (
    model != 'elevenlabs/music-v2' || !Number.isFinite(seconds) || seconds <= 0
  ) {
    throw new ModelError('media_cost', 'Music has no output duration to price')
  }
  return seconds * 0.0025
}

/** What a track of `model` costs before it is made, where `remaining`
 * dollars afford it: MiniMax bills per track, while ElevenLabs is priced from
 * its encoded output seconds, which a requested duration does not bound, so
 * no budget affords it in advance. */
export let musicQuote = (
  model: string,
  input: unknown,
  remaining: number,
): { dollars: number; tokens: number } | null => {
  let dollars = model == 'minimax/music-2.6'
    ? audioPrice(model, input, 0)
    : Infinity
  return dollars <= remaining ? { dollars, tokens: 0 } : null
}

/** Fetch the provider URL once, with no credential and a bounded body: a
 * failed download is recovered from the call's receipt. */
export let pricedAudio = async (
  model: string,
  input: unknown,
  answer: unknown,
  options: {
    fetch?: typeof fetch
    signal?: AbortSignal
    maxBytes?: number
    observe?: Observe
  } = {},
): Promise<{ bytes: Uint8Array; mediaType: string; cost: number }> => {
  let url: URL
  try {
    url = new URL(String(obj(answer).audio ?? ''))
  } catch {
    throw new ModelError('media_response', 'Music returned no audio URL')
  }
  if (url.protocol != 'https:' || url.username || url.password) {
    throw new ModelError('media_response', 'Music needs an HTTPS audio URL')
  }
  let max = options.maxBytes ?? 64 * 1024 * 1024
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new ModelError('media_limit', 'Invalid music size limit')
  }
  // Set where the file's host fails in a way that may pass. A caller who
  // withdrew is no failure of it.
  let passes = false
  let dropped = () => {
    passes = !options.signal?.aborted
    return new ModelError(
      'media_download',
      'Music download failed; recover the original call',
    )
  }
  let chunks: Uint8Array[] = [], size = 0
  await call(
    {
      service: 'workers-ai media',
      name: 'download',
      scope: model,
      replay: { kind: 'never' },
      transient: () => passes,
    },
    async () => {
      let res = await (options.fetch ?? fetch)(url, {
        signal: options.signal,
        redirect: 'manual',
      }).catch(() => {
        throw dropped()
      })
      if (res.status >= 300 && res.status < 400) {
        throw new ModelError(
          'media_response',
          `Music download refused redirect (${res.status})`,
        )
      }
      if (!res.ok || !res.body) {
        passes = res.status >= 500 || res.status == 429
        throw new ModelError(
          'media_response',
          `Music download failed (${res.status})`,
        )
      }
      try {
        for await (let chunk of res.body) {
          size += chunk.length
          if (size > max) {
            throw new ModelError(
              'media_payload',
              'Music exceeds configured size limit',
            )
          }
          chunks.push(chunk)
        }
      } catch (error) {
        throw error instanceof ModelError ? error : dropped()
      }
    },
    { observe: options.observe },
  ).catch((e) => {
    throw original(e)
  })
  let bytes = new Uint8Array(size), offset = 0
  for (let chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  let mediaType = matchesMediaType(bytes, 'audio/mpeg')
    ? 'audio/mpeg'
    : matchesMediaType(bytes, 'audio/wav')
    ? 'audio/wav'
    : ''
  if (!mediaType) {
    throw new ModelError('media_format', 'Unsupported music format')
  }
  let seconds = model == 'elevenlabs/music-v2' ? audioSeconds(bytes) : 0
  return { bytes, mediaType, cost: audioPrice(model, input, seconds) }
}
