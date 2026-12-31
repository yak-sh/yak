// What Workers Builds says happened to a build of a Worker, read from the queue
// its event subscription writes to. A deploy command may deploy production and
// then staging, so a build says what it deployed only through the step its log
// shows failing: one that fails before production deploys leaves the live
// version serving and the fix in it never arrives, while one that fails at
// staging has already deployed production. An unreadable log claims neither.
//
// Every failed build goes to the tracker before the event is acknowledged.
// Its UUID identifies the occurrence on redelivery. The failing step and
// diagnostic group builds by cause, or the report says why the log is unread.
//
// One queue can hear of several Workers' builds, and each failure is reported.
// A push's first failure of the host's own Worker also starts a rebuild of
// main, since the deploy hook builds that Worker alone. The host's receipt
// gives each commit one rebuild. Deploy hook events omit the commit, so they
// only report their failure. The log's checkout or the host's retry note
// names their commit when available. A build that uploaded the Worker handling
// its event, failed later or not, is handed to the host's `started`.

import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { type Built as Line, line } from '@yaks/query'
import { caught, deliverDefect, observer } from '@yaks/workerd/defects'
import type { Account } from './api.ts'
import { buildUrl as dashboard, deployed, workerBuildLogs } from './builds.ts'
import { type Hooked, pressed } from './hook.ts'

/** The bindings a Worker that hears of its builds holds. */
export type Env = Account & {
  /** the user-owned token a build's log is read with */
  BUILD_LOG_TOKEN?: string
  /** the deploy hook of {@link PRODUCTION}, a URL that is its own credential */
  BUILD_HOOK?: string
  WORKER_NAME?: string
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
}

/** The rows a commit's receipt and a rebuild's note are kept in. A write whose
 * `$was` no longer holds is refused as Stale. */
export type Rows = {
  query: (line: Line) => Promise<Bundle[]>
  write: (bundles: Bundle[]) => Promise<unknown>
}

/** What a host lends the reading of its builds. */
export type Host = {
  rows: Rows
  /** what a newly uploaded Worker starts with; a throw leaves its event
   * unacknowledged, to be tried again */
  started: () => Promise<unknown>
}

/** The part of a Workers Builds event this reads. */
export type Built = {
  type?: string
  source?: { workerName?: string }
  payload?: {
    buildUuid?: string
    runningAt?: string
    stoppedAt?: string
    buildTriggerMetadata?: {
      branch?: string
      commitHash?: string
      commitMessage?: string
    }
  }
}

/** A build that did not deploy: the error the tracker is handed. */
export class BuildFailed extends Error {
  override name = 'BuildFailed'
}

/** A failed build as it is reported. */
export type Broke = {
  build: string
  uuid?: string
  commit?: string
  request: string
  error: BuildFailed
  tags: { worker: string; commit?: string; branch?: string }
}

/** The branch whose builds deploy. */
export let PRODUCTION: string = 'main'

/** What a failed build of {@link PRODUCTION} is filed as, and nothing for any
 * other event. */
export let broke = (b: Built): Broke | null => {
  if (b.type != 'cf.workersBuilds.worker.build.failed') return null
  let worker = b.source?.workerName ?? 'yak'
  let { branch, commitHash, commitMessage } = b.payload?.buildTriggerMetadata ??
    {}
  if (branch && branch != PRODUCTION) return null
  let short = commitHash?.slice(0, 8) || 'unknown'
  return {
    build: b.payload?.buildUuid ?? short,
    uuid: b.payload?.buildUuid,
    commit: commitHash || undefined,
    request: `BUILD ${worker} ${short}`,
    error: new BuildFailed(
      `the Workers Build of ${worker} at ${short} (${branch ?? '?'}) failed` +
        (commitMessage ? `: ${commitMessage}` : ''),
    ),
    tags: { worker, commit: commitHash || undefined, branch },
  }
}

/** The dashboard's build details page for a reported failure. */
export let buildUrl = (env: Env, b: Broke): string | undefined =>
  dashboard(env, b.tags.worker, b.uuid)

/** The failure as the build of `commit`. */
let named = (b: Broke, commit: string): Broke => ({
  ...b,
  commit,
  request: `BUILD ${b.tags.worker} ${commit.slice(0, 8)}`,
  tags: { ...b.tags, commit },
  error: new BuildFailed(
    b.error.message.replace('at unknown', `at ${commit.slice(0, 8)}`),
  ),
})

/** The failure as the build of the commit the host asked the deploy hook to
 * build, when it names none and the host started it. */
export let asked = async (rows: Rows, b: Broke): Promise<Broke> => {
  if (b.commit || !b.uuid) return b
  let [row] = await rows.query(line`.entity.eid=${b.uuid}&.built`)
    .catch((error) => {
      caught(error, { request: 'read built', build: b.uuid })
      return []
    })
  let commit = (row?.built as { commit?: string } | undefined)?.commit
  return commit ? named(b, commit) : b
}

let logsOf = (env: Env, uuid?: string) =>
  workerBuildLogs(env, uuid, {
    caught: (error) =>
      caught(error, { request: 'read build logs', build: uuid }),
  })

/** Enrich one failure at the reporting boundary, leaving raw logs behind.
 * It names the commit it built, from its event, the host's note or its log.
 * Its `cause` is the failing step and its error, or why the log is unread. */
export let diagnosed = async (
  env: Env,
  b: Broke,
): Promise<Broke & { cause: string }> => {
  let detail = await logsOf(env, b.uuid)
  let logged = typeof detail == 'string' ? undefined : detail.commit
  if (!b.commit && logged) b = named(b, logged)
  let summary = typeof detail == 'string'
    ? `Details unavailable: ${detail}`
    : `Step: ${detail.step}; error: ${detail.reason}; ${deployed(detail)}`
  let link = buildUrl(env, b)
  return {
    ...b,
    cause: typeof detail == 'string'
      ? `log unread: ${detail}`
      : `${detail.step}: ${detail.reason}`,
    error: new BuildFailed(
      `${b.error.message}. ${summary}. Build log: ${
        link ?? 'location unavailable'
      }`,
    ),
  }
}

/** Note a failed build in the host's rows as `eid`'s receipt, and say whether
 * it is the first: a later note finds the receipt and lands nothing. */
export let first = async (
  rows: Rows,
  eid: string,
  b: Broke,
): Promise<boolean> => {
  let failed = { at: new Date().toISOString(), reason: b.error.message }
  try {
    await rows.write([{
      entity: { eid },
      $was: { failed: { at: null } },
      failed,
    }])
    return true
  } catch (e) {
    if (e instanceof Stale) return false
    throw e
  }
}

/** Start {@link PRODUCTION}'s build again through its deploy hook, the
 * `BUILD_HOOK` secret, and say what came of it (hook.ts). The hook builds the
 * branch's head: when a build of it is already pending, a push after the
 * failed one or the catch-up's ask, the hook starts none and answers
 * that a pending build already exists. */
export let rebuild = async (env: Env): Promise<Hooked> => {
  if (!env.BUILD_HOOK) return { started: false, said: 'no BUILD_HOOK' }
  try {
    return await pressed(env.BUILD_HOOK, { observe: observer() })
  } catch (e) {
    // Transport errors can include the deploy hook's credential-bearing URL.
    if (!(e as { counted?: boolean }).counted) {
      caught(new Error('failed to reach deploy hook'), {
        request: 'rebuild deploy hook',
      })
    }
    return { started: false, said: 'failed to reach deploy hook' }
  }
}

/** The queue's messages, as Cloudflare hands a consumer them. */
export type Batch = { messages: readonly { body: Built; ack(): void }[] }

let retryPush = async (
  env: Env,
  rows: Rows,
  event: Broke,
  commit: string,
) => {
  let once = await first(rows, commit, event).catch((why) => {
    caught(why, { request: `record the first failure of ${event.request}` })
    return false
  })
  if (!once) return
  let retry = await rebuild(env)
  if (retry.build) {
    await rows.write([{
      entity: { eid: retry.build },
      built: { commit },
    }]).catch((why) => caught(why, { request: `note ${event.request}` }))
  }
}

let reportBuild = async (env: Env, rows: Rows, event: Broke) => {
  let b = await diagnosed(env, await asked(rows, event))
  await deliverDefect(b.error, {
    request: b.request,
    ...b.tags,
    build_log: buildUrl(env, b),
  }, {
    eid: b.uuid ? derivedEid(`failed-build|${b.uuid}`) : undefined,
    fault: `build failed:${b.tags.worker}:${b.cause}`,
    commit: b.commit ?? b.build,
  })
}

/** Whether this production build uploaded the Worker handling its event. One
 * that failed after the upload (at staging, or on one container's image) did. */
export let uploaded = (
  build: Built,
  worker: string,
  timestamp?: string,
): boolean => {
  let payload = build.payload
  let branch = payload?.buildTriggerMetadata?.branch
  if (
    !/\.build\.(succeeded|failed)$/.test(build.type ?? '') ||
    build.source?.workerName != worker || branch && branch != PRODUCTION
  ) return false
  let version = Date.parse(timestamp ?? '')
  return Date.parse(payload?.runningAt ?? '') <= version &&
    version <= Date.parse(payload?.stoppedAt ?? '')
}

/** Report a build's failure, or start its new Worker (`started`), before
 * acknowledging the event. */
export let builds = async (
  batch: Batch,
  env: Env,
  { rows, started }: Host,
): Promise<void> => {
  for (let m of batch.messages) {
    let event = broke(m.body)
    if (event) {
      // The deploy hook builds this Worker, whichever Worker's build failed.
      let own = event.tags.worker == (env.WORKER_NAME ?? 'yak')
      let recovery = own && event.commit
        ? retryPush(env, rows, event, event.commit)
        : undefined
      try {
        await reportBuild(env, rows, event)
      } finally {
        await recovery
      }
    }
    if (
      uploaded(
        m.body,
        env.WORKER_NAME ?? 'yak',
        env.CF_VERSION_METADATA?.timestamp,
      )
    ) await started()
    m.ack()
  }
}
