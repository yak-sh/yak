// The changes the vocabulary document has made (vocab.json), each a lens step
// every reader of one runs first (@yaks/fp/lens `format`). A change to the
// format is a step added here, so no reader handles an older shape.
import { type Format, format } from '@yaks/fp/lens'
import type { VocabDoc } from './types.ts'

/** Read a vocabulary document with `vocabFormat.read`, and write one with
 * `vocabFormat.write`.
 *
 * ```ts
 * import { vocabFormat } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let old = {
 *   $defs: {
 *     show: {
 *       tool: true,
 *       input: { id: {}, all: {} },
 *       options: { positional: ['id'], rest: 'id', short: { a: 'all' } },
 *     },
 *   },
 * }
 * equal(vocabFormat.read(old).$defs.show as unknown, {
 *   tool: true,
 *   input: { id: {}, all: { short: 'a' } },
 *   positional: ['id...'],
 * })
 * ```
 */
export let vocabFormat: Format = format('@yaks/vocab', [{
  // A tool's `options{positional, rest, short, forward}` became `positional`,
  // whose last name may end in `...`, `forward`, and `short` on each input.
  step: 20261002194329,
  ops: [{
    in: {
      path: '$defs.*',
      where: { tool: true, options: null },
      ops: [{ remove: { path: 'options', default: null } }],
    },
  }, {
    in: {
      path: '$defs.*',
      where: { tool: true },
      ops: [
        { rename: { from: 'options.positional', to: 'positional' } },
        { rename: { from: 'options.forward', to: 'forward' } },
        {
          scatter: {
            from: 'options.short',
            to: 'input',
            keyword: 'short',
            key: 'value',
          },
        },
        {
          concat: {
            from: ['options.rest', { value: '...' }],
            to: 'positional',
            append: true,
            absorb: true,
          },
        },
        { remove: { path: 'options', default: {} } },
      ],
    },
  }],
}])

/** One document or several, each in the current shape. */
export let current = (input: VocabDoc | VocabDoc[]): VocabDoc[] =>
  [input].flat().map((doc) => vocabFormat.read(doc))
