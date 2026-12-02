// The browser's line to the Operator's call, at the same PCM rate as speech.
import type { Line } from '@yaks/phone'
import { base64, unbase64 } from '@yaks/speech'
import { SLUG } from './names.ts'

export let BROWSER_VOICE = 'browser'
export let VOICE_RATE = 24_000
export let VOICE_SAMPLES = VOICE_RATE / 25

export type VoiceState = 'listening' | 'working'

/** The app beside the chat changed while the same call was open. */
export let browserApp = (data: string): string | undefined => {
  if (!data.startsWith('app:')) return undefined
  let app = data.slice(4)
  return app == '' || SLUG.test(app) ? app : undefined
}

export let browserLine: Line = {
  format: { encoding: 'linear16', rate: VOICE_RATE },
  perMinute: 0,
  frame: (data) => {
    if (data == 'end') return { stop: true }
    if (
      data.length != VOICE_SAMPLES * 2 / 3 * 4 ||
      !/^[A-Za-z0-9+/]+$/.test(data)
    ) return {}
    return { audio: unbase64(data) }
  },
  play: (audio) => JSON.stringify({ audio: base64(audio) }),
  clear: () => '{"clear":true}',
  mark: (name) => JSON.stringify({ mark: name }),
}
