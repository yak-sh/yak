// Cloudflare's wrangler, as every door that runs it needs it: the pinned
// version and where it is installed, the subcommand an argument list names,
// what a failed run throws, and the retry that rides out a passing outage of
// Cloudflare's API. Each Worker keeps its own door, its own wrangler.toml and
// its own steps; this package owns only what they share.
//
// The pin is this package's `wrangler` dependency, and every caller runs that
// installed package. It has a floor, not just a version: `send_email` is Email
// Sending's binding now, whose `send()` takes `{from, to, subject, text,
// html}` and answers `{messageId}`, and miniflare only grew that shape late —
// 4.42.2's stand-in knew the old Email Routing binding alone and bounced every
// letter with `could not parse email` (T-34179). Never pin below a wrangler
// whose miniflare simulates the builder; yaks.app's mail_test.ts holds it.
//
// Measure yaks.app's kernel probes before moving it: 4.128.0 booted them three
// times slower and dropped kernels under parallel load (`Network connection
// lost`); 4.158.0 runs them at 4.111.0's pace.
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import pinned from 'wrangler/package.json' with { type: 'json' }
import * as io from '@yaks/file/io'
import { command as program } from '@yaks/process/command'
import { backoff, sleep, system } from '@yaks/fp'
import { AttemptFailure, call, CallFailed, type Observe } from '@yaks/outside'

export let WRANGLER_VERSION = pinned.version
export let WRANGLER: string[] = [
  'node',
  fileURLToPath(
    new URL(pinned.bin.wrangler, import.meta.resolve('wrangler/package.json')),
  ),
]

/** What Workers Builds pins to the Worker it builds. Inherited by another
 * Worker's wrangler, a deploy goes up under the built Worker's name and a
 * check of its tag fails, so every other Worker's wrangler runs without them
 * ({@link withoutPins}; bin/build-yak drops them for staging the same way). */
export let PINNED = ['WRANGLER_CI_OVERRIDE_NAME', 'WRANGLER_CI_MATCH_TAG']

/// withoutPins(['wrangler']) -> ['env', '-u', 'WRANGLER_CI_OVERRIDE_NAME', '-u', 'WRANGLER_CI_MATCH_TAG', 'wrangler']
/** `wrangler` run without {@link PINNED}: for any Worker but the one a
 * Workers Builds build is of. */
export let withoutPins = (wrangler: string[] = WRANGLER): string[] => [
  'env',
  ...PINNED.flatMap((v) => ['-u', v]),
  ...wrangler,
]

/** Runs `wrangler` in a Worker's directory, its output shown, or `piped` to be
 * read. */
export let wrangling = (root: string, wrangler: string[] = WRANGLER) =>
(
  args: string[],
  piped = false,
): ReturnType<typeof program> => {
  let [cmd, ...before] = wrangler
  return program(cmd, {
    args: [...before, ...args],
    cwd: root,
    stdin: piped ? 'null' : 'inherit',
    stdout: piped ? 'piped' : 'inherit',
    stderr: piped ? 'piped' : 'inherit',
  })
}

export let command = (args: string[]): string | undefined => {
  for (let i = 0; i < args.length; i++) {
    if (args[i] == '--env' || args[i] == '-e') i++
    else if (!args[i].startsWith('--env=')) return args[i]
  }
}

// The commands a new process may run again after one failed on the way: a read
// changes nothing, and each of the others leaves the account the same however
// often it is run (an upload that serves nothing, a named version put live, a
// Worker's whole set of triggers, a credential that expires).
let REPLAYABLE = [
  ...['deploy', 'versions upload', 'versions deploy', 'triggers deploy'],
  ...['rollback', 'containers registries credentials'],
  ...['deployments list', 'deployments status'],
  ...['versions list', 'versions view'],
]

/// replayable(['--env', 's', 'versions', 'upload', '-c', 'b.toml']) -> true
/// replayable(['deploy', '--message', 'm']) -> true
/// replayable(['secret', 'put', 'deploy']) -> false
/** Whether an argument list names a command {@link retried} may run again. */
export let replayable = (args: string[]): boolean => {
  let said = args.slice(args.indexOf(command(args) ?? '')).join(' ')
  return REPLAYABLE.some((c) => said == c || said.startsWith(`${c} `))
}

export type StepResult = { code: number; output: string; log?: string }

// The containers API's client words every HTTP 500 it gets this way, and
// prints no request or status beside it.
let INTERNAL = /^\s*There has been an internal error\b/

// A request that never got an answer: Wrangler warns "A fetch request failed,
// likely due to a connectivity issue" and its error is undici's bare `fetch
// failed`. Nothing was refused, so a new process asks again.
let UNREACHED = /^\s*fetch failed\b/

// Final API errors a new Wrangler process gets past. Asset completion tokens
// are single-use (100312): a new process starts a fresh upload session rather
// than resubmitting the consumed token. A version just uploaded can stay
// unreadable past Wrangler's own two seconds of asking (100146): a new process
// uploads it again. In its incidents Cloudflare answers 404 "This Worker does
// not exist on your account" (10007) for a Worker it served a second before
// and after, between 200s for the same read; asking again gets past it, and a
// Worker that is in fact gone costs only the retries. It can misread the
// account's plan the same way: on 2026-12-22 it refused one Worker's Worker
// Loader binding with "In order to use Dynamic Workers, you must switch to a
// paid plan" (10195) while the same build uploaded four others with one.
let RACED = /\[code: (?:10007|10195|100146|100312)\]/

// Cloudflare saying in its own words that the failure is its own and passing:
// on 2026-12-16 a staging Store version upload answered "binding VAULT of type
// d1 failed to generate. Please try again later or contact support. [code:
// 10021]". Its code alone says nothing: 10021 is also a script that fails
// validation, which no retry gets past. On 2026-12-23 a Workflow trigger
// answered "workflows.api.error.internal_server [code: 10001]".
let TRY_AGAIN = /\bPlease try again later\b|\.internal_server\b/i

// Cloudflare asking for a slower pace: HTTP 429, whose JSON error is 971
// ("Please wait and consider throttling your request speed"). Deploys landing
// minutes apart share the account API's rate limit, and a deploy's reads (its
// queues, its versions) spend from it like any other call, so a later process
// gets past it after the backoff's wait, as @yaks/cloudflare/api `passing`
// sends a 429 again.
let THROTTLED = /\[code: 971\]/

// Asset uploads are authorized by the upload session's own JWT, not the
// deploy's token: their 401 refuses the session, and a new process opens
// another.
let SESSION = /\/workers\/assets\/upload\b/

// JSON API errors hide their HTTP status on the console. Wrangler's sanitized
// debug file records it even at normal verbosity. Use the last response before
// the final API error, never an earlier request that Wrangler recovered from.
let REQUEST =
  /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/\S+) -> (\d{3})\b[^\n]*/
let RESPONSE = /-- START CF API RESPONSE:[^\n]*\b(\d{3})\s*$/gm
let statuses = (log: string) => [...log.matchAll(RESPONSE)].map((m) => m[1])
let passing = (status: string) => status.startsWith('5') || status == '429'

// Wrangler sends a Worker's triggers side by side and lists the ones that
// failed under one error, each with Cloudflare's reasons indented below it.
// The log's last response can then be a trigger that succeeded, so each listed
// failure is judged: by its own words, or by the log's last responses that
// were errors, as many as Wrangler lists. One that asking again can't get past
// makes the whole step permanent.
let PARTIAL = /Trigger configuration for "[^"\n]*" was only partially updated/
let API_FAILED = /A request to the Cloudflare API(?: \([^\n]+\))? failed\./
let listed = (output: string) => {
  let bullets = [...output.matchAll(/^([ \t]*)- .*$/gm)]
  let depth = Math.min(...bullets.map((b) => b[1].length))
  let tops = bullets.filter((b) => b[1].length == depth)
  return tops.map((b, i) => output.slice(b.index, tops[i + 1]?.index))
}
let partial = (heading: string, output: string, log: string) => {
  let unworded = listed(output).filter((item) =>
    !/^\s*- fetch failed\b/.test(item) &&
    !(API_FAILED.test(item) &&
      (RACED.test(item) || THROTTLED.test(item) || TRY_AGAIN.test(item)))
  )
  if (!unworded.length) return listed(output).length > 0
  if (!unworded.every((item) => API_FAILED.test(item))) return false
  let at = log.lastIndexOf(heading)
  let failed = statuses(at < 0 ? log : log.slice(0, at))
    .filter((status) => Number(status) >= 400)
    .slice(-listed(output).filter((item) => API_FAILED.test(item)).length)
  return failed.length > 0 && failed.every(passing)
}

let transient = ({ output, log = '' }: StepResult) => {
  output = stripVTControlCharacters(output).split('[ERROR]').at(-1)!
  let heading = PARTIAL.exec(output)?.[0]
  if (heading) return partial(heading, output, log)
  if (INTERNAL.test(output) || UNREACHED.test(output)) return true
  let malformed = output.includes('Received a malformed response from the API')
  let failed = API_FAILED.exec(output)
  if (!malformed && !failed) return false
  if (
    failed &&
    (RACED.test(output) || THROTTLED.test(output) || TRY_AGAIN.test(output))
  ) return true
  let request = REQUEST.exec(output)
  if (request?.[2] == '401' && SESSION.test(request[1])) return true
  let status = request?.[2]
  if (!status) {
    let at = log.lastIndexOf(
      failed?.[0] ?? 'Received a malformed response from the API',
    )
    let before = at < 0 ? log : log.slice(0, at)
    status = statuses(before).at(-1)
  }
  return status
    ? passing(status) || (malformed && Number(status) < 400)
    : malformed
}

/** Run Wrangler with its sanitized debug log written to a file of its own,
 * and answer that log's last 64 KiB as the result's `log`. Wrangler prints a
 * JSON API error's code but not its HTTP status, which only that log holds:
 * without it `failure` and `retried` cannot tell a 500 behind Cloudflare's
 * 10013 from a refusal. Every run whose failure is reported or retried goes
 * through here. */
export let logged = async <T extends StepResult>(
  run: (env: Record<string, string>) => Promise<T>,
): Promise<T> => {
  let path = await io.makeTempFile({ prefix: 'wrangler-', suffix: '.log' })
  try {
    let result = await run({
      WRANGLER_LOG_PATH: path,
      WRANGLER_WRITE_LOGS: 'true',
      WRANGLER_LOG_SANITIZE: 'true',
    })
    return { ...result, log: io.tailTextSync(path, 65536)?.text ?? '' }
  } finally {
    await io.remove(path, { force: true })
  }
}

/** What a failed Wrangler run throws. Cloudflare's API failing is one
 * fault, whichever endpoint and caller met it, so one outage files one bug.
 * `counted` says an observer was told of each failed run, so the error is not
 * reported on top of them. */
export let failure = (
  args: string[],
  result: StepResult,
  counted = false,
): Error => {
  let output = stripVTControlCharacters(result.output)
  if (!transient(result)) {
    return new Error(
      `wrangler ${command(args)} exited ${result.code}: ${output}`,
    )
  }
  let request = REQUEST.exec(output)?.[0]
  return Object.assign(
    new Error(`Cloudflare's API failed${request ? `: ${request}` : ''}`),
    { fault: 'cloudflare api failed', ...counted ? { counted } : {} },
  )
}

/** How many times a deploy runs Wrangler through a Cloudflare API outage.
 * The waits between them double from 1 s and add up to 8.5 minutes, and a
 * failing upload takes about 35 s more each, so a deploy outlasts an outage
 * of about 14 minutes, inside the Workers Build's 20. Cloudflare's versions
 * endpoint has answered 10013 for longer than 8 minutes at a time. */
export let DEPLOY_ATTEMPTS = 10

/** Run Wrangler until it succeeds, fails for good, or a passing Cloudflare
 * API outage outlasts `attempts`, each retry waiting longer than the last. An
 * interrupted run (130, 143) is never retried; `execute` sees an aborted
 * signal itself, since `wait` returns as soon as it aborts. Only a command
 * declared {@link replayable} is run again. `observe` hears each run
 * Cloudflare's API failed. This is the one place a transient API failure is
 * retried, for every deploy door and for every read the box makes. */
export let retried = async <T extends StepResult>(
  args: string[],
  execute: () => Promise<T>,
  { wait = sleep, signal, attempts = 3, observe }: {
    wait?: typeof sleep
    signal?: AbortSignal
    attempts?: number
    observe?: Observe
  } = {},
): Promise<T> => {
  let ended = ({ code }: StepResult) => !code || code == 130 || code == 143
  try {
    return await call(
      {
        service: 'cloudflare',
        name: `wrangler ${command(args)}`,
        replay: { kind: replayable(args) ? 'idempotent' : 'never' },
        attempts,
        transient: ({ response }) =>
          !!response && !ended(response as T) && transient(response as T),
        retryDelay: (_, attempt) => {
          let ms = backoff(attempt)
          console.log(
            `Temporary Cloudflare API failure; retrying Wrangler ${
              command(args)
            } (attempt ${attempt + 1}/${attempts}) in ${ms / 1000}s`,
          )
          return ms
        },
      },
      async () => {
        let result = await execute()
        if (result.code) throw new AttemptFailure({ response: result })
        return result
      },
      { observe, clock: { ...system, pause: (ms) => wait(ms, signal) } },
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    // A run that finished answers its result; one that threw, what it threw.
    if (Object(e.raw).code != null && 'output' in Object(e.raw)) {
      return e.raw as T
    }
    throw e.raw
  }
}

/** How much of a version's or deployment's message Cloudflare keeps: past it
 * the message is cut to its first 997 characters and `...`. */
export let MESSAGE = 1000

/// noted('a subject\nbegan:0', 'inputs:1') -> 'a subject\nbegan:0\ninputs:1'
/// noted('a'.repeat(2000), 'inputs:1').length -> 1000
/// noted('a'.repeat(2000), 'inputs:1').endsWith('a…\ninputs:1') -> true
/** A message with `lines` after its own, its first line (a commit and its
 * subject) cut short so that every line after it fits in {@link MESSAGE}. */
export let noted = (message: string, ...lines: string[]): string => {
  let [first, ...rest] = message.split('\n')
  let tail = [...rest, ...lines].map((line) => `\n${line}`).join('')
  let room = MESSAGE - tail.length
  return (first.length > room ? first.slice(0, room - 1) + '…' : first) + tail
}

/// beganIn(versionMessage('739f56b25cae820c8541a8b4a1ade2f7a6c7e9be A subject', new Date(0))) -> 0
/// beganIn(versionMessage('739f56b25cae820c8541a8b4a1ade2f7a6c7e9be ' + 'a'.repeat(1000), new Date(0))) -> 0
/// beganIn('739f56b25cae820c8541a8b4a1ade2f7a6c7e9be A subject') -> undefined
/** A version's message: its commit and subject, then when the deploy door
 * began the deploy that made it. */
export let versionMessage = (commit: string, began: Date): string =>
  noted(commit, `began:${began.toISOString()}`)

/** When the deploy door began the deploy that made a version (ms), as its
 * message's `began:` line says; a version deployed before the line, nothing. */
export let beganIn = (message?: string): number | undefined =>
  markIn('began', message)

/// markIn('bundled', 'a subject\nbundled:1970-01-01T00:00:01.000Z\ninputs:1') -> 1000
/// markIn('bundled', 'a subject') -> undefined
/** When a deploy reached the step `name` (ms), as the line of that name in its
 * version's message says. */
export let markIn = (name: string, message?: string): number | undefined => {
  let line = message?.split('\n').find((l) => l.startsWith(`${name}:`))
  let at = Date.parse(line?.slice(name.length + 1) ?? '')
  return Number.isFinite(at) ? at : undefined
}
