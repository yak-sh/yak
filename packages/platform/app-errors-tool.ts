import type { Comp } from '@yaks/graph'
import { folds, line, type Seen } from '@yaks/tracker/unseen'
import { errorSelection } from './app-tools-vocab.ts'
import type { Answer } from './app-answer.ts'
import type { AppAt, Reach } from './tool-reach.ts'

const STORE_WAKING =
  "this app's store was still starting, so errors its own sessions " +
  'recorded there are not listed; call app_errors again to see them.'

/** The host's error reports and warnings for an admitted app. */
export type Diagnostics = {
  archive: (
    at: AppAt,
    selection: NonNullable<ReturnType<typeof errorSelection>>,
  ) => Promise<number>
  open: (at: AppAt, late: () => void) => Promise<Seen[]>
  words: (at: AppAt) => Promise<string[]>
  icon: (at: AppAt) => Promise<string | undefined>
}

/** List open errors, optionally archiving selected reports first. */
export let errors = async (
  reach: Reach,
  diagnostics: Diagnostics,
  args: Comp,
): Promise<Answer> => {
  let done = errorSelection(args)
  let at = await reach.app(args, !!done, !done)
  let gone = done ? await diagnostics.archive(at, done) : 0
  let waking = false
  let [seen, words, icon] = await Promise.all([
    diagnostics.open(at, () => waking = true),
    diagnostics.words(at),
    diagnostics.icon(at),
  ])
  let said = [...gone ? [`archived ${gone}`] : [], ...folds(seen).map(line)]
  let warnings = [
    ...words,
    ...icon ? [icon] : [],
    ...waking ? [STORE_WAKING] : [],
  ]
  return {
    text: [
      said.join('\n') || 'no open errors',
      ...warnings.map((one) => `warning: ${one}`),
    ].join('\n'),
    space: at.space,
  }
}
