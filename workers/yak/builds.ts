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
import { accountUrl, resent } from '@yaks/cloudflare/api'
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

type Logs = {
  success?: boolean
  result?: {
    lines?: (string | number)[][]
    cursor?: string
    truncated?: boolean
  }
}

// Build output can print credentials, so no line leaves here as printed. The
// failing step is a fixed label. The error is the one statement that names it
// (a compiler's, the runtime's or wrangler's) with its place in the repo and
// its code, everything shaped like a credential replaced, and the whole
// capped. A failure that prints no statement keeps a fixed label for what it
// looks like: a timeout, a full disk.

/** Replace what could be a credential in one printed line. */
export let scrub = (line: string) =>
  line
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 [redacted]')
    .replace(/:\/\/[^\s/@]+@/g, '://[redacted]@')
    .replace(/(https?:\/\/[^\s?#)"']+)[?#][^\s)"']*/g, '$1')
    .replace(
      /\b(\w*(?:token|secret|password|passwd|credential|api_?key)\w*)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
      '$1$2[redacted]',
    )
    .replace(
      /\b(?:(?:sk|pk|rk)[-_][\w-]{6,}|(?:ghp|gho|ghs|whsec)_\w{6,}|xox[abp]-[\w-]+|AKIA[A-Z0-9]{12,}|eyJ[\w-]{10,}(?:\.[\w-]+)*)/g,
      '[redacted]',
    )
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}/g, '[redacted]')

/// scrub('https://u:p@h.test/x?k=1') -> 'https://[redacted]@h.test/x'
/// scrub('error: TS2322 at sk-proj-private-value') -> 'error: TS2322 at [redacted]'
/// scrub('API_TOKEN=abc123 Bearer xyz') -> 'API_TOKEN=[redacted] Bearer [redacted]'

let STEPS: [RegExp, string][] = [
  [/Executing user build command/, 'build command'],
  [/--- installing deno/, 'install Deno'],
  [/--- deno task check/, 'deno task check'],
  [/--- deno task test/, 'deno task test'],
  [/Executing user deploy command/, 'deploy command'],
  [/Task deploy:yak-staging\b|^--- deploy staging$/, 'deploy staging'],
  [/Task deploy:yak\b|^--- deploy yak$/, 'deploy yak'],
]

let stepOf = (line: string) => STEPS.find(([p]) => p.test(line))?.[1]
let order = (step: string) => STEPS.findIndex(([, s]) => s == step)

// Builds' closing line names the command that failed. Its log can lose the
// lines that opened that command, so a step before it yields to it.
let FAILED = /^Failed: error occurred while running (build|deploy) command/
let ranOf = (line: string) => line.match(FAILED)?.[1]

let labelOf = (line: string) => {
  let type = line.match(/\bTS\d{4}\b/)?.[0]
  let http = line.match(
    /\b(?:HTTP|status|returned(?: error:)?|response)\s*(4\d\d|5\d\d)\b/i,
  )?.[1]
  return type
    ? `TypeScript ${type}`
    : http
    ? `HTTP ${http}`
    : /\binternal server error\b/i.test(line)
    ? 'Cloudflare internal error'
    : /\bcould not resolve file type\b/i.test(line)
    ? 'file type could not be resolved'
    : /\b(?:timed? out|timeout|ETIMEDOUT)\b/i.test(line)
    ? 'timeout'
    : /\b(?:ENOTFOUND|could not resolve host|DNS lookup failed)\b/i.test(line)
    ? 'DNS failure'
    : /\b(?:ECONNRESET|connection reset)\b/i.test(line)
    ? 'connection reset'
    : /\b(?:ENOSPC|no space left on device)\b/i.test(line)
    ? 'disk full'
    : /\b(?:out of memory|OOM)\b/i.test(line)
    ? 'out of memory'
    : /\b(?:test failed|failed test|FAILURES)\b/i.test(line)
    ? 'test failure'
    : /\bwhile fetching repository\b/i.test(line)
    ? 'repository fetch failed'
    : /\bwhile installing tools\b/i.test(line)
    ? 'tool install failed'
    : /\bSegmentation fault\b/.test(line)
    ? 'segmentation fault'
    : /\bbuild token\b.*\bno longer valid\b/i.test(line)
    ? 'build token invalid'
    : undefined
}

// A compiler diagnostic says more than the error that wraps it, and a named
// exception says more than a marker that only announces a failed request.
// The deploy door's own wrappers (wrangler.ts: a host's "deploy failed with
// code", a bundle's "generation failed") only say that a step it ran failed:
// the step's own line above them, such as Wrangler's `✘ [ERROR]`, says why.
let WRAPPER = /\b\w+ deploy failed with code \d+|\bmodules generation failed\b/
let NAMED = /\b\w*(?:Error|Exception):\s+\S|\bTS\d{4}\b/
let MARKER = /^(?:✘\s*\[ERROR\]|error(?:\[[^\]]*\])?:)\s*/i
let PLUGIN = /\s\[plugin [^\]]+\]\s*$/
let LOCATED_PLUGIN = /^\s*[^\s].*?:\d+:\d+:\s+ERROR:\s+\[plugin:[^\]]+\]/
let rank = (line: string) =>
  /Could not resolve ["']/.test(line) ||
    MARKER.test(line.trimStart()) && PLUGIN.test(line) ||
    LOCATED_PLUGIN.test(line)
    ? 3
    : /\bBuild failed with \d+ errors?:/.test(line)
    ? 0
    : WRAPPER.test(line)
    ? 0.5
    : NAMED.test(line)
    ? 2
    : MARKER.test(line.trim())
    ? 1
    : 0

let REPO = /(?:file:\/\/)?\/opt\/buildhome\/repo\//g

/** The statement at `i`, with the repo place and code printed under it. */
let statement = (lines: string[], i: number) => {
  let following = lines.slice(i + 1, i + 16)
  let next = following.findIndex((line) =>
    rank(line) > 0 || MARKER.test(line.trimStart()) || stepOf(line)
  )
  let near = (next < 0 ? following : following.slice(0, next)).join('\n')
  let place = near.match(/\/repo\/([^\s:)'"]+):(\d+)/)
  let code = near.match(/\[code:\s*(\d+)\]/)?.[1]
  let text = lines[i].trim().replace(MARKER, '').replace(REPO, '')
    .replace(/\.$/, '')
  let said = scrub(
    [text, place && `at ${place[1]}:${place[2]}`, code && `[code ${code}]`]
      .filter(Boolean).join(' '),
  )
  return said.length > 300 ? said.slice(0, 299) + '…' : said
}

/** The failing step and its error, from a build's whole log. The step is the
 * last one the log entered, or the failed command when its opening was lost;
 * the error is its first compiler diagnostic, named error or marked line,
 * in that order, else a label for what the step's lines look like. */
export let failure = (lines: string[]) => {
  let step = 'Workers Builds setup'
  let label = 'see build log'
  let at = -1
  let best = 0
  lines.forEach((line, i) => {
    let s = stepOf(line)
    if (s) [step, at, best] = [s, -1, 0]
    let ran = ranOf(line)
    if (ran && order(step) < order(`${ran} command`)) step = `${ran} command`
    label = labelOf(line) ?? label
    let r = rank(line)
    if (r > best) [at, best] = [i, r]
  })
  return { step, reason: at < 0 ? label : statement(lines, at) }
}

/** What a failing step left deployed: staging deploys after production, so
 * only its own failure leaves production's deploy standing. */
export let deployed = (step: string) =>
  step == 'deploy staging'
    ? 'production deployed; staging did not'
    : 'production did not deploy'

/// deployed('deploy staging') -> 'production deployed; staging did not'
/// deployed('deno task check') -> 'production did not deploy'

/** Read every log page so the failing step at the end is visible. A broken
 * logs API leaves the build report intact and says why details are absent.
 * Only `BUILD_LOG_TOKEN` is sent: the Builds API takes a user-owned token and
 * refuses the Worker's account-owned ones with a 401 that would hide that the
 * secret is missing. */
export let logsOf = async (env: Env, uuid?: string) => {
  if (!uuid || !env.CF_ACCOUNT) return 'build UUID or account unavailable'
  if (!env.BUILD_LOG_TOKEN) return 'BUILD_LOG_TOKEN unavailable'
  let lines: string[] = []
  let seen = new Set<string>()
  let cursor: string | undefined
  let signal = AbortSignal.timeout(20_000)
  try {
    do {
      let url = accountUrl(
        env,
        `/builds/builds/${encodeURIComponent(uuid)}/logs`,
      )
      let at = new URL(url)
      if (cursor) at.searchParams.set('cursor', cursor)
      let res = await resent(at.href, {
        headers: { authorization: `Bearer ${env.BUILD_LOG_TOKEN}` },
        signal,
      })
      if (!res.ok) return `build logs returned HTTP ${res.status}`
      let page = await res.json() as Logs
      if (!page.success || !page.result) return 'build logs response failed'
      for (let row of page.result.lines ?? []) {
        let line = row.at(-1)
        if (typeof line == 'string') lines.push(line)
      }
      cursor = page.result.truncated ? page.result.cursor : undefined
      if (page.result.truncated && !cursor) {
        return 'build logs pagination failed'
      }
      if (cursor && seen.has(cursor)) return 'build logs repeated a page'
      if (cursor) seen.add(cursor)
    } while (cursor)
    let commit = lines.map((line) =>
      line.match(/^Build commit: ([a-f0-9]{40})$/)?.[1]
    )
      .find(Boolean)
    return { ...failure(lines), commit }
  } catch (error) {
    caught(error, { request: 'read build logs', build: uuid })
    return signal.aborted ? 'build logs timed out' : 'build logs request failed'
  }
}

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
