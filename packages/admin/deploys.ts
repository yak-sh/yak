// The owner's deployment history. Uploading code does not move data; giving
// it traffic can. Keep every stored-shape boundary in this history, even after
// someone rolls the code back. The directory does not roll its rows back.

import * as systemProcess from '@yaks/process/system'
import type { Ran } from '@yaks/git/land'
import { CallError, Interrupted } from '@yaks/tools/errors'
import { sleep } from '@yaks/fp'
import { reveal, type Vault } from '@yaks/secrets'
import {
  failure,
  logged,
  retried,
  type StepResult,
  WRANGLER,
} from '@yaks/cloudflare/wrangler'
import { resent } from '@yaks/cloudflare/api'
import type { Observe } from '@yaks/outside'
import {
  asking,
  commitIn,
  type Deployment as Cloudflare,
  messageOf,
  newest as latestOf,
  shaIn,
} from '@yaks/cloudflare/deployed'
import { ROLLBACK, rolledBack } from '@yaks/cloudflare/serving'
import { UPDATE_MODE } from '@yaks/cloudflare/steps'
import { measured } from '@yaks/tools/measurements'
import { Refused } from './refusal.ts'
import { output } from './subprocess.ts'
import { blobs } from './git-files.ts'
import { type Gateway, GatewayUnavailable } from './gateway.ts'

// One git run in `cwd`, answered as it came — the runner @yaks/git lands with.
// A run cut off by shutdown is no answer from git, so it is thrown as it came.
export let git = async (
  cwd: string,
  args: string[],
  stopping: AbortSignal,
): Promise<Ran> => {
  try {
    let ran = await output('git', {
      cwd,
      args,
      env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
      stdout: 'piped',
      stderr: 'piped',
    }, stopping)
    let text = new TextDecoder()
    return {
      ok: ran.success,
      code: ran.code,
      out: text.decode(ran.stdout),
      err: text.decode(ran.stderr),
    }
  } catch (error) {
    if (error instanceof CallError || error instanceof Interrupted) throw error
    return {
      ok: false,
      code: -1,
      out: '',
      err: `git ${args.join(' ')} in ${cwd}: ${error}`,
    }
  }
}

export type Commit = { sha: string; at: string; subject: string }
export type Version = {
  id: string
  metadata: { created_on: string }
  annotations?: Record<string, string>
}
export type Deployment = Cloudflare & { id: string }
export type Deploy = {
  id: string
  created: string
  commit?: Commit
  estimated: boolean
  // A secret change's copy of an earlier upload's code. When that upload has
  // aged out of the list, its commit is inferred, but it brings no code that
  // the boundaries main has carried don't already cover.
  copy?: true
  marks: string[] | null
  first?: string
  last?: string
  live: number
  // The commit the version's latest deployment names. A commit that changes
  // nothing the kernel runs deploys the serving version again under its own
  // message, so this can be newer than the commit the version was made from.
  deployed?: string
  prior?: number
  boundary: string[]
  refusal?: string
}

// Wrangler prints arrays; the API envelopes are useful fixtures too.
export let rowsIn = <T>(raw: unknown, key: string): T[] => {
  if (Array.isArray(raw)) return raw
  if (raw && typeof raw == 'object') {
    let r = raw as Record<string, unknown>
    for (let name of ['result', key, 'items']) {
      if (r[name] != null) return rowsIn<T>(r[name], key)
    }
  }
  throw new Error(`unrecognized Wrangler ${key} JSON`)
}

export let commitsIn = (text: string): Commit[] =>
  text.trim().split('\n').filter(Boolean).map((line) => {
    let [sha, at, ...subject] = line.split('\t')
    return { sha, at, subject: subject.join('\t') }
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

// Read the declarations, never execute historical TypeScript. Before
// BOUNDARIES existed every MARKS entry moved data; before the second migration
// MARK alone named the first pass.
// An unfamiliar expression is unknown, never an empty migration history.
export let marksIn = (source: string): string[] | null => {
  let clean = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  let names = new Map(
    [...clean.matchAll(
      /\b(?:let|const)\s+(\w+)\s*=\s*(['"])(yak\/store\/[^'"]+)\2/g,
    )]
      .map((m) => [m[1], m[3]]),
  )
  let word = ['BOUNDARIES', 'MARKS'].find((word) =>
    new RegExp(`\\b(?:let|const)\\s+${word}\\b`).test(clean)
  )
  if (!word) return names.has('MARK') ? [names.get('MARK')!] : null
  let list = clean.match(
    new RegExp(`\\b${word}\\s*=\\s*\\[([^\\]]*)\\][ \\t]*;?[ \\t]*(?:\\n|$)`),
  )?.[1]
  if (list == null) return null
  let marks = list.split(',').map((s) => s.trim()).filter(Boolean).map((s) =>
    names.get(s) ?? s.match(/^['"](yak\/store\/[^'"]+)['"]$/)?.[1]
  )
  return marks.every((m) => m != null) ? marks : null
}

// Kernel-only rollback leaves the compiler serving its current protocol.
// The header is the wire declaration, including in versions predating this
// check. No header names the original bare-ask protocol; an expression we
// cannot read is unknown, never permission to roll back.
export let compilerProtocolIn = (source: string): string | null => {
  let clean = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  if (!clean.includes('x-yak-compiler-job')) return '0'
  return clean.match(/['"]x-yak-compiler-job['"]\s*:\s*['"](\d+)['"]/)?.[1] ??
    null
}

// Where the kernel's compile step says its header: where it is now, then where
// commits from before it moved kept it.
let COMPILERS = [
  'packages/esbuild/host/app-compiler.ts',
  'packages/platform/app-compiler.ts',
  'workers/yak/esbuild.ts',
]

/** The compiler protocol of one commit, `read` answering a file of it or
 * undefined where the commit has none. */
export let compilerProtocolAt = async (
  read: (path: string) => Promise<string | undefined>,
): Promise<string | null> => {
  for (let path of COMPILERS) {
    let source = await read(path)
    if (source != null) return compilerProtocolIn(source)
  }
  return null
}

export let compilerRefusal = (
  target: string | null,
  // The catalog-free receiver requires protocol 1. Keep this floor even if
  // main is reverted or its build fails: neither restores the sibling.
  current: string | null = '1',
): string | undefined =>
  target == null || current == null
    ? 'no rollback: compiler protocol unknown'
    : target != current
    ? `no rollback: compiler protocol changed (${target} → ${current})`
    : undefined

/// let put = (sha: string, created_on: string, triggered = 'upload') => ({ id: created_on, created_on, versions: [{ version_id: sha, percentage: 100 }], annotations: { 'workers/message': `${sha.repeat(40)} subject`, 'workers/triggered_by': triggered } })
/// debuts([put('b', '2026-10-28T12:36:58Z'), put('b', '2026-10-28T12:36:52Z'), put('a', '2026-10-28T12:25:58Z')]) -> [{ sha: 'a'.repeat(40), at: '2026-10-28T12:25:58Z', version: 'a' }, { sha: 'b'.repeat(40), at: '2026-10-28T12:36:52Z', version: 'b' }]
/// debuts([put('a', '2026-10-28T12:25:58Z', 'rollback')]) -> []
/** Each commit the deploy door put live, when its first deployment did, and
 * the version that deployment served, oldest first: deployments that serve one
 * version and name their commit. A rollback is an operator's choice of what
 * serves, not a commit's way live. */
export let debuts = (deployments: Deployment[]) => {
  let first = new Map<string, { at: string; version: string }>()
  for (
    let d of deployments.toSorted((a, b) =>
      Date.parse(a.created_on) - Date.parse(b.created_on)
    )
  ) {
    let sha = d.versions.length == 1 &&
        !rolledBack(d)
      ? shaIn(d.annotations?.['workers/message'])
      : undefined
    if (sha && !first.has(sha)) {
      first.set(sha, { at: d.created_on, version: d.versions[0].version_id })
    }
  }
  return [...first].map(([sha, debut]) => ({ sha, ...debut }))
}

export let deploymentsFor = (id: string, deployments: Deployment[]) =>
  deployments.filter((d) =>
    d.versions.some((v) => v.version_id == id && v.percentage > 0)
  ).sort((a, b) => Date.parse(a.created_on) - Date.parse(b.created_on))

/** The commit a version's message leads with, short or full, and its subject. */
let named = (message = '') =>
  message.split('\n')[0].match(/^([a-f\d]{7,40})(?:\s+(.*))?$/i)

/** Whether a version is a secret change's copy of earlier code: Cloudflare
 * makes one, naming no commit, for a secret or settings change. */
export let copied = (v: Version) =>
  v.annotations?.['workers/triggered_by'] == 'secret' &&
  !named(v.annotations?.['workers/message'])

/// let v = (id: string, created_on: string, triggered_by = 'upload', message?: string) => ({ id, metadata: { created_on }, annotations: { 'workers/triggered_by': triggered_by, ...message && { 'workers/message': message } } })
/// let a = v('a', '2026-11-05T14:00:00Z', 'upload', 'e89d4f79 subject')
/// sourceOf(v('s', '2026-11-05T15:05:29Z', 'secret'), [v('t', '2026-11-05T15:00:00Z', 'secret'), a])?.id -> 'a'
/// sourceOf(a, [])?.id -> 'a'
/// sourceOf(v('s', '2026-11-05T15:05:29Z', 'secret'), [])?.id -> undefined
/** The version whose message names a version's code: itself, or for a secret
 * change's copy, the upload just before it. Wrangler's `secret put` refuses
 * unless the latest upload serves, `versions secret put` copies the latest
 * upload outright, and a dashboard change copies what serves, which the deploy
 * door always put there last. Undefined when that upload has aged out of
 * `versions`. */
export let sourceOf = (
  v: Version,
  versions: Version[],
): Version | undefined => {
  if (!copied(v)) return v
  let made = Date.parse(v.metadata.created_on)
  let prior = versions
    .filter((u) => Date.parse(u.metadata.created_on) < made)
    .toSorted((a, b) =>
      Date.parse(a.metadata.created_on) - Date.parse(b.metadata.created_on)
    )
    .at(-1)
  return prior && sourceOf(prior, versions)
}

export let deploysIn = (
  versions: Version[],
  deployments: Deployment[],
  commits: Commit[],
): Deploy[] => {
  let history = [...deployments].sort((a, b) =>
    Date.parse(a.created_on) - Date.parse(b.created_on)
  )
  let latest = history.at(-1)
  let log = [...commits].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  let source = (v: Version) =>
    named(sourceOf(v, versions)?.annotations?.['workers/message'])
  return versions.map((v): Deploy => {
    if (!v.id || !Number.isFinite(Date.parse(v.metadata?.created_on))) {
      throw new Error('version has no id or creation time')
    }
    let lead = source(v)
    let commit = lead
      ? log.find((c) => c.sha.startsWith(lead[1])) ?? {
        sha: lead[1],
        at: '',
        subject: lead[2] ?? '',
      }
      : log.find((c) => Date.parse(c.at) <= Date.parse(v.metadata.created_on))
    let served = deploymentsFor(v.id, history)
    let last = served.at(-1)
    let deployed = rolledBack(last)
      ? undefined
      : shaIn(last?.annotations?.['workers/message'])
    return {
      id: v.id,
      created: v.metadata.created_on,
      commit,
      estimated: !lead,
      ...copied(v) && { copy: true },
      marks: null,
      first: served[0]?.created_on,
      last: last?.created_on,
      ...deployed && { deployed },
      live: latest?.versions.find((s) => s.version_id == v.id)?.percentage ?? 0,
      prior: history.at(-2)?.versions.find((s) =>
        s.version_id == v.id
      )?.percentage ?? 0,
      boundary: [],
    }
  }).sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
}

export let boundaries = (
  rows: Deploy[],
  floor: string[] | null = [],
): Deploy[] => {
  let out = rows.map((r) => ({
    ...r,
    boundary: [] as string[],
    refusal: undefined as string | undefined,
  }))
  let served = out.filter((r) => r.first).sort((a, b) =>
    Date.parse(a.first!) - Date.parse(b.first!)
  )
  let moved = new Set<string>()
  let newest: Deploy | undefined
  for (let r of served) {
    r.boundary = (r.marks ?? []).filter((m) => !moved.has(m))
    for (let mark of r.boundary) moved.add(mark)
    if (r.boundary.length) newest = r
  }
  for (let mark of floor ?? []) moved.add(mark)
  let unknown = floor == null || !served.length ||
    served.some((r) => r.marks == null)
  let estimated = served.some((r) => r.estimated && !r.copy)
  for (let r of out) {
    let missing = [...moved].filter((m) => !r.marks?.includes(m))
    let older = newest && Date.parse(r.created) < Date.parse(newest.created)
    if ((r.marks && missing.length) || older) {
      r.refusal = `no rollback: data moved (${
        (missing.length ? missing : newest!.boundary).join(', ')
      })`
    } else if (unknown || r.marks == null) {
      r.refusal = 'no rollback: migration history unknown'
    } else if (estimated || r.estimated) {
      r.refusal =
        'no rollback: commit inferred by time; version messages required'
    } else if (!r.first) {
      r.refusal = 'no rollback: version never deployed'
    }
  }
  return out
}

export let table = (
  rows: Deploy[],
  observation?: Gateway | GatewayUnavailable,
): string => {
  let observed = observation instanceof GatewayUnavailable
    ? undefined
    : observation
  let first = Math.min(
    ...rows.filter((r) => r.first).map((r) => Date.parse(r.first!)),
  )
  let lines = [
    observed
      ? `Gateway observed ${observed.at}: kernel ${observed.kernel}, front ${observed.front}`
      : `Gateway not observed${
        observation instanceof GatewayUnavailable ? ' (unreachable)' : ''
      }; promotion records alone do not establish what serves.`,
    'VERSION                               GATEWAY  PROMOTED  FIRST PROMOTED            COMMIT    SUBJECT',
  ]
  if (observed && !rows.some((r) => r.id == observed.kernel && r.live > 0)) {
    lines.splice(1, 0, 'Gateway differs from the promoted kernel deployment.')
  }
  for (let r of rows) {
    lines.push(
      `${r.id}  ${r.id == observed?.kernel ? 'served ' : '—      '}  ${
        r.live ? `${r.live}%`.padEnd(8) : '—       '
      }  ${r.first ?? '(never deployed)'}  ` +
        `${r.commit?.sha.slice(0, 8) ?? '?'}${r.estimated ? '~' : ''}  ${
          r.commit?.subject ?? '(commit unknown)'
        }`,
    )
    if (r.deployed && r.commit && !r.deployed.startsWith(r.commit.sha)) {
      lines.push(`  ── deployed again, unchanged, as ${r.deployed.slice(0, 8)}`)
    }
    if (r.boundary.length) {
      let before = Date.parse(r.first!) == first
        ? ' (at or before the first retained deployment)'
        : ''
      lines.push(`  ── data boundary: ${r.boundary.join(', ')}${before}`)
    }
    if (r.refusal) lines.push(`  ${r.refusal}`)
  }
  if (rows.some((r) => r.estimated)) {
    lines.push(
      '~ commit inferred from git time; upload time cannot prove its source.',
    )
  }
  lines.push(
    'Boundaries assume served migrations ran; main’s migration history also prevents older data rollbacks.',
  )
  return lines.join('\n')
}

/** Wait, in one call, until the version the gateway serves carries a commit
 * (`carries` its sha), where a caller would otherwise poll this report by
 * hand and pay for each look. The commit is the one the version's latest
 * deployment names, else the one it was made from. The history is read again
 * at each later look, since a deploy can name a new commit over the version
 * already serving; an unreachable gateway is asked again at the next look.
 * `live` is false once `until` passes. */
export let servedWith = async (o: {
  history: () => Promise<Deploy[]>
  observe: () => Promise<Gateway>
  carries: (sha: string) => Promise<boolean>
  wait: (ms: number) => Promise<void>
  until: number
  now?: () => number
  every?: number
}): Promise<
  { rows: Deploy[]; observed?: Gateway | GatewayUnavailable; live: boolean }
> => {
  let { now = Date.now, every = 20_000 } = o
  let rows = await o.history()
  for (let first = true;; first = false) {
    let observed = await o.observe().catch((error: unknown) => {
      if (error instanceof GatewayUnavailable) return error
      throw error
    })
    let kernel = observed instanceof GatewayUnavailable
      ? undefined
      : observed.kernel
    if (kernel && !(first && rows.some((r) => r.id == kernel))) {
      rows = await o.history()
    }
    let row = rows.find((r) => r.id == kernel)
    let served = row?.deployed ?? row?.commit?.sha
    if (served && await o.carries(served)) {
      return { rows, observed, live: true }
    }
    if (now() + every > o.until) return { rows, observed, live: false }
    await o.wait(every)
  }
}

/** What one store runs, beside what its host's newest deployment serves. */
export type Running = {
  version?: string
  commit?: string
  deployed?: string
  deployedCommit?: string
}

/** Read the commits of the version a store says it runs and of the one its
 * host serves now. `ask` reads the host's script. */
export let runningOf = async (
  ask: Sources['ask'],
  version?: string,
): Promise<Running> => {
  let made = async (id?: string) =>
    id
      ? commitIn(
        messageOf(await ask(`/versions/${encodeURIComponent(id)}`) as Version),
      )
      : undefined
  let deployments = rowsIn<Deployment>(await ask('/deployments'), 'deployments')
  let deployed = latestOf(deployments)?.versions
    .toSorted((a, b) => b.percentage - a.percentage)[0]?.version_id
  let [commit, deployedCommit] = await Promise.all([
    made(version),
    version == deployed ? undefined : made(deployed),
  ])
  return {
    version,
    commit,
    deployed,
    deployedCommit: version == deployed ? commit : deployedCommit,
  }
}

/// current({ version: 'a', deployed: 'a' }) -> true
/// current({ version: 'a', deployed: 'b' }) -> false
/// current({ deployed: 'b' }) -> false
/** Whether the store runs its host's deployed version. The host is deployed
 * only by a commit that changes what it runs, so its commit can be older than
 * the kernel's and still be current. */
export let current = ({ version, deployed }: Running): boolean =>
  !!version && version == deployed

/// runningSaid('checks', { version: 'a', commit: '1234567890', deployed: 'a' }) -> "checks' Operator store runs version a, commit 12345678: the version now deployed."
/// runningSaid('ada', { version: 'a', deployed: 'b', deployedCommit: '1234567890' }) -> "ada's Operator store runs version a, commit unknown. Version b, commit 12345678, is deployed: a busy store takes it up within 30 minutes, an idle one in seconds."
/** That, in words. */
export let runningSaid = (space: string, at: Running): string => {
  let commit = (sha?: string) => `commit ${sha?.slice(0, 8) ?? 'unknown'}`
  let whose = `${space}'${space.endsWith('s') ? '' : 's'} Operator store`
  let runs = at.version
    ? `${whose} runs version ${at.version}, ${commit(at.commit)}`
    : `${whose} runs code too old to name its version`
  return current(at)
    ? `${runs}: the version now deployed.`
    : `${runs}. Version ${at.deployed ?? 'unknown'}, ${
      commit(at.deployedCommit)
    }, is deployed: a busy store takes it up within 30 minutes, an idle one in seconds.`
}

/** Keep promotion history when the gateway is unreachable, without claiming
 * which version is served. Shutdown and invalid responses still fail the read. */
export let deploymentReport = async (
  history: Promise<Deploy[]>,
  observation: Promise<Gateway>,
  report?: (error: GatewayUnavailable) => void | Promise<void>,
): Promise<string> => {
  let [rows, observed] = await Promise.all([
    history,
    observation.catch(async (error: unknown) => {
      if (!(error instanceof GatewayUnavailable)) throw error
      try {
        await report?.(error)
      } catch { /* a reporting failure must not discard promotion history */ }
      return error
    }),
  ])
  return table(rows, observed)
}

type Output = StepResult & { stdout: string }

/** What a Cloudflare command runs with beyond this box's environment: `{}`
 * keeps Wrangler's own sign-in, and the admin's adds its scoped
 * `CLOUDFLARE_API_TOKEN` (./tools.ts `cloudflare`), so Cloudflare's audit log
 * names that token. */
export type Login = Record<string, string>

/** The account-scoped Workers token. Refuse a missing token rather than let
 * an unattended command pick up the person's Wrangler sign-in. */
export let workersLogin = async (vault: Vault): Promise<Login> => {
  let name = 'CLOUDFLARE_ADMIN_TOKEN'
  let token = await reveal(vault, name)
  if (!token) throw new Error(`${name} is not in this box’s vault`)
  return { CLOUDFLARE_API_TOKEN: token }
}

// One run of a platform command, its stderr as `output` for `transient`.
let ran = async (
  cwd: string,
  cmd: string,
  args: string[],
  stopping: AbortSignal,
  env: Login = {},
): Promise<Output> => {
  let r = await output(cmd, {
    cwd,
    args,
    env,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }, stopping)
  let text = new TextDecoder()
  return {
    code: r.success ? 0 : r.code || 1,
    output: text.decode(r.stderr).trim(),
    stdout: text.decode(r.stdout).trim(),
  }
}

let answer = (cmd: string, args: string[], r: Output) => {
  if (r.code) throw new Error(`${cmd} ${args[0]} exited ${r.code}: ${r.output}`)
  return r.stdout
}

export let command = async (
  cwd: string,
  cmd: string,
  args: string[],
  stopping: AbortSignal,
) => answer(cmd, args, await ran(cwd, cmd, args, stopping))

export class GitFailure extends Error {
  constructor(readonly command: string, readonly result: Ran) {
    let detail = result.err.trim() || result.out.trim()
    super(`git ${command} exited ${result.code}${detail ? `: ${detail}` : ''}`)
  }
}

export let needGit = async (
  root: string,
  args: string[],
  stopping: AbortSignal,
  refusal?: string,
) => {
  let r = await git(root, args, stopping)
  if (!r.ok) {
    let error = new GitFailure(args[0], r)
    if (refusal) throw new CallError(refusal, error.message)
    throw error
  }
  return r.out.trim()
}

/** Run Wrangler in the Worker's directory, its debug log kept (`logged`) so
 * a failure's HTTP status is known. A passing Cloudflare API outage is
 * retried (@yaks/cloudflare/wrangler `retried`); a lasting one throws its
 * `failure`. */
export let wrangler = async (
  root: string,
  args: string[],
  stopping: AbortSignal,
  { run = ran, wait = sleep, login = {}, observe }: {
    run?: typeof ran
    wait?: typeof sleep
    login?: Login
    observe?: Observe
  } = {},
) => {
  let [cmd, ...argv] = [...WRANGLER, ...args]
  let r = await retried(
    args,
    () =>
      logged((log) =>
        run(`${root}/workers/yak`, cmd, argv, stopping, { ...login, ...log })
      ),
    { wait, signal: stopping, observe },
  )
  if (r.code) throw failure(args, r, !!observe)
  return r.stdout
}

/** What the deployment history is read from: Cloudflare's API by a path under
 * the kernel's script, git's output, and blobs by `commit:path`. */
export type Sources = {
  ask: (path: string) => Promise<unknown>
  run: (args: string[]) => Promise<string>
  read: (specs: string[]) => Promise<(Uint8Array | undefined)[]>
}

/** The {@link Sources} of this box: one checkout, and Cloudflare's API with the
 * scoped token. Asking it directly spares a Wrangler process per read, each
 * over a second, and never touches Wrangler's own sign-in. `named` asks of
 * another script than the kernel's, such as its object host's. */
export let sources = (
  root: string,
  stopping: AbortSignal,
  token: string,
  go: typeof fetch = fetch,
  named?: (script: string) => string,
  observe?: Observe,
): Sources => {
  let ask = asking(
    root,
    () => Promise.resolve({ Authorization: `Bearer ${token}` }),
    (url, init) =>
      resent(
        url,
        { ...init, signal: stopping },
        { fetch: go, observe },
        (ms) => sleep(ms, stopping),
      ),
    { named },
  )
  return {
    ask: async (path) => {
      try {
        return await ask('workers/yak/wrangler.toml', path)
      } catch (error) {
        if (!stopping.aborted) throw error
        throw new Interrupted('the deployment read was interrupted', 'signal')
      }
    },
    run: (args) => needGit(root, args, stopping),
    read: blobs(root, stopping),
  }
}

// Read both paths so moving the list cannot hide a past boundary.
let MIGRATIONS = [
  'packages/admin/migration-boundaries.ts',
  'workers/yak/migrate.ts',
]
let migrationFiles = (sha: string) => MIGRATIONS.map((path) => `${sha}:${path}`)

// How many uploads the history shows beside every version a retained
// deployment serves. Cloudflare lists a hundred.
let RECENT = 10

// How much of main's log names the uploads. One made before it keeps the
// commit its own message names, or has none, which no rollback may choose.
let LOGGED = 1000

export let deploys = async ({ ask, run, read }: Sources): Promise<Deploy[]> => {
  let lines = async (...args: string[]) =>
    (await run(['log', 'main', '--first-parent', ...args]))
      .split('\n').filter(Boolean)
  let text = new TextDecoder()
  let filesAt = async (specs: string[]) => {
    let found = await read(specs)
    return specs.map((spec, i) =>
      [spec, found[i] && text.decode(found[i])] as const
    )
  }
  // The commits that moved data, and what each declared, wait on nothing
  // Cloudflare says, so they are read while it answers.
  let moving = async () => {
    let shas = await lines('--format=%H', '--', ...MIGRATIONS)
    return { shas, files: await filesAt(shas.flatMap(migrationFiles)) }
  }
  let [vs, ds, log, moved, shallow] = await Promise.all([
    measured('versions_ms', () => ask('/versions?deployable=true')),
    measured('deployments_ms', () => ask('/deployments')),
    measured('log_ms', () => lines(`-n${LOGGED}`, '--format=%H%x09%cI%x09%s')),
    measured('moves_ms', moving),
    run(['rev-parse', '--is-shallow-repository']),
  ])
  let moves = moved.shas
  let versions = rowsIn<Version>(vs, 'versions')
  let deployments = rowsIn<Deployment>(ds, 'deployments')
  // The listed uploads may omit an old version deployed by rollback.
  let served = new Set(
    deployments.flatMap((d) => d.versions.map((v) => v.version_id)),
  )
  let listed = new Set(versions.map((v) => v.id))
  versions = [
    ...versions,
    ...await Promise.all(
      [...served].filter((id) => !listed.has(id)).map(async (id) =>
        await ask(`/versions/${encodeURIComponent(id)}`) as Version
      ),
    ),
  ]
  let rows = deploysIn(versions, deployments, commitsIn(log.join('\n')))
    .filter((r, i) => i < RECENT || served.has(r.id))

  // Every file the rules read of the commits shown, in one git run.
  let shas = [...new Set(rows.flatMap((r) => r.commit?.sha ?? []))]
  let files = new Map([
    ...moved.files,
    ...await measured(
      'files_ms',
      () =>
        filesAt(
          shas.flatMap((
            sha,
          ) => [
            ...migrationFiles(sha),
            ...COMPILERS.map((path) => `${sha}:${path}`),
          ]),
        ),
    ),
  ])
  // A commit predating the boundaries list has no passes; a missing commit is
  // unknown. Ask git about the tree, not about its error wording.
  let without = async (sha: string): Promise<string[] | null> => {
    try {
      return await run(['ls-tree', sha, '--', ...MIGRATIONS]) ? null : []
    } catch (error) {
      if (error instanceof GitFailure) return null
      throw error
    }
  }
  let marks = new Map<string, string[] | null>()
  for (let sha of new Set([...shas, ...moves])) {
    let sources = migrationFiles(sha).flatMap((spec) => {
      let source = files.get(spec)
      return source == null ? [] : [marksIn(source)]
    })
    marks.set(
      sha,
      !sources.length
        ? await without(sha)
        : sources.includes(null)
        ? null
        : sources.flatMap((marks) => marks!),
    )
  }
  for (let row of rows) {
    if (row.commit) row.marks = marks.get(row.commit.sha)!
  }
  // Cloudflare retains a short deployment window. A past migration must not
  // disappear from the safety rule when its version ages out of that window.
  // Main always deploys: conservatively include every boundary it has carried,
  // even if that particular build failed. A shallow history cannot prove this.
  let carried = moves.map((sha) => marks.get(sha) ?? null)
  let floor = shallow == 'true' || carried.includes(null)
    ? null
    : carried.flatMap((m) => m!)
  let guarded = boundaries(rows, floor)
  for (let row of guarded) {
    if (row.refusal) continue
    let sha = row.commit?.sha
    row.refusal = compilerRefusal(
      sha
        ? await compilerProtocolAt((path) =>
          Promise.resolve(files.get(`${sha}:${path}`))
        )
        : null,
    )
  }
  return guarded
}

// Both activations of a two-phase deploy carry the same source commit. Keep
// versions addressable, but default rollback must leave that commit entirely.
// It steps back through history, never forward: only a version that debuted
// before the one serving is a candidate, so repeating a rollback (after a
// failed probe, say) never returns to the version it just left. Going
// forward again names the version.
let previous = (rows: Deploy[]): Deploy[] => {
  let source = (r: Deploy) => r.commit?.sha ?? r.id
  let latest = (a: Deploy, b: Deploy) =>
    Date.parse(b.created) - Date.parse(a.created)
  let current = rows.filter((r) => r.live).sort(latest)[0]
  let older = (r: Deploy) =>
    !current?.first || !r.first ||
    Date.parse(r.first) < Date.parse(current.first)
  let prior = rows.filter((r) => (r.prior ?? 0) > 0)
  // A prior gradual deployment across distinct commits still needs the owner
  // to choose which source to restore.
  if (new Set(prior.map(source)).size > 1) return prior
  prior = prior.filter(older)
  if (prior.length && (!current || source(prior[0]) != source(current))) {
    return prior.sort(latest).slice(0, 1)
  }
  return rows.filter((r) =>
    older(r) && r.first && !r.live &&
    (!current || source(r) != source(current))
  ).sort((a, b) => Date.parse(b.last!) - Date.parse(a.last!) || latest(a, b))
    .slice(0, 1)
}

// A version as anyone names it: its UUID, or the table's `#` and hex.
let bare = (id: string) =>
  id.replace(/^#/, '').replaceAll('-', '').toLowerCase()

export let rollbackTarget = (rows: Deploy[], want?: string): Deploy => {
  let found = want
    ? rows.filter((r) => bare(r.id).startsWith(bare(want)))
    : previous(rows)
  if (found.length != 1) {
    throw new Refused(
      `rollback target ${
        want ?? '(previous deployment)'
      } names ${found.length} versions; name one version explicitly`,
    )
  }
  let target = found[0]
  if (target.refusal) {
    throw new Refused(
      `${target.id}: ${target.refusal}. Correct code with yak admin revert <sha> --as admin@bot.yak.sh; main is always deployed.`,
    )
  }
  return target
}

/** Wait until the public gateway answers from kernel version `id`. Cloudflare
 * goes on answering from the version before for some seconds after a promotion,
 * so a probe sent sooner judges the version just left. A failed look is taken
 * again, since the version being left may be too broken to name itself. Throws,
 * saying what the last look found, once `within` ms pass. */
export let answering = async (id: string, o: {
  observe: () => Promise<Gateway>
  wait: (ms: number) => Promise<void>
  within?: number
  now?: () => number
  every?: number
}): Promise<void> => {
  let { now = Date.now, every = 2_000, within = 120_000 } = o
  let until = now() + within
  for (;;) {
    let last: string
    let cause: unknown
    try {
      let { kernel } = await o.observe()
      if (kernel == id) return
      last = `the gateway still answers from ${kernel}`
    } catch (error) {
      if (error instanceof Interrupted) throw error
      cause = error
      last = error instanceof Error ? error.message : String(error)
    }
    if (now() + every > until) {
      throw new Error(
        `${id} was promoted but not seen serving within ${
          within / 1000
        }s, so it was not probed: ${last}`,
        { cause },
      )
    }
    await o.wait(every)
  }
}

/** Another Worker put back with the kernel: its script and its history. */
export type Peer = { name: string; ask: Sources['ask'] }

/** The version of another Worker that served when the deploy door last put the
 * kernel's version `id` live. Only Workers that go live before the kernel
 * (its object hosts and Site) are read this way. Undefined when Cloudflare no
 * longer lists that deployment. */
export let besideVersion = (
  id: string,
  kernel: Deployment[],
  peer: Deployment[],
): string | undefined => {
  let put = deploymentsFor(id, kernel).filter((d) => !rolledBack(d)).at(-1)
  if (!put) return
  let then = latestOf(
    peer.filter((d) => Date.parse(d.created_on) <= Date.parse(put.created_on)),
  )
  return then?.versions.toSorted((a, b) => b.percentage - a.percentage)[0]
    ?.version_id
}

type Probed = { code: number; said: string }

/** What the probes say once they pass, or after `tries` failures. The gateway
 * names only the kernel's version, and the other Workers' reach every place
 * Cloudflare serves from some seconds later. */
export let probed = async (
  probe: () => Promise<Probed>,
  wait: (ms: number) => Promise<void>,
  tries = 6,
): Promise<Probed> => {
  for (let left = tries;; left--) {
    let said = await probe()
    if (!said.code || left <= 1) return said
    await wait(5_000)
  }
}

/** Put the kernel's target version back, and beside it the version each peer
 * served then. All go together and their objects take the code at once: an
 * object failing every request counts as busy, and would keep the broken code
 * for as long as its deploys defer. */
export let rollback = async (
  root: string,
  want: string | undefined,
  out: (line: string) => void,
  stopping: AbortSignal,
  login: Login,
  from: Sources,
  look: () => Promise<Gateway>,
  { kernel = 'yak', peers = [], staging = false, observe }: {
    kernel?: string
    peers?: Peer[]
    staging?: boolean
    observe?: Observe
  } = {},
) => {
  let target = rollbackTarget(await deploys(from), want)
  let history = async (ask: Sources['ask']) =>
    rowsIn<Deployment>(await ask('/deployments'), 'deployments')
  let served = await history(from.ask)
  let put = async (name: string, version: string) => {
    out(
      await wrangler(
        root,
        [
          'versions',
          'deploy',
          `${version}@100%`,
          '--yes',
          '--name',
          name,
          '--message',
          `${ROLLBACK} to ${target.commit?.sha}`,
          UPDATE_MODE,
          'immediate',
        ],
        stopping,
        { login, observe },
      ),
    )
    out(`${name}: ${version} serves`)
  }
  let settled = await Promise.allSettled([
    put(kernel, target.id),
    ...peers.map(async ({ name, ask }) => {
      let version = besideVersion(target.id, served, await history(ask))
      if (!version) {
        throw new Error(
          `${name}: Cloudflare no longer lists what served beside ${target.id}`,
        )
      }
      await put(name, version)
    }),
  ])
  let failed = settled.flatMap((r) => r.status == 'rejected' ? [r.reason] : [])
  if (failed.length) {
    throw new AggregateError(
      failed,
      `rollback to ${target.id} is incomplete:\n${failed.join('\n')}`,
    )
  }
  await answering(target.id, {
    observe: look,
    wait: (ms) => sleep(ms, stopping),
  })
  let rolled = `${target.id} (${target.commit?.sha ?? 'unknown commit'}) serves`
  out(rolled)
  let checked = await probed(async () => {
    let ran = await output(systemProcess.execPath(), {
      cwd: root,
      args: [
        'run',
        '-A',
        'bin/verify-deploy.ts',
        '--tail',
        '0',
        ...staging ? ['--staging'] : [],
      ],
      env: login,
      stdin: 'null',
    }, stopping)
    let text = new TextDecoder()
    return {
      code: ran.code,
      said: (text.decode(ran.stdout) + text.decode(ran.stderr)).trim(),
    }
  }, (ms) => sleep(ms, stopping))
  // The rollback stands whatever the probes say: a failure here is about the
  // version now serving, and says so, so nobody repeats the rollback.
  if (checked.code) {
    throw new Error(
      `${rolled}, but its probes failed (bin/verify-deploy.ts ended with ` +
        `status ${checked.code}):\n${checked.said}`,
    )
  }
  out(checked.said)
  return 0
}
