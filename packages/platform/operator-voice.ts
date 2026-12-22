// The browser's line to the Operator's call, at the same PCM rate as speech.
import type { Bundle, Comp } from '@yaks/graph/bundle'
import type { Line } from '@yaks/phone'
import {
  base64,
  type Fragment,
  goesOn,
  spokenProse,
  unbase64,
} from '@yaks/speech'
import { PLATFORM, SLUG } from './names.ts'
import { type PageContext, pageContext } from './operator-panel.ts'
import { cameBy } from './operator-source.ts'

export let BROWSER_VOICE = 'browser'
export let VOICE_RATE = 24_000
export let VOICE_SAMPLES = VOICE_RATE / 25

export type VoiceState = 'listening' | 'working'

/** The platform's words a call may hear and say, whoever is on it. */
export let PLATFORM_WORDS = [PLATFORM, 'yaks app', 'Operator']

/** The words a call hears and writes: the platform's, then a space's own
 * names (its Operator, address, apps and people), each once, on one line, and
 * no email address among them.
 *
 * ```ts
 * import { callWords } from '@yaks/platform/operator-voice'
 * import { equal } from '@yaks/testing'
 * equal(callWords(['Ember', ' Trip\nplans ', 'Ember', '', 'a@b.com']), [
 *   'yaks.app',
 *   'yaks app',
 *   'Operator',
 *   'Ember',
 *   'Trip plans',
 * ])
 * ```
 */
export let callWords = (names: readonly string[] = []): string[] =>
  [
    ...new Set(
      [...PLATFORM_WORDS, ...names]
        .map((name) => name.replace(/\s+/g, ' ').trim().slice(0, 60))
        .filter((name) => name && !name.includes('@')),
    ),
  ].slice(0, 100)

/** Voice directions belong to the recording. In writing brackets can be
 * Markdown or part of the person's message. */
export let transcribed = (entry: Bundle, text: string, channel?: unknown) => {
  let via = channel ?? cameBy(entry).name
  return entry.operator_call || via == 'voice' || via == BROWSER_VOICE
    ? spokenProse(text)
    : text
}

// The pieces a line said aloud on a call came in, where their times say when.
// A line that names its speaker, as a voice room's do, is more than its
// pieces: the timeline does not say who spoke, so it stays a line.
let pieces = (b: Bundle): Fragment[] | undefined => {
  let called = b.operator_call as Comp | undefined
  let parts = called?.parts as Fragment[] | undefined
  if (!parts?.length || parts[0].start == null) return
  let body = String((b.content as Comp | undefined)?.body ?? '')
  return spokenProse(body) == spokenProse(joined(parts)) ? parts : undefined
}

let joined = (parts: Fragment[]) => parts.map((p) => p.text).join('')

/** `entries` with each side's lines of a call joined into the turns they
 * were said in (@yaks/speech `goesOn`), each turn where its first line was,
 * so one side's words keep growing in one place while the other talks. `of`
 * is the lines of each turn of several, by its first. */
export let turns = (
  entries: Bundle[],
): { entries: Bundle[]; of: Map<string, string[]> } => {
  let out: Bundle[] = []
  let of = new Map<string, string[]>()
  // Each side's newest turn, by where it stands in `out`.
  let open = new Map<string, { at: number; parts: Fragment[] }>()
  for (let b of entries) {
    let parts = pieces(b)
    if (!parts) {
      out.push(b)
      continue
    }
    let called = b.operator_call as Comp
    let side = `${called.call}|${!!called.said}`
    let turn = open.get(side)
    let first = turn && out[turn.at]
    if (
      !turn || !first || !goesOn(turn.parts, parts) ||
      !first.archived != !b.archived
    ) {
      open.set(side, { at: out.length, parts })
      out.push(b)
      continue
    }
    // A model's next response can open on a word with no space before it.
    let [head, ...rest] = parts
    let apart = /^\p{Lu}/u.test(head.text)
    turn.parts = [
      ...turn.parts,
      apart ? { ...head, text: ' ' + head.text } : head,
      ...rest,
    ]
    let eid = first.entity.eid
    of.set(eid, [...of.get(eid) ?? [eid], b.entity.eid])
    out[turn.at] = {
      ...first,
      content: { ...first.content as Comp, body: joined(turn.parts) },
      operator_call: { ...first.operator_call as Comp, parts: turn.parts },
    }
  }
  return { entries: out, of }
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
