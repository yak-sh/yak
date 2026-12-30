/**
 * Whether a turn is the listener's: the conversation logic every channel
 * shares, a group text, a chat room or a call alike (D-465). A channel says
 * only whether words were said where others hear them (`group`) and whether
 * they were said to the listener (`to`: naming it, replying to it, or to it
 * alone). The listener reads everything it hears; in a group it answers only
 * when the words are for it and their speaker is done, and otherwise answers
 * {@link PASS}, which says nothing anywhere. A pause is not a turn.
 *
 * @module
 */

/** What the listener answers to stay quiet: a turn answered with it alone is
 * kept in its transcript and sent nowhere ({@link passes}). */
export let PASS = '(listening)'

/** Whether an answer is {@link PASS}, which no channel sends, or a sentinel
 * a model writes in its place to say nothing: `NO_REPLY` and its variants,
 * with or without brackets, in any case.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { passes } from '@yaks/session/turn'
 * equal(passes(' (listening)\n'), true)
 * equal(passes('(NO_REPLY)'), true)
 * equal(passes('NO_REPLY'), true)
 * equal(passes('[no reply]'), true)
 * equal(passes('No-reply.'), true)
 * equal(passes('Sure, (listening) to you.'), false)
 * equal(passes('No reply came from them yet.'), false)
 * ```
 */
export let passes = (text: string): boolean => QUIET.test(text.trim())

/** Whether a reply says nothing: it has no words, or only {@link passes}.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { silent } from '@yaks/session/turn'
 * equal(silent(' \n'), true)
 * equal(silent('(listening)'), true)
 * equal(silent('Done.'), false)
 * ```
 */
export let silent = (text: string): boolean => !text.trim() || passes(text)

let QUIET = /^[([{<]?\s*(listening|no[\s_-]*reply)\s*[)\]}>]?\.?$/i

/** An answer's words without a {@link PASS} a model wrote after them on a
 * line of its own: the words are its reply, and the sentinel says nothing
 * more. An answer that only passes is left as it is.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { worded } from '@yaks/session/turn'
 * equal(worded('I sent it.\n\n(listening)'), 'I sent it.')
 * equal(worded('Done.\nNO_REPLY\n'), 'Done.')
 * equal(worded('(listening)'), '(listening)')
 * equal(worded('Sure, (listening) to you.'), 'Sure, (listening) to you.')
 * ```
 */
export let worded = (text: string): string => {
  let lines = text.trimEnd().split('\n')
  if (lines.length < 2 || !passes(lines.at(-1)!)) return text
  return lines.slice(0, -1).join('\n').trimEnd()
}

/** Whether `text` names the listener by one of `names`, as words of their
 * own, in any case: how a channel without mentions (a group text) knows the
 * words were said to it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { named } from '@yaks/session/turn'
 * equal(named('Hey Mabel, what time is it?', ['Mabel', 'operator']), true)
 * equal(named('ask the operator', ['Mabel', 'operator']), true)
 * equal(named('Mabelle said so', ['Mabel']), false)
 * ```
 */
export let named = (text: string, names: string[]): boolean =>
  names.filter((n) => n.trim()).some((n) =>
    new RegExp(
      `(^|[^\\p{L}\\p{N}])${escaped(n.trim())}($|[^\\p{L}\\p{N}])`,
      'iu',
    )
      .test(text)
  )

let escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What the listener is told before words, about whose turn it is: nothing
 * where they were said to it alone; in a group, that everyone in it reads the
 * answer, whether the words were said to it, and when to answer {@link PASS}.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { cue } from '@yaks/session/turn'
 * equal(cue({ group: false, to: true }), '')
 * equal(cue({ group: true, to: false }).includes('not said to you'), true)
 * equal(cue({ group: true, to: true }).includes('not said to you'), false)
 * ```
 */
export let cue = (said: { group: boolean; to: boolean }): string =>
  said.group
    ? `In a group: everyone in it reads your answer.${
      said.to ? '' : ' These words were not said to you.'
    } Answer only when they are for you and their speaker is done; while people talk among themselves, or someone is thinking aloud and more is coming, answer ${PASS} alone, which sends nothing. `
    : ''
