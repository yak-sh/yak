import type { Comp } from '@yaks/graph'
import { folds, line, type Seen, WHOSE } from '@yaks/tracker/unseen'
import { text } from '@yaks/tools/arguments'

/** What this tool reads of its host's way to an app (`args`' `space` and
 * `app`), admitted as the caller: `write` asks for a writer's seat, `over` lets
 * the platform's admin in. */
export type Reaching<At> = {
  app: (args: Comp, write?: boolean, over?: boolean) => Promise<At>
}

let ids = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

/** Whether app_errors is archiving instead of only reading. */
export let errorSelection = (
  args: Comp,
): { fixed: string[]; seen: string[] } | undefined => {
  let fixed = ids(args.fixed, 'fixed')
  let seen = args.seen === true ? ['all'] : ids(args.seen, 'seen')
  return fixed.length || seen.length ? { fixed, seen } : undefined
}

const STORE_WAKING =
  "this app's store was still starting, so errors its own sessions " +
  'recorded there are not listed; call app_errors again to see them.'

/** The host's error reports and warnings for an admitted app. */
export type Diagnostics<At> = {
  archive: (
    at: At,
    selection: NonNullable<ReturnType<typeof errorSelection>>,
  ) => Promise<number>
  open: (at: At, late: () => void) => Promise<Seen[]>
  words: (at: At) => Promise<string[]>
  icon: (at: At) => Promise<string | undefined>
}

/** List open errors, optionally archiving selected reports first. */
export let errors = async <At extends { space: S }, S>(
  reach: Reaching<At>,
  diagnostics: Diagnostics<At>,
  args: Comp,
): Promise<{ text: string; space: S; heard?: true }> => {
  let done = errorSelection(args)
  let at = await reach.app(args, !!done, !done)
  let gone = done ? await diagnostics.archive(at, done) : 0
  let waking = false
  let [seen, words, icon] = await Promise.all([
    diagnostics.open(at, () => waking = true),
    diagnostics.words(at),
    diagnostics.icon(at),
  ])
  let said = [
    ...gone ? [`archived ${gone}`] : [],
    ...folds(seen).map(line),
  ]
  let warnings = [
    ...words,
    ...icon ? [icon] : [],
    ...waking ? [STORE_WAKING] : [],
  ]
  return {
    text: [
      said.join('\n') || 'no open errors',
      ...seen.length ? [WHOSE] : [],
      ...warnings.map((one) => `warning: ${one}`),
    ].join('\n'),
    space: at.space,
    ...(seen.length || warnings.length) ? { heard: true } : {},
  }
}
