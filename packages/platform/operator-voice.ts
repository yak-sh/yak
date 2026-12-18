// The browser's line to the Operator's call, at the same PCM rate as speech.
import type { Bundle } from '@yaks/graph/bundle'
import type { Line } from '@yaks/phone'
import { base64, spokenProse, unbase64 } from '@yaks/speech'
import { SLUG } from './names.ts'
import { type PageContext, pageContext } from './operator-panel.ts'
import { cameBy } from './operator-source.ts'

export let BROWSER_VOICE = 'browser'
export let VOICE_RATE = 24_000
export let VOICE_SAMPLES = VOICE_RATE / 25

export type VoiceState = 'listening' | 'working'

/** Voice directions belong to the recording. In writing brackets can be
 * Markdown or part of the person's message. */
export let transcribed = (entry: Bundle, text: string, channel?: unknown) => {
  let via = channel ?? cameBy(entry).name
  return entry.operator_call || via == 'voice' || via == BROWSER_VOICE
    ? spokenProse(text)
    : text
}

/** The app beside the chat changed while the same call was open. */
export let browserApp = (data: string): string | undefined => {
  if (!data.startsWith('app:')) return undefined
  let app = data.slice(4)
  return app == '' || SLUG.test(app) ? app : undefined
}

/** The page beside the chat changed while the same call was open, as the
 * yaks.app extension's panel says it: `page:` and the page's context as JSON,
 * or null for none it may see. Undefined for a frame that says no page.
 *
 * ```ts
 * import { browserPage } from '@yaks/platform/operator-voice'
 * import { equal } from '@yaks/testing'
 * equal(browserPage('page:{"page":"https://a.com/","title":"A"}')?.title, 'A')
 * equal(browserPage('page:null'), null)
 * equal(browserPage('app:recipes'), undefined)
 * ```
 */
export let browserPage = (
  data: string,
): PageContext | null | undefined => {
  if (!data.startsWith('page:')) return undefined
  try {
    return pageContext(JSON.parse(data.slice(5)), null)
  } catch {
    return null
  }
}

/** The page beside a call, as the talking model is told it: its title and
 * address, and what the caller selected there.
 *
 * ```ts
 * import { pageWords } from '@yaks/platform/operator-voice'
 * import { equal } from '@yaks/testing'
 * equal(
 *   pageWords({ page: 'https://a.com/soup', title: 'Soup', selection: 'leeks' }),
 *   'The caller is on the page "Soup" (https://a.com/soup), and selected "leeks" there.',
 * )
 * equal(pageWords(null), 'The caller is on a page their browser keeps from you.')
 * ```
 */
export let pageWords = (page: PageContext | null): string =>
  page
    ? `The caller is on the page "${page.title || page.page}" (${page.page})${
      page.selection ? `, and selected "${page.selection}" there` : ''
    }.`
    : 'The caller is on a page their browser keeps from you.'

export let browserLine: Line = {
  format: { encoding: 'linear16', rate: VOICE_RATE },
  perMinute: 0,
  frame: (data) => {
    if (data == 'end') return { stop: true }
    if (data == 'hidden' || data == 'shown') return { away: data == 'hidden' }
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
