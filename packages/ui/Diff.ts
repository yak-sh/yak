/**
 * Two versions of a text, line by line: each `Line` as both have it, gone
 * (`Line-gone`) or added (`Line-added`), marked `-` and `+` so it reads the
 * same in a terminal, and each run of lines both have, past a few around a
 * change, folded to a `Skip` that says how many. Given `before` and `after`,
 * `Diff` lays them out itself (`lines`).
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { diffComm } from 'node-diff3'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** A line as the diff shows it, or how many lines a skip folds. */
export type Shown = ['same' | 'gone' | 'added', string] | ['skip', number]

/// lines('a\nb\nc', 'a\nx\nc') -> [['same', 'a'], ['gone', 'b'], ['added', 'x'], ['same', 'c']]
/// lines('1\n2\n3\n4\nx', '1\n2\n3\n4\ny', 1) -> [['skip', 3], ['same', '4'], ['gone', 'x'], ['added', 'y']]
/// lines('a\nb', 'a\nb') -> [['skip', 2]]
/** Each line of `before` and `after` as a diff shows it, keeping `context`
 * lines both have beside each change and folding the rest. */
export let lines = (before: string, after: string, context = 3): Shown[] => {
  let parts = diffComm(before.split('\n'), after.split('\n'))
  return parts.flatMap((p, i): Shown[] => {
    if (!p.common) {
      return [
        ...(p.buffer1 ?? []).map((l): Shown => ['gone', l]),
        ...(p.buffer2 ?? []).map((l): Shown => ['added', l]),
      ]
    }
    let same = p.common
    let head = i ? context : 0, tail = i < parts.length - 1 ? context : 0
    if (same.length <= head + tail) return same.map((l) => ['same', l])
    return [
      ...same.slice(0, head).map((l): Shown => ['same', l]),
      ['skip', same.length - head - tail],
      ...same.slice(same.length - tail).map((l): Shown => ['same', l]),
    ]
  })
}

let Base = block('div', 'Diff', { Line: 'div', Skip: 'div' })
let { Line, Skip } = Base
let SIGN = { same: '  ', gone: '- ', added: '+ ' }

/** Two versions of a text, line by line. */
export let Diff: Part & Record<'Line' | 'Skip', Part> = Object.assign(
  ({ before, after, context, ...p }: Props) =>
    before == null && after == null ? h(Base, p) : h(
      Base,
      p,
      lines(String(before ?? ''), String(after ?? ''), context as number)
        .map(([k, v], i) =>
          k == 'skip'
            ? h(
              Skip,
              { key: i },
              `⋯ ${v} ${v == 1 ? 'line' : 'lines'} the same`,
            )
            : h(Line, { key: i, mod: k == 'same' ? undefined : k }, SIGN[k] + v)
        ),
    ),
  { Line, Skip },
)

/** What it is, in a line. */
export let description =
  'Two versions of a text, line by line: what went, what came, and how many lines between are the same.'

/** A terminal says a gone line in the negative colour, an added one in the
 * positive, and a skip muted. */
export let sheet = (c: Colors): Sheet => ({
  Diff: { gap: true },
  'Diff_Line-gone': { fg: c.negative },
  'Diff_Line-added': { fg: c.positive },
  Diff_Skip: { fg: c.muted, italic: true },
})

/** A persona's paragraph changed, one dropped, and lines folded between. */
export let specimens = (): Specimen[] => [
  [
    'Diff, before and after',
    h(Diff, {
      before: [
        '# Working here',
        'Run the tests without paths.',
        'Land with yak land.',
        'A gate takes ten minutes.',
        'Keep scratch in .scratch/.',
        'Name a component with its properties.',
        'Never write a UUID by hand.',
        'Delegate the work.',
        'Stop a process by its PID.',
      ].join('\n'),
      after: [
        '# Working here',
        'Run the tests without paths.',
        'Land with yak land.',
        'Keep scratch in .scratch/.',
        'Name a component with its properties.',
        'Never write a UUID by hand.',
        'Delegate the work, and its checks.',
        'Stop a process by its PID.',
      ].join('\n'),
      context: 1,
    }),
  ],
  [
    'Diff, its parts',
    h(
      Diff,
      {},
      h(Skip, {}, '⋯ 12 lines the same'),
      h(Line, {}, '  model: gpt-6.2-sol'),
      h(Line, { mod: 'gone' }, '- effort: low'),
      h(Line, { mod: 'added' }, '+ effort: high'),
    ),
  ],
]
