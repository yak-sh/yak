import { relative } from '@yaks/ui/relative'
import { type Clock, system } from '@yaks/fp'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import type { App as Standing } from '@yaks/platform/directory-types'
import type { Directory } from '@yaks/platform/directory-client'
import type { Version } from '@yaks/platform/versions'

import { type AppDraft, namedDraft } from '@yaks/platform/draft-row'
export {
  type AppDraft,
  namedDraft,
  previewRows,
  previewRowsId,
  restoreDrafts,
  withLegacy,
} from '@yaks/platform/draft-row'

type Draft = Pick<AppDraft, 'eid' | 'at' | 'behind'>
type Write = {
  eid: string
  path: string
  sha: string | null
  at: string | null
}

/** When the draft was last written, or when it opened. */
export let editedAt = (
  draft: Draft,
  writes: Pick<Write, 'at'>[],
): string | null =>
  writes.reduce<string | null>(
    (at, w) => w.at && (!at || w.at > at) ? w.at : at,
    null,
  ) ?? draft.at

/** The paths a draft wrote, including paths it deleted. */
export let draftPaths = (writes: Pick<Write, 'path'>[]): string[] =>
  [...new Set(writes.map((w) => w.path))].sort()

// Which of two writes came last: the later time, and between two in the same
// millisecond the greater eid, so every reader folds them the same way. New
// edits advance past their draft's last stamp; this tie-break still resolves
// historical rows written before that guarantee.
let after = (a: Pick<Write, 'eid' | 'at'>, b: Pick<Write, 'eid' | 'at'>) =>
  (a.at ?? '') != (b.at ?? '') ? (a.at ?? '') > (b.at ?? '') : a.eid > b.eid

/** Writes newest first. */
export let newest = <W extends Pick<Write, 'eid' | 'at'>>(rows: W[]): W[] =>
  [...rows].sort((a, b) => after(a, b) ? -1 : after(b, a) ? 1 : 0)

/** The paths whose newest write in the draft deleted them. */
export let draftDeleted = (writes: Write[]): string[] => {
  let last = new Map(newest(writes).reverse().map((w) => [w.path, w]))
  return draftPaths([...last.values()].filter((w) => !w.sha))
}

/** Paths as a list says them, each one in `deleted` marked. */
export let pathWords = (paths: string[], deleted: string[]): string[] =>
  paths.map((path) => deleted.includes(path) ? `${path} (deleted)` : path)

/** The paths a draft wrote, as a list says them. */
export let draftWords = (writes: Write[]): string[] =>
  pathWords(draftPaths(writes), draftDeleted(writes))

/** Paths the draft wrote that differ between its base and live. */
export let crossedPaths = (
  paths: string[],
  base: number | null,
  live: number | null,
  versions: Version[],
): string[] => {
  if (live == null || (base ?? 0) >= live) return []
  let before = base ? versions.find((v) => v.version == base)?.files : {}
  let after = versions.find((v) => v.version == live)?.files
  return before && after ? paths.filter((p) => before[p] != after[p]) : []
}

/** The paths a draft wrote that a release since its base changed too. The
 * draft's whole copy of each is laid over the live files, so beside files
 * only the release changed it can call code that is no longer there. */
export let crossedSince = async (
  dir: Pick<Directory, 'deployAt'>,
  app: Standing,
  draft: Pick<AppDraft, 'base'>,
  paths: string[],
): Promise<string[]> => {
  let { base } = draft
  let live = app.version
  if (!paths.length || !live || (base ?? 0) >= live) return []
  let versions = await Promise.all([
    base ? dir.deployAt(app, base) : null,
    dir.deployAt(app, live),
  ])
  return crossedPaths(paths, base, live, versions.filter((v) => v != null))
}

/** The drafts a call that names none may land in: every open draft but
 * those a release left behind. */
export let current = <D extends Draft>(drafts: D[]): D[] =>
  drafts.filter((d) => !d.behind)

/** A named draft, the caller's only current one, or the app's only current one. */
let pick = <D extends AppDraft>(
  drafts: D[],
  asked?: string | null,
  owns?: (draft: AppDraft) => boolean,
) => {
  if (asked) return namedDraft(drafts, asked)
  let open = current(drafts)
  let mine = owns ? open.filter(owns) : []
  return mine.length == 1 ? mine[0] : open.length == 1 ? open[0] : undefined
}

type Retry = (draft: string) => RefusalText

/** What an editor can choose, with a call naming each draft. */
export let draftOptions = (
  drafts: { draft: AppDraft; writes?: Write[]; own?: boolean }[],
  retry: Retry,
  now: number,
  authors?: ReadonlyMap<string, string>,
): RefusalText =>
  refusalWords(...drafts.flatMap(({ draft, writes, own }, i) => {
    let first = writes?.reduce<string | null>(
      (at, w) => w.at && (!at || w.at < at) ? w.at : at,
      null,
    )
    let age = relative(draft.at ?? first, now) || 'age unknown'
    let name = draft.by && (authors?.get(draft.by) ?? draft.by)
    let author = [
      name ? `by ${name}` : '',
      draft.via ? `author session ${draft.via}` : '',
    ].filter(Boolean).join(' · ') || 'author unknown'
    let base = draft.base == null ? 'no base release' : `base v${draft.base}`
    let changed = writes &&
      (draftWords(writes).join(', ') || 'no files changed')
    return [
      (i ? '\n' : '') + `- ${draft.eid} · ${age} · ${author} · ${base}` +
      (own ? ' · yours' : '') +
      (draft.behind ? ' · left behind by a release' : '') +
      (changed ? ` · ${changed}` : '') + '\n',
      retry(draft.eid),
    ]
  }))

export let WRITE_DRAFT: RefusalText = refusalWords(
  'An ',
  commandRef('app_files'),
  ' write without draft opens a new draft.',
)

/** How a change after a release reaches the app: a new draft. */
let REDRAFT = refusalWords(
  'To change the app again, write the change with ',
  commandRef('app_files'),
  ' first, without draft: its answer names the new draft, and ',
  commandRef('app_deploy'),
  ' with that id releases it.',
)

/** Recovery when a named draft has closed. Older releases may lack its id. */
let closed = (
  app: string,
  asked: string,
  live: number | null,
  released: number | null,
) =>
  released != null && released == live
    ? `Draft ${asked} of ${app} was released as v${released}, the live ` +
      'version, so its change is already live. A release closes its draft: ' +
      'nothing more is written to it or released from it.'
    : (released == null
      ? `No open draft ${asked} for ${app}. It may have been released or discarded.`
      : `Draft ${asked} of ${app} was released as v${released}, which ` +
        'closed it.') +
      (live
        ? ` The live version is v${live}.`
        : ' The app has no live version yet.')

type App = { slug: string; version: number | null }

/**
 * Recovery for a deploy whose draft has closed. A release closed it, so the
 * change that follows is written into a new draft, not this one.
 *
 * ```ts
 * import { assertStringIncludes } from '@std/assert'
 * import { commandRef } from '@yaks/tools/errors'
 * import { deployDraftRefusal } from '@yaks/release/draft-choice'
 * let app = { slug: 'site', version: 10 }
 * let old = { eid: 'd2', at: null, behind: true as const }
 * let retry = (draft: string) => commandRef('app_deploy', { app: app.slug, draft })
 * let { message } = deployDraftRefusal(app, 'd1', [old], 10, retry)
 * assertStringIncludes(message, 'A release closes its draft')
 * assertStringIncludes(message, 'write the change with app_files first')
 * assertStringIncludes(message, retry(old.eid).text)
 * ```
 */
export let deployDraftRefusal = (
  app: App,
  asked: string,
  drafts: Draft[],
  released: number | null,
  retry: Retry,
): CallError => {
  if (!drafts.length && released == null) {
    let live = app.version == null
      ? 'The app has no live version yet.'
      : `The live version is v${app.version}.`
    return new CallError(
      'missing',
      `There are no open drafts for ${app.slug}. ${live}`,
      REDRAFT,
    )
  }
  let open = current(drafts)
  let calls = (ds: Draft[]) =>
    refusalWords(...ds.flatMap((d, i) => [i ? '\n' : '', retry(d.eid)]))
  let next = open.length == 1
    ? refusalWords(
      `The current draft is ${open[0].eid}. To release it, call:\n`,
      calls(open),
    )
    : open.length
    ? refusalWords(
      'Choose which open draft to release and send its call:\n',
      calls(open),
    )
    : drafts.length
    ? refusalWords(
      REDRAFT,
      ' Drafts a release left behind stay open. To release one, send its call:\n',
      calls(drafts),
    )
    : refusalWords(
      'There are no open drafts, so nothing waits to release. ',
      REDRAFT,
    )
  return new CallError(
    'missing',
    closed(app.slug, asked, app.version, released),
    next,
  )
}

/** Recovery for a requested live preview before the first release. */
export let firstPreview = (app: string, drafts: Draft[] | null): RefusalText =>
  refusalWords(
    `${app} has no release yet. `,
    ...(drafts == null
      ? [
        'An editor can preview its draft with ',
        commandRef('app_preview'),
        ' and released: false.',
      ]
      : drafts.length
      ? [
        `Preview ${
          drafts.length == 1 ? 'the private draft' : 'a private draft'
        } with `,
        commandRef('app_preview'),
        '. Use released: false and set draft to ' + drafts.map((d) =>
          `'${d.eid}'`
        ).join(' or ') + '. Call ',
        commandRef('app_deploy'),
        ' with that draft when it is ready for its first release.',
      ]
      : [
        'Use ',
        commandRef('app_files'),
        ' to write a draft, then call ',
        commandRef('app_preview'),
        ' with released: false.',
      ]),
  )

/** How to recover an app in the trash that still holds open drafts. */

type History<A> = {
  draftRelease: (app: A, draft: string) => Promise<number | null>
  written: (app: A, draft: string) => Promise<Write[]>
  writers: (ids: string[]) => Promise<ReadonlyMap<string, string>>
}

/** The draft app_files and app_preview use, reading history for recovery and
 * to distinguish the caller's latest edits. */
export let toolDraft = (
  retry: Retry,
  asked?: string | null,
  clock: Clock = system,
  hint: string | RefusalText = 'Choose a draft by calling:',
  owns?: (draft: AppDraft) => boolean,
  live?: { onAmbiguity?: boolean; latestOwn?: boolean; retry: RefusalText },
): <A extends App, D extends AppDraft>(
  history: History<A>,
  app: A,
  drafts: D[],
) => Promise<D | null> =>
async <A extends App, D extends AppDraft>(
  history: History<A>,
  app: A,
  drafts: D[],
) => {
  let picked = pick(drafts, asked, owns)
  if (picked) return picked
  let open = current(drafts)
  if (!asked && (!open.length || !!app.version && live?.onAmbiguity)) {
    return null
  }
  let own = open.filter((d) => owns?.(d))
  let writes = new Map<string, Promise<Write[]>>()
  let written = (draft: AppDraft) => {
    let held = writes.get(draft.eid)
    if (!held) writes.set(draft.eid, held = history.written(app, draft.eid))
    return held
  }
  if (!asked && app.version && live?.latestOwn && own.length > 1) {
    let edits = await Promise.all(own.map(async (draft) => ({
      draft,
      at: editedAt(draft, await written(draft)) ?? '',
    })))
    edits.sort((a, b) => b.at.localeCompare(a.at))
    if (edits[0].at > edits[1].at) return edits[0].draft
  }
  let ranked = [
    ...own,
    ...open.filter((d) => !owns?.(d)),
    ...drafts.filter((d) => d.behind),
  ]
  let [released, options, authors] = await Promise.all([
    asked ? history.draftRelease(app, asked) : null,
    Promise.all(ranked.map(async (draft) => ({
      draft,
      own: owns?.(draft),
      writes: await written(draft),
    }))),
    history.writers(ranked.flatMap((d) => d.by ? [d.by] : [])),
  ])
  let replacement = released != null && pick(drafts, undefined, owns)
  let choices = options.length
    ? refusalWords(
      replacement ? `Current draft: ${replacement.eid}.\n` : '',
      hint,
      '\n',
      draftOptions(options, retry, clock.now(), authors),
    )
    : refusalWords(
      'There are no open drafts. Omit draft to read live files with ',
      commandRef('app_files'),
      '. ',
      WRITE_DRAFT,
    )
  let next = app.version && live?.retry
    ? refusalWords(choices, '\nTo see the current release, send:\n', live.retry)
    : choices
  if (asked) {
    throw new CallError(
      'missing',
      closed(app.slug, asked, app.version, released),
      next,
    )
  }
  let unreleased = app.version ? '' : ' The app has no live version yet.'
  throw new CallError(
    'arguments',
    `${app.slug} has ${drafts.length} open drafts.${unreleased} Set draft to one of the listed IDs.`,
    next,
  )
}

/** What a writer asks to do with one of the drafts listed on the app. */
export type DraftAction = {
  app: string
  draft: string
  act: 'release' | 'discard'
  message?: string
}

/** A release result suitable for a member’s page. */
export class ReleaseRefusal extends CallError {}

/** A release from Upload or the app's Drafts tab. The Operator gets the
 * diagnostic and the exact draft. A release can roll back before it answers,
 * so the member sees the version that is still serving. */
export let memberRelease = async (
  draft: string | null,
  deploy: () => Promise<{ value?: Record<string, unknown> }>,
  current: () => Promise<number | null | undefined>,
  report: (
    failure: { request: string; message: string; stack?: string },
  ) => Promise<void>,
): Promise<number> => {
  let { value } = await deploy().catch(async (error) => {
    if (!(error instanceof CallError)) throw error
    let { code } = error
    if (code == 'access') {
      throw new ReleaseRefusal(
        code,
        'You need permission to release this draft.',
      )
    }
    if (code == 'missing' || code == 'stale') {
      throw new ReleaseRefusal(
        code,
        'Check the latest drafts before releasing your changes.',
      )
    }
    if (code == 'space_full') {
      throw new ReleaseRefusal(
        code,
        'Free up space before releasing your changes.',
      )
    }
    await report({
      request: draft ? 'release draft ' + draft : 'app_deploy',
      message: error.summary.split('\n', 1)[0],
      stack: error.message,
    })
    throw new ReleaseRefusal(
      code,
      draft
        ? 'The release stopped and your draft is still available.'
        : 'The update could not be released.',
    )
  })
  if (!value?.deployed || typeof value.version != 'number') {
    throw new ReleaseRefusal(
      'conflict',
      'Review your draft alongside the latest release before trying again.',
    )
  }
  let live = await current()
  if (live != value.version) {
    throw new ReleaseRefusal(
      'conflict',
      live
        ? `The new version is no longer live. Version ${live} is serving visitors.`
        : 'The new version is no longer live.',
    )
  }
  return value.version
}
