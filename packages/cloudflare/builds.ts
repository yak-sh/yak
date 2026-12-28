// What a Workers Build printed, read from the Builds API by its UUID, and
// what its log says failed: the step, the error that names it with every
// credential-shaped part replaced, and the commit it checked out. yaks.app's
// failed-build consumer (./build-events.ts) and the box's `yak admin
// builds` (@yaks/admin) read it the same way, each with its own token. The
// Builds API takes a user-owned token (Workers CI read) and refuses every
// account-owned one.

import { type Account, accountUrl, resent } from './api.ts'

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

/** The step a build's log shows failing, and the error that names why. */
export type Failure = { step: string; reason: string; live?: string[] }

/** Replace what could be a credential in one printed line. */
export let scrub = (line: string): string =>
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
// The deploy door's own wrappers (./deploy: a host's "deploy failed with
// code", a bundle's "generation failed") only say that a step it ran failed:
// the step's own line above them, such as Wrangler's `✘ [ERROR]`, says why.
let WRAPPER = /\b\w+ deploy failed with code \d+|\bmodules generation failed\b/
let NAMED = /\b\w*(?:Error|Exception):\s+\S|\bTS\d{4}\b/
let MARKER = /^(?:✘\s*\[ERROR\]|error(?:\[[^\]]*\])?:)\s*/i
let PLUGIN = /\s\[plugin [^\]]+\]\s*$/
let LOCATED_PLUGIN = /^\s*[^\s].*?:\d+:\d+:\s+ERROR:\s+\[plugin:[^\]]+\]/
let rank = (line: string) =>
  line.includes(DOWN) ? 4 : /Could not resolve ["']/.test(line) ||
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

// Wrangler names the request Cloudflare refused, and prints Cloudflare's own
// reason on the lines under it. The code alone often says nothing.
let REFUSED = /^A request to the Cloudflare API\b.* failed$/

// Wrangler puts a version live before its triggers (crons, queue consumers,
// workflows), and lists the triggers that failed under this line.
let PARTIAL = /^Trigger configuration for "([^"]*)" was only partially updated/

/** The first trigger Wrangler lists as failed, with Cloudflare's reason. */
let trigger = (lines: string[]) => {
  let said = lines.map((line) => line.trim()).filter(Boolean)
  let end = said.findIndex((line) =>
    /\[code:/.test(line) || /^Successful trigger changes/.test(line)
  )
  if (end >= 0 && /\[code:/.test(said[end])) end++
  return said.slice(0, end < 0 ? 3 : end)
    .map((line) =>
      line.replace(/^- /, '').replace(/\s*\[code:.*/, '').replace(/[.:]$/, '')
    )
    .filter(Boolean).join(': ')
}

/** The statement at `i`, with the reason Cloudflare gave, the repo place and
 * the code printed under it. */
let statement = (lines: string[], i: number) => {
  let following = lines.slice(i + 1, i + 16)
  let next = following.findIndex((line) =>
    rank(line) > 0 || MARKER.test(line.trimStart()) || stepOf(line)
  )
  let near = (next < 0 ? following : following.slice(0, next)).join('\n')
  let place = near.match(/\/repo\/([^\s:)'"]+):(\d+)/)
  let code = near.match(/\[code:\s*(\d+)\]/)?.[1]
  let text = lines[i].trim().replace(MARKER, '').replace(REPO, '')
    .replace(/[.:]$/, '')
  let under = following.slice(0, next < 0 ? undefined : next)
  let why = PARTIAL.test(text) ? trigger(under) : REFUSED.test(text) &&
    under
      .map((line) => line.replace(/\[code:.*/, '').trim().replace(/\.$/, ''))
      .find(Boolean)
  if (why) text += `: ${why}`
  let said = scrub(
    [text, place && `at ${place[1]}:${place[2]}`, code && `[code ${code}]`]
      .filter(Boolean).join(' '),
  )
  return said.length > 300 ? said.slice(0, 299) + '…' : said
}

// Wrangler names each Worker it puts live: `versions deploy` on its success
// line, `deploy` and `triggers deploy` on the line about its triggers.
let LIVE =
  /SUCCESS\s+Deployed (\S+) version|^\s*Deployed (\S+) triggers|^\s*No targets deployed for (\S+)/
let liveIn = (line: string) => line.match(LIVE)?.slice(1).find(Boolean)

/** The failing step and its error, from a build's whole log. The step is the
 * last one the log entered, or the failed command when its opening was lost;
 * the error is its first compiler diagnostic, named error or marked line,
 * in that order, else a label for what the step's lines look like. `live`
 * names the Workers that step had put live by then, if any. */
export let failure = (lines: string[]): Failure => {
  let step = 'Workers Builds setup'
  let label = 'see build log'
  let at = -1
  let best = 0
  let live = new Set<string>()
  lines.forEach((line, i) => {
    let s = stepOf(line)
    if (s) [step, at, best] = [s, -1, 0], live.clear()
    let went = liveIn(line)
    if (went) live.add(went)
    let ran = ranOf(line)
    if (ran && order(step) < order(`${ran} command`)) step = `${ran} command`
    label = labelOf(line) ?? label
    let r = rank(line)
    if (r > best) [at, best] = [i, r]
  })
  return {
    step,
    reason: at < 0 ? label : statement(lines, at),
    ...live.size ? { live: [...live] } : {},
  }
}

/** What a deploy says of a Worker whose new image could not be made, once
 * everything else is live. */
export let KEPT = 'keeps serving its last version'

/** What a deploy says when its environment fails on the version it put live. It
 * outranks any other error in the log. */
export let DOWN = 'is failing on the version just put live'

/** What a failure left deployed: staging deploys after production, so its
 * failure leaves production's deploy standing, and the kernel's triggers are
 * applied after its version went live. */
export let deployed = ({ step, reason, live }: Failure): string =>
  reason.includes(DOWN)
    ? 'the new version serves and fails: roll back or fix forward'
    : step == 'deploy staging'
    ? 'production deployed; staging did not'
    : PARTIAL.exec(reason)?.[1] == 'yak'
    ? 'the kernel went live without all its triggers; nothing after it deployed'
    : reason.includes(KEPT)
    ? 'production deployed all but that; staging did not'
    : live?.length
    ? `${live.join(', ')} went live before the failure and still ${
      live.length > 1 ? 'serve' : 'serves'
    }; the rest of production did not deploy`
    : 'production did not deploy'

/// deployed({ step: 'deploy staging', reason: '' }) -> 'production deployed; staging did not'
/// deployed({ step: 'deno task check', reason: '' }) -> 'production did not deploy'

/** The account and the user-owned token a build's log is read with. */
export type Reader = Account & { token: string }

/** How a log is read: the fetch it is sent through, and where a request
 * that threw is reported before its reason is answered. */
export type Reading = {
  fetch?: typeof fetch
  caught?: (error: unknown) => void
  timeout?: number
}

/** Every line a build printed, page by page, or why it could not be read. */
export let buildLog = async (
  account: Reader,
  uuid: string,
  { fetch: go = fetch, caught, timeout = 20_000 }: Reading = {},
): Promise<string[] | string> => {
  let lines: string[] = []
  let seen = new Set<string>()
  let cursor: string | undefined
  let signal = AbortSignal.timeout(timeout)
  try {
    do {
      let at = new URL(
        accountUrl(account, `/builds/builds/${encodeURIComponent(uuid)}/logs`),
      )
      if (cursor) at.searchParams.set('cursor', cursor)
      let res = await resent(at.href, {
        headers: { authorization: `Bearer ${account.token}` },
        signal,
      }, { fetch: go })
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
    return lines
  } catch (error) {
    caught?.(error)
    return signal.aborted ? 'build logs timed out' : 'build logs request failed'
  }
}

/** The commit a build checked out, as its log names it. */
export let commitOf = (lines: string[]): string | undefined =>
  lines.map((line) => line.match(/^Build commit: ([a-f0-9]{40})$/)?.[1])
    .find(Boolean)

/** Read every log page so the failing step at the end is visible, and answer
 * the step, its error and the commit, or why the log is unread. */
export let logsOf = async (
  account: Reader,
  uuid: string,
  reading?: Reading,
): Promise<string | Failure & { commit?: string }> => {
  let lines = await buildLog(account, uuid, reading)
  return typeof lines == 'string'
    ? lines
    : { ...failure(lines), commit: commitOf(lines) }
}

/** The dashboard's build details page. */
export let buildUrl = (
  env: Account,
  worker: string,
  uuid?: string,
): string | undefined =>
  env.CF_ACCOUNT && uuid
    ? `https://dash.cloudflare.com/${encodeURIComponent(env.CF_ACCOUNT)}` +
      `/workers/services/view/${encodeURIComponent(worker)}` +
      `/production/builds/${encodeURIComponent(uuid)}`
    : undefined

/** Read logs with the user-owned token, never the account-owned Worker token. */
export let workerBuildLogs = (
  env: Account & { BUILD_LOG_TOKEN?: string },
  uuid?: string,
  reading?: Reading,
): Promise<string | Failure & { commit?: string }> =>
  !uuid || !env.CF_ACCOUNT
    ? Promise.resolve('build UUID or account unavailable')
    : !env.BUILD_LOG_TOKEN
    ? Promise.resolve('BUILD_LOG_TOKEN unavailable')
    : logsOf(
      {
        CF_ACCOUNT: env.CF_ACCOUNT,
        WORKERS_API: env.WORKERS_API,
        token: env.BUILD_LOG_TOKEN,
      },
      uuid,
      reading,
    )
