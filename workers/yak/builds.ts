// What Workers Builds says happened to a build of this Worker. Its event
// subscription writes to the `yak-builds` queue (wrangler.toml
// `[[queues.consumers]]`). bin/build-yak deploys production and then staging,
// so a build says what it deployed only through the step its log shows
// failing: one that fails before production deploys leaves the live version
// serving and the fix in it never arrives, while one that fails at staging
// has already deployed production. An unreadable log claims neither.
//
// The subscription reports failures, and when the build uploaded the serving
// kernel, warms recently used app Stores, compiles the toolkit packages its
// catalog names that nobody has compiled yet (esbuild.ts `toolkitCompiled`),
// and takes the apex's pages the old kernel drew out of Site's cache, which
// keeps them a day (@yaks/platform/kept `APEX`). Reading the directory's current rows works
// while its object is still serving the previous code.
//
// Every failed build goes to the tracker before the event is acknowledged.
// Its UUID identifies the occurrence on redelivery. The failing step and
// diagnostic group builds by cause, or the report says why the log is unread.
//
// A push's first failure also starts a rebuild of main. The directory receipt
// gives each commit one rebuild. Deploy hook events omit the commit, so they
// only report their failure. The log's checkout or the directory's retry note
// names their commit when available. The box's deploy catch-up covers builds
// that never announce a failure and leave main behind.

import { line } from '@yaks/query'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import type { Env } from './env.ts'
import { caught, deliverDefect } from '@yaks/workerd/defects'
import { wakeRecentStores } from '@yaks/platform/store-wake'
import { type Hooked, hooked } from '@yaks/cloudflare/hook'
import { meta } from './speaks.ts'
import { type Breaks, metaBreaks } from './unseen.ts'
import { deployed, logsOf as read } from '@yaks/cloudflare/builds'
import { purge } from '@yaks/workerd/purge'
import { SITE_TAG } from '@yaks/platform/kept'
import { toolkitCompiled } from './esbuild.ts'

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

/** The branch whose builds deploy. */
export let PRODUCTION = 'main'

/** What a failed build of {@link PRODUCTION} is filed as, and nothing for any
 * other event. */
export let broke = (b: Built) => {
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

type Broke = NonNullable<ReturnType<typeof broke>>

/** The dashboard's build details page; its last segment is the build UUID. */
export let buildUrl = (env: Env, b: Broke) =>
  env.CF_ACCOUNT && b.uuid
    ? `https://dash.cloudflare.com/${encodeURIComponent(env.CF_ACCOUNT)}` +
      `/workers/services/view/${encodeURIComponent(b.tags.worker)}` +
      `/production/builds/${encodeURIComponent(b.uuid)}`
    : undefined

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

/** The failure as the build of the commit the kernel asked the deploy hook to
 * build, when it names none and the kernel started it. */
export let asked = async (env: Env, b: Broke): Promise<Broke> => {
  if (b.commit || !b.uuid) return b
  let [row] = await meta(env).query(line`.entity.eid=${b.uuid}&.built`)
    .catch((error) => {
      caught(error, { request: 'read built', build: b.uuid })
      return []
    })
  let commit = (row?.built as { commit?: string } | undefined)?.commit
  return commit ? named(b, commit) : b
}

/** Read the build's log with `BUILD_LOG_TOKEN` alone: the Builds API takes a
 * user-owned token and refuses the Worker's account-owned ones with a 401
 * that would hide that the secret is missing. A broken logs API leaves the
 * build report intact and says why details are absent. */
let logsOf = (env: Env, uuid?: string) =>
  !uuid || !env.CF_ACCOUNT
    ? Promise.resolve('build UUID or account unavailable')
    : !env.BUILD_LOG_TOKEN
    ? Promise.resolve('BUILD_LOG_TOKEN unavailable')
    : read(
      {
        CF_ACCOUNT: env.CF_ACCOUNT,
        WORKERS_API: env.WORKERS_API,
        token: env.BUILD_LOG_TOKEN,
      },
      uuid,
      {
        caught: (error) =>
          caught(error, { request: 'read build logs', build: uuid }),
      },
    )

/** Enrich one failure at the reporting boundary, leaving raw logs behind.
 * It names the commit it built, from its event, the kernel's note or its log.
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
    : `Step: ${detail.step}; error: ${detail.reason}; ${deployed(detail.step)}`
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

/** Note a failed build in the meta store as `eid`'s receipt, and say whether
 * it is the first: a later note finds the receipt and lands nothing. */
export let first = async (
  breaks: Breaks,
  eid: string,
  b: Broke,
): Promise<boolean> => {
  let failed = { at: new Date().toISOString(), reason: b.error.message }
  try {
    await breaks([{ entity: { eid }, $was: { failed: { at: null } }, failed }])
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
    let r = await fetch(env.BUILD_HOOK, { method: 'POST' })
    return hooked(r.status, await r.json().catch(() => null))
  } catch {
    // Transport errors can include the deploy hook's credential-bearing URL.
    caught(new Error('failed to reach deploy hook'), {
      request: 'rebuild deploy hook',
    })
    return { started: false, said: 'failed to reach deploy hook' }
  }
}

type Batch = { messages: readonly { body: Built; ack(): void }[] }

let retryPush = async (env: Env, event: Broke, commit: string) => {
  let breaks = metaBreaks(env)
  let once = await first(breaks, commit, event).catch((why) => {
    caught(why, { request: `record the first failure of ${event.request}` })
    return false
  })
  if (!once) return
  let retry = await rebuild(env)
  if (retry.build) {
    await breaks([{
      entity: { eid: retry.build },
      built: { commit },
    }]).catch((why) => caught(why, { request: `note ${event.request}` }))
  }
}

let reportBuild = async (env: Env, event: Broke) => {
  let b = await diagnosed(env, await asked(env, event))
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

/** Whether this production build uploaded the kernel handling its event. */
export let uploaded = (build: Built, worker: string, timestamp?: string) => {
  let payload = build.payload
  let branch = payload?.buildTriggerMetadata?.branch
  if (
    build.type != 'cf.workersBuilds.worker.build.succeeded' ||
    build.source?.workerName != worker || branch && branch != PRODUCTION
  ) return false
  let version = Date.parse(timestamp ?? '')
  return Date.parse(payload?.runningAt ?? '') <= version &&
    version <= Date.parse(payload?.stoppedAt ?? '')
}

// What a new kernel starts with: recently used Stores awake, its toolkit
// compiled before a release names it, and the apex's pages it draws in place
// of the old kernel's. A purge that fails leaves the event unacknowledged, to
// be tried again; a package that fails to compile is reported, and the first
// release that names it compiles it.
let started = (env: Env) => {
  let dir = meta(env)
  return Promise.all([
    env.STORE && wakeRecentStores(
      env.STORE,
      (q) => dir.query(q),
      (error, store) => caught(error, { request: 'deploy store wake', store }),
      env.CLOCK?.now(),
      env.CLOCK,
    ),
    toolkitCompiled(env).catch((error) =>
      caught(error, { request: 'deploy toolkit compile' })
    ),
    purge(env.PURGER, [SITE_TAG]),
  ])
}

/** Report a build's failure, or start its new kernel (`started`), before
 * acknowledging the event. */
export let builds = async (batch: Batch, env: Env) => {
  for (let m of batch.messages) {
    let event = broke(m.body)
    if (event) {
      let recovery = event.commit
        ? retryPush(env, event, event.commit)
        : undefined
      try {
        await reportBuild(env, event)
      } finally {
        await recovery
      }
    } else if (
      uploaded(
        m.body,
        env.WORKER_NAME ?? 'yak',
        env.CF_VERSION_METADATA?.timestamp,
      )
    ) await started(env)
    m.ack()
  }
}
