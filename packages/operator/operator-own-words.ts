import type { Bundle, Comp } from '@yaks/graph'
import { kindOf, textOf } from '@yaks/session'
import { spoken } from './operator-draw.ts'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/**
 * The words of a conversation's line as `person` gave them, or undefined for
 * a line that is not their own: the Operator's, a helper's, the platform's,
 * and words another writer is named for (an outside agent's, a letter's, a
 * caller's on the phone, which the platform does not take for the person's).
 * They come as the conversation draws them (operator-draw.ts `spoken`):
 * without the framing the model reads before them and the notes put after.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ownWords } from './operator-own-words.ts'
 * let line = (b: object) => ({
 *   entity: { eid: 'e' }, entry: { session: 's' }, created: { by: 'ada' },
 *   content: { body: 'Ship it.' }, ...b,
 * })
 * equal(ownWords(line({}), 'ada'), 'Ship it.')
 * equal(ownWords(line({
 *   content: { body: 'By text: Ship it.' },
 *   channel: { name: 'text', framing: 'By text: ' },
 * }), 'ada'), 'Ship it.')
 * equal(ownWords(line({}), 'bob'), undefined)
 * equal(ownWords(line({ system: {} }), 'ada'), undefined)
 * equal(ownWords(line({ output: { source: 'a' } }), 'ada'), undefined)
 * equal(ownWords(line({ entry: { session: 's', from: 'an outside agent' } }), 'ada'), undefined)
 * equal(ownWords(line({ voice_call: { call: 'c' } }), 'ada'), undefined)
 * ```
 */
export let ownWords = (
  line: Bundle | undefined,
  person: string,
): string | undefined =>
  line && person && comp(line, 'created')?.by == person &&
    kindOf(line) == 'input' &&
    !['system', 'notice', 'voice_call', 'operator_call'].some((c) =>
      c in line
    ) &&
    !comp(line, 'entry')?.from
    ? spoken(line, textOf(line)).trim() || undefined
    : undefined
