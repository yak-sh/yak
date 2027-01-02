import type { LinkRewriter } from '@yaks/serving/page-links'
import { paused } from '@yaks/directory/app-birth'
import {
  closedDeployDraft,
  deployDraftCall,
  keptSaid,
  mergedSaid,
  previewRecovery,
  released,
  type Releasing,
  rowCount,
  them,
} from './app-release.ts'
import { type Answer, type AppWork } from './app-tools.ts'
import { configured } from '@yaks/store/app-worker-config'
import { type App, type Space } from '@yaks/platform/directory-types'
import { namedDraft } from './draft-choice.ts'
import { draftArg } from './draft-files.ts'
import { type Rows } from './draft-merge.ts'
import { appUrl, type Host } from '@yaks/platform/host'
import { repairManifest, VOCABS } from '@yaks/store/manifest'
import { type Reload } from '@yaks/platform/versions'
import { pageLinks } from '@yaks/serving/page-links'
import { latest, releaseMessage, TURN, unheld } from './release-record.ts'
import { type Reach } from '@yaks/platform/tool-reach'
import type { Who } from '@yaks/platform/caller'
import { addressed, own } from '@yaks/platform/versions'
import {
  drafting,
  draftsOf,
  hashed,
  NEW,
  releasing,
  served,
} from './written.ts'
import { landedSaid, testPaths } from './app-tests.ts'
import { ranOver } from './app-test-tool.ts'
import { part } from '@yaks/effects/progress'
import { type Comp, derivedEid } from '@yaks/graph'
import {
  integerIn,
  refuse,
  SAFE_NONNEGATIVE,
  SAFE_POSITIVE,
  text,
} from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import { clock } from '@yaks/workerd/timing'
import { decodeHTML } from 'entities'

/** What a host lends a deploy beside the release itself. */
export type Deploying = {
  /** told before the first effect, after which a run cannot start over */
  beforeEffect?: () => Promise<void>
  /** note the first release a person made */
  first: () => Promise<unknown>
  /** what edits the links of a page as it streams */
  rewriter: () => LinkRewriter
}

// The release row is also the receipt for this invocation. Its identity is
// fixed before work starts, but the row exists only if the release commits.
let deployReceipt = (call: string) => derivedEid(`app-deploy:${call}`)

// The name the fence of this invocation's release carries, so its recovery
// lifts the fence a run that died left (versions.ts `unheld`).
let deployHolder = (call: string) => derivedEid(`app-deploy-fence:${call}`)

let deployedAnswer = (
  site: Host,
  space: Space,
  app: App,
  version: number,
  draft?: string | null,
  said = '',
  serves?: string,
): Answer => ({
  text:
    `deployed ${space.slug}/${app.slug} v${version}${
      draft ? ` from draft ${draft}` : ''
    }: ${appUrl(space, app, site)}` + said,
  space,
  value: {
    deployed: true,
    version,
    ...serves && { serves },
    ...draft && { draft },
  },
})

let repairVocab = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer> => {
  if (!await reach.admin()) throw refuse('access', 'platform admin required')
  let host = await work.making.release()
  let base = args.base
  if (!integerIn(base, SAFE_POSITIVE)) {
    throw refuse('arguments', 'base is the live version to repair')
  }
  let message = args.message === undefined
    ? undefined
    : releaseMessage(args.message, 'message')
  let source = repairManifest(text(args.repair_vocab, 'repair_vocab'))
  let { space, app, who, store } = await reach.app(args, true, true)
  let raw = host.raw
  let [file] = await hashed([{
    path: 'vocab.json',
    bytes: new TextEncoder().encode(source),
  }])
  let { version, said } = await released(
    host,
    space,
    app,
    who,
    store,
    {
      expectedVersion: base,
      message,
      patience: TURN,
      repair: true,
      over: async (live) => {
        if (VOCABS.some((path) => path in live)) {
          throw refuse(
            'conflict',
            'the live release already has a vocabulary file',
          )
        }
        let full = await host.copies().full(space, [file])
        if (full) throw refuse('space_full', full)
        await raw.put(addressed(file.sha), file.bytes)
        return { ...live, [file.path]: file.sha }
      },
    },
  )
  return {
    text: `repaired ${space.slug}/${app.slug} v${version}${said}`,
    space,
    value: { deployed: true, version },
  }
}

let cleanLinks = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer> => {
  if (!await reach.admin()) throw refuse('access', 'platform admin required')
  let host = await work.making.release()
  let { space, app, who, store } = await reach.app(args, true, true)
  let base = app.version ?? 0
  let raw = host.raw
  let live = await served(raw, app, host.git)
  let paths = own(Object.keys(live))
  let read = async (path: string) =>
    live[path] ? await raw.read(addressed(live[path])) : null
  let { config } = await configured(read)
  let mount = appUrl(space, app, work.site)
  let slug = `${app.slug}/`
  let hosts = paths.some((p) => /\.html$/i.test(p))
    ? await host.directory.hosts(space)
    : []
  let mounts = [
    mount,
    ...app.home ? [mount + slug] : [],
    ...hosts.flatMap((host) =>
      host.trashed || host.to
        ? []
        : host.serves == app.eid
        ? [`https://${host.name}/`]
        : host.serves == space.eid
        ? [`https://${host.name}/${app.home ? '' : slug}`]
        : []
    ),
  ]
  let { changes, skipped } = await pageLinks(
    paths,
    config,
    mounts,
    !!app.rooted,
    async (path) => {
      let bytes = await read(path)
      return bytes && new TextDecoder().decode(bytes)
    },
    () => work.deploying.rewriter(),
    decodeHTML,
  )
  let files = changes.map(({ path, count }) => ({ path, count }))
  let target = `${space.slug}/${app.slug}`
  if (!files.length || args.clean_page_links == 'report') {
    return {
      text: `${target} v${base}: ${files.length} files with legacy page links`,
      space,
      value: { deployed: false, version: base, files, skipped },
    }
  }
  if (args.base != base) {
    throw refuse('stale', `v${args.base} is no longer live`)
  }
  let writes = await hashed(changes.map(({ path, content }) => ({
    path,
    bytes: new TextEncoder().encode(content),
  })))
  let { version, said } = await released(
    host,
    space,
    app,
    who,
    store,
    {
      expectedVersion: base,
      message: 'Use extensionless links to app pages',
      patience: TURN,
      repair: true,
      over: async (current) => {
        if (writes.some(({ path }) => current[path] != live[path])) {
          throw refuse('stale', 'the live files changed; read the report again')
        }
        let full = await host.copies().full(space, writes)
        if (full) throw refuse('space_full', full)
        await Promise.all(
          writes.map(({ sha, bytes }) => raw.put(addressed(sha), bytes)),
        )
        return {
          ...current,
          ...Object.fromEntries(writes.map(({ path, sha }) => [path, sha])),
        }
      },
    },
  )
  return {
    text: `updated ${target} v${version}${said}`,
    space,
    value: { deployed: true, version, files, skipped },
  }
}

/** Release an app's draft, or act on its live release as an admin asked. */
export let deploy = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer> => {
  // Keep the call for recovery without allowing a resend to pick a new
  // draft or do any of the release's writes a second time.
  await work.deploying.beforeEffect?.()
  if (args.repair_vocab != null) return await repairVocab(reach, work, args)
  if (args.clean_page_links != null) return await cleanLinks(reach, work, args)
  let { call } = work.making
  let host = await work.making.release()
  let c = host.clock ?? clock()
  let { space, app, who, store } = await c.time(
    'inApp',
    () => reach.app(args, true, false, 'first-deploy'),
  )
  let reload = args.reload as Reload | undefined
  if (reload != null && reload != 'optional' && reload != 'required') {
    throw refuse('invalid', 'reload must be optional or required')
  }
  let base = args.base
  if (base != null && !integerIn(base, SAFE_NONNEGATIVE)) {
    throw refuse('invalid', 'base must be a nonnegative integer version')
  }
  let ifLive = args.if_live
  if (ifLive != null && !integerIn(ifLive, SAFE_NONNEGATIVE)) {
    throw refuse('invalid', 'if_live must be a nonnegative integer version')
  }
  if (args.confirm != null && typeof args.confirm != 'boolean') {
    throw refuse('invalid', 'confirm must be a boolean')
  }
  let rows = (args.rows ?? 'none') as Rows
  if (rows != 'none' && rows != 'all') {
    throw refuse('invalid', 'rows must be none or all')
  }
  if (args.skip_gate != null && typeof args.skip_gate != 'boolean') {
    throw refuse('invalid', 'skip_gate must be a boolean')
  }
  // A released draft whose preview rows its release left on the branch
  // is named to merge them, and nothing is released.
  let named = draftArg(args)
  let kept = named && named != NEW
    ? await host.directory.draftRows(app, named)
    : null
  if (kept) {
    if (rows != 'all') {
      throw refuse(
        'arguments',
        `draft ${named} was released as v${kept.version}; the ` +
          `${rowCount(kept.rows)} its preview wrote ` +
          `${kept.rows == 1 ? 'stays' : 'stay'} on its branch: rows: ` +
          `'all' merges ${them(kept.rows)} into the live app`,
      )
    }
    let { keptMerged } = await import('@yaks/release/draft-merge')
    let m = await keptMerged(
      host.merges(),
      space,
      app,
      kept,
      who,
    )
    return {
      text: `no version of ${space.slug}/${app.slug} was released; ` +
        `of the rows released draft ${named}'s preview left on its ` +
        'branch:' +
        (mergedSaid(m) || '\nnothing was left to merge'),
      space,
      value: {
        deployed: false,
        draft: named,
        merged: m.merged,
        conflicts: m.conflicts.length,
      },
    }
  }
  let message = args.message === undefined
    ? undefined
    : releaseMessage(args.message, 'message')
  paused(space, work.site)
  let retry = deployDraftCall(space, app, {
    base,
    if_live: ifLive,
    confirm: args.confirm,
    reload,
    message: args.message,
    rows: args.rows,
  })
  // Which draft it releases is read while the release reacquires its
  // caller (`released`), since neither waits on the other.
  let draft = draftsOf(host.directory, app).then(async (drafts) => {
    if (named && named != NEW && !namedDraft(drafts, named)) {
      throw await closedDeployDraft(
        host.directory,
        app,
        named,
        retry,
        drafts,
      )
    }
    return releasing(app, drafts, who, retry, named, work.making.clock)
  })
  draft.catch(() => {})
  // A release says what it is for: in the message given, the draft's, or the
  // name of the task it belongs to. One that says nothing is released too.
  let { task } = work.making
  if (task && !message && !(await draft)?.message) {
    message = await task.title({ space, app, who })
  }
  let { version, said, serves, review } = await released(
    host,
    space,
    app,
    who,
    store,
    {
      reload,
      base: base as number | undefined,
      expectedVersion: ifLive as number | undefined,
      confirm: args.confirm as boolean | undefined,
      message,
      draft,
      rows,
      // Every run that names its call keeps a receipt, the Operator's
      // in-process ones included: its recovery reads the receipt to know
      // whether the release committed before a restart ended the run.
      releaseEid: call ? deployReceipt(call) : undefined,
      tests: { skip: args.skip_gate === true },
      holder: call && deployHolder(call),
      // It outlasts its caller (@yaks/connector/outlasted-call), so it can wait its turn.
      patience: TURN,
    },
  )
  if (review) {
    return {
      text:
        `${space.slug}/${app.slug} is live at v${version}; base v${review.base} is behind. ` +
        'The draft was kept; no version was deployed.' +
        `\nWould remove: ${review.removed.join(', ') || '(none)'}` +
        `\nWould replace: ${review.replaced.join(', ') || '(none)'}` +
        '\nReview these files, then repeat app_deploy with the same base and confirm: true to release them.',
      space,
      value: { deployed: false, ...review },
    }
  }
  let lacks = await onTask(work, host, { space, app, who }, version, message)
  if (version == 1) {
    await part(
      () => work.deploying.first(),
      (e) =>
        caught(e, {
          request: 'first_deploy',
          space: space.slug,
          app: app.slug,
        }),
    )
  }
  return deployedAnswer(
    work.site,
    space,
    app,
    version,
    (await draft)?.eid,
    said + lacks,
    serves,
  )
}

// The release's commit, kept on the task it was for, and the line that asks for
// what the task lacks. The release stands whether or not this lands.
let onTask = async (
  work: AppWork,
  host: Releasing,
  at: { space: Space; app: App; who: Who },
  version: number,
  message?: string,
): Promise<string> => {
  let { task } = work.making
  if (!task) return ''
  let kept = await part(
    async () => {
      let made = await host.directory.deployAt(at.app, version)
      return await task.released(at, {
        commit: made?.appCommit ?? undefined,
        message: message ?? made?.message ?? undefined,
      })
    },
    (e) => caught(e, { tool: 'app_deploy', request: 'release task' }),
  )
  return kept.ok && kept.value ? `\n${kept.value}` : ''
}

type Receipt = NonNullable<
  Awaited<ReturnType<Releasing['directory']['deployReceipt']>>
>

// The preview rows a recovered release kept: the count it recorded, or one
// taken now where the run died before it.
let rowsRecovered = async (
  host: Releasing,
  { space, app, who }: { space: Space; app: App; who: Who },
  draft: string,
  rows?: Rows,
): Promise<string> => {
  let failed = (error: unknown) =>
    caught(error, { tool: 'app_deploy', request: 'recover preview rows' })
  let found = await part(() => host.directory.draftRows(app, draft), failed)
  if (!found.ok) return previewRecovery(space, app, draft, rows)
  let kept = found.value
  if (!kept) return ''
  if (rows == 'all') return previewRecovery(space, app, kept.draft, rows)
  let counted = await part(async () => {
    if (kept.rows != null) return kept.rows
    let { draftKept } = await import('./draft-merge.ts')
    return await draftKept(
      host.merges(),
      space,
      app,
      { eid: kept.draft, by: kept.by, branch: kept.branch },
      who,
    )
  }, failed)
  return counted.ok
    ? keptSaid(counted.value, { eid: kept.draft }, space, app)
    : previewRecovery(space, app, kept.draft, rows)
}

// What a recovered release's tests found: the result it recorded, or, where
// the run died before that, a run of them now, landed as the deploy lands its
// own. Only the live release's files can be run over the live rows.
let testsRecovered = async (
  host: Releasing,
  { space, app, who }: { space: Space; app: App; who: Who },
  { version, tested }: Receipt,
  skip: boolean,
): Promise<string> => {
  if (tested) {
    return landedSaid(tested, !!tested.skipped) +
      (tested.failed ? "\nEach failure is in the app's errors." : '')
  }
  let { tests } = host
  if (!tests) return ''
  if (app.version != version) {
    let was = await part(
      () => host.directory.deployAt(app, version),
      (error) =>
        caught(error, { tool: 'app_deploy', request: 'recover tests' }),
    )
    if (was.ok && !testPaths(Object.keys(was.value?.files ?? {})).length) {
      return ''
    }
    return `\nNo test results were recorded for v${version}, and ` +
      `v${app.version} is live now. app_test runs the live version's tests.`
  }
  let ran = await part(async () => {
    let live = await drafting(host.raw, host.directory, app, null)
    let suite = testPaths(Object.keys(live.files))
    if (!suite.length) return ''
    return await tests.landed(
      space,
      app,
      who,
      version,
      ranOver(tests, space, app, who, live, suite),
      {
        fail: app.testing?.fail ?? 'report',
        skip,
        back: () => host.rollback({ space: space.slug, app: app.slug }),
      },
    )
  }, (error) => caught(error, { tool: 'app_deploy', request: 'recover tests' }))
  return ran.ok
    ? ran.value
    : '\nWe couldn’t confirm the test results. Run app_test to check this release.'
}

/** How a deploy that lost its runner ended, from the release history. What
 * the run had left to do once its release was live, counting the preview's
 * rows and running the tests, is done here. */
export let recovered = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer | undefined> => {
  let { call } = work.making
  if (!call || args.repair_vocab != null || args.clean_page_links != null) {
    return
  }
  let host = await work.making.release()
  let { space, app, who } = await reach.app(args, true)
  let release = await host.directory.deployReceipt(app, deployReceipt(call))
  // No release committed: the run died, and a fence it held would keep
  // the next release waiting until it is abandoned. A merge of a released
  // draft's rows (`rows: all`) keeps no receipt, so only a release says
  // for certain that nothing went live.
  if (!release) {
    await unheld(host.directory, space, app, deployHolder(call), who)
    if (args.rows == 'all') return
    let live = (await latest(host.directory, space, app)).version ?? 0
    return {
      // An update restarts every object and ends a deploy under way.
      // Said as expected, or the Operator reports it with platform_bug.
      text: `no version of ${space.slug}/${app.slug} was released: a ` +
        'restart, as each yaks.app update makes, ended this deploy ' +
        `before its release committed. v${live} is still live. Call ` +
        'app_deploy again with the same arguments to release it. This ' +
        'is the expected recovery, not a fault, and needs no report.',
      space,
      value: { deployed: false, live, interrupted: true },
    }
  }
  let lacks = await onTask(work, host, { space, app, who }, release.version)
  let at = { space, app, who }
  let kept = release.draft
    ? await rowsRecovered(host, at, release.draft, args.rows as Rows)
    : ''
  let checked = await testsRecovered(
    host,
    at,
    release,
    args.skip_gate === true,
  )
  return deployedAnswer(
    work.site,
    space,
    app,
    release.version,
    release.draft,
    '\nRecovered from the release history after a restart.' +
      (kept ||
        (args.rows == 'all'
          ? ' The release committed, but this does not confirm the draft rows were merged.'
          : '')) +
      checked + lacks,
  )
}
