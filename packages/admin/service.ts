// The box's watch over yaks.app, as one service with two looks: the deploy
// catch-up each minute, and the usage watch (usage.ts). One process
// takes it, under the `@yaks/admin` lease.
//
// The deploy catch-up (catchup.ts decides; this looks and acts) reads
// main's head from origin; once that head is late, it reads what
// yak serves from wrangler, and compares the two in this checkout's git
// through the build's watch paths. Wrangler is asked only about a late head
// that is not yet live, or which commit a version yaks.app newly answers with
// is: its OAuth refresh rewrites one shared file without a lock (deploys.ts
// `deploymentLists`), so its readers stay rare. Whether
// Builds is running the head's build, or when it failed, is read from the
// check run Builds keeps on the commit in GitHub, `Workers Builds: yak`, which
// is in progress from the moment the build runs until it ends. `gh` reads it
// as the box's own GitHub sign-in, where Builds' own API would take one more
// credential, a Workers CI token.
//
// The build is started through main's deploy hook, kept in the vault.
// Each attempt is recorded before contacting Cloudflare. Refused hooks
// wait for backoff, then a guarded direct deploy takes over if they persist.
// Origin going unanswered is logged, and reported once it lasts OUTAGE.
//
// A deploy is timed from the same reads: wrangler's deployments say when each
// commit went live, and the version that went live says when the deploy door
// began the deploy that made it (@yaks/cloudflare/wrangler `versionMessage`),
// one more wrangler read for each deploy. The push is not the start: Workers
// Builds can hold a build for minutes before it runs (T-133165), and that
// wait is Cloudflare's, nothing this repo can make faster. yaks.app's home
// page is asked a few times apart, since a fresh deploy can leave it cold for
// seconds.
//
// The apps main keeps in git are pushed from its committed files, each once
// the Worker its pages import from is live (`ready` in the catch-up), which
// it learns at each look, however fast main moves.

import { RELEASE_MESSAGE } from '@yaks/platform/versions'

import { checkout } from './checkout.ts'
import { lookup } from 'node:dns/promises'
import { account } from './account.ts'
import { rpc, zone } from './api.ts'
import { homeOf, push, sentTexts, type Target, versions } from './push.ts'
import { making } from './make.ts'
import {
  blobs,
  carrying,
  commitCarried,
  fileHistory,
  filesAt,
  releaseMessage,
  writeCarried,
} from './git-files.ts'
import { onMain } from './landing.ts'
import { output } from './subprocess.ts'
import { ADMIN } from '@yaks/platform/bots'
import type { Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { Interrupted } from '@yaks/tools/errors'
import type { Host } from '@yaks/host'
import { sleep } from '@yaks/fp'
import { beganIn } from '@yaks/cloudflare/wrangler'
import { WATCHED } from './watched.ts'
import {
  BOUND,
  type Build,
  type Deployed,
  down,
  firstShown,
  type Head,
  HOOK_ATTEMPTS,
  hookStuck,
  LATE,
  type Live,
  missed,
  ours,
  ran,
  refused,
  slow,
  type Step,
  step,
  stuck,
  WINDOW,
} from './catchup.ts'
import {
  command,
  copied,
  debuts,
  type Deployment,
  git,
  GitFailure,
  needGit,
  rowsIn,
  sourceOf,
  type Version,
  wrangler,
} from './deploys.ts'
import { directDeploy } from './direct-deploy.ts'
import { gateway } from './gateway.ts'
import {
  type Answer,
  BURST,
  BURST_QUERY,
  bursts,
  burstVariables,
  candidates,
  HOUR,
  MINUTE,
  QUERY,
  readings,
  report as jumped,
  variables,
} from './usage.ts'
import {
  quietTails,
  type ReadTail,
  readTail,
  trashTimes,
  type TrashUsage,
} from './usage-trash.ts'
import {
  ACTIVITY,
  activityFor,
  type ReadActivity,
  runaway,
} from './usage-activity.ts'
import { ask, said as answered } from '@yaks/cloudflare/analytics'
import { Unavailable } from '@yaks/cloudflare/api'
import { serving, shaIn } from '@yaks/cloudflare/deployed'
import { hooked } from '@yaks/cloudflare/hook'

/** How long the service waits between looks at main. */
export let EVERY = 60_000

export type Options = {
  /** main's deploy hook, `{"secret": "BUILD_HOOK"}` in the config */
  hook?: string
  /** ms between looks at main (default {@link EVERY}) */
  every?: number
  /** ms a push may go with no build under way (default {@link LATE}) */
  late?: number
  /** ms main's head may take to go live once its build was asked for
   * (default {@link BOUND}) */
  bound?: number
  /** Cloudflare's account analytics token, read at each look.
   * `{"secret": "CF_USAGE_TOKEN"}` in the config. */
  analytics?: string
  /** the Cloudflare account the usage watch reads */
  account?: string
  /** the owner's addresses: the first is sent a copy of every support answer
   * (./support-copy.ts), as @yaks/mail's `bcc` is sent every letter */
  copy?: string[]
  /** the address the copies are letters from */
  copyFrom?: string
}

/** The source and destination of an app release. */
export type Release = {
  dir: string
  app: string
  space: string
  as?: string
  links?: string[]
  keep?: string[]
  /** who may use the app when the release makes it; an app keeps its own */
  access?: Target['access']
}

/** A carry was prepared from files main has since changed. */
export class ReleaseSourceMoved extends Error {}

let repoApps = (space: string, apps: string[], as?: string): Release[] =>
  apps.map((app) => ({ dir: `apps/${app}`, app, space, as }))

/** The apps whose files are maintained in this repo. */
export let RELEASED: Release[] = [
  { dir: 'apps/home', app: 'home', space: 'yak' },
  ...repoApps('yak', ['home-preview']),
  { dir: 'apps/back-office', app: 'back-office', space: 'yak' },
  {
    dir: 'apps/yak-sh',
    app: 'yak-sh',
    space: 'jeff',
    as: 'jeff@yak.sh',
    links: [
      'packages/ui/gouache.css',
      'packages/ui/derived.css',
      'packages/ui/paper/base.css',
      ...['Icon', 'Button', 'Copy', 'Tabs'].map((p) => `packages/ui/${p}.css`),
    ],
  },
  ...repoApps('jeff', [
    'bot',
    'yak-sh-v2',
    'housebook',
    'hypermerge',
    'ladders',
    'middleware-engines',
    'orbits',
    'settlement',
    'sound',
    'voiced-video',
  ], 'jeff@yak.sh'),
  {
    dir: 'apps/stream-desk',
    app: 'stream-desk',
    space: 'jeff',
    as: 'jeff@yak.sh',
    access: 'private',
  },
  ...repoApps('yourname', [
    'church-website',
    'guestbook',
    'handouts',
    'holdfast',
    'housebook',
    'packing',
    'practice',
    'signbook',
    'vale',
    'village-tasks',
  ]),
  {
    dir: 'apps/recipes',
    app: 'recipes',
    space: 'yourname',
    keep: ['seed.json'],
  },
  {
    dir: 'apps/messages',
    app: 'messages',
    space: 'locustgrove',
    as: 'jeff@yak.sh',
    links: ['packages/phone/recipients.js'],
  },
  {
    dir: 'apps/allfornothing',
    app: 'site',
    space: 'allfornothing',
    as: 'jeff@yak.sh',
  },
  ...repoApps('crayonbloom', ['crayonbloom'], 'jeff@yak.sh'),
  ...repoApps('printbound', ['printbound']),
]

/** A commit's first deployment: its sha, when it went live (ms), and the
 * version it served. */
export type Debut = { sha: string; at: number; version: string }

/** Where the catch-up reads and acts: the box's own ({@link box}), or a
 * test's. */
export type Doors = {
  /** main's head at origin, and when origin first showed it (ms) */
  main: () => Promise<{ sha: string; at: number }>
  /** the version yaks.app answers with: one HTTP read, no wrangler */
  kernel: () => Promise<string>
  /** what yak serves, the version that serves it, and each commit its recent
   * deployments put live with when the first of them did (ms) */
  live: () => Promise<
    Omit<Live, 'has'> & { version: string; debuts: Debut[] }
  >
  /** the message a version was made with, if it has one */
  said: (version: string) => Promise<string | undefined>
  /** whether yaks.app's home page answers 200: nothing, or why it does not */
  answers: () => Promise<string | undefined>
  /** whether two commits hold the same Worker source */
  same: (a: string, b: string) => Promise<boolean>
  /** whether commit `b` is `a` or comes after it */
  descends: (a: string, b: string) => Promise<boolean>
  /** whether Workers Builds is running the build that deploys a commit's
   * Worker source, or when it failed: the build of the newest commit at or
   * before it that changed that source, since a push that changes none starts
   * no build; and the change to that source before that one */
  build: (sha: string) => Promise<Build>
  /** start main's build, and say what Builds answered */
  start: () => Promise<string>
  /** deploy the commit using the production deploy command */
  direct: (sha: string) => Promise<void>
  /** the source tree and its linked files at a commit */
  tree: (sha: string, to: Release) => Promise<string | undefined>
  /** push an app's files as a commit holds them, and say what was done */
  release: (sha: string, to: Release, previous?: string) => Promise<string[]>
  now: () => number
  /** the pause between looks, cut short by shutdown */
  wait: (ms: number, signal: AbortSignal) => Promise<void>
}

type Report = NonNullable<Host['report']>

let SHA = /^[0-9a-f]{40}\b/
let SHAS = /^[0-9a-f]{40}$/gm
let NO_CONNECTION =
  /^fatal: unable to access .+: (?:Could not resolve (?:host|proxy)|Failed to connect to|Connection timed out|Could not connect to server)\b/im

class OriginDNS extends Error {}

let originDown = (error: unknown) =>
  error instanceof OriginDNS ||
  (error instanceof GitFailure && error.command == 'ls-remote' &&
    error.result.code == 128 && NO_CONNECTION.test(error.result.err))

/** Wait for the system resolver before the first GitHub look. Each look
 * retries an unavailable resolver on the watch's existing outage schedule. */
let originReady = (
  git: (args: string[]) => Promise<string>,
  resolve: (host: string) => Promise<unknown> = lookup,
) => {
  let ready = false
  return async () => {
    if (ready) return
    let url = URL.parse(await git(['remote', 'get-url', 'origin']))
    if (url?.protocol == 'https:' || url?.protocol == 'http:') {
      let host = url.hostname.replace(/^\[|\]$/g, '')
      try {
        await resolve(host)
      } catch (cause) {
        let code = (cause as { code?: string } | undefined)?.code
        if (code != 'ENOTFOUND' && code != 'EAI_AGAIN') throw cause
        throw new OriginDNS(`waiting for DNS to resolve ${host}`, { cause })
      }
    }
    ready = true
  }
}

/** Read and retain origin's head, dating it from when the watch first saw it. */
export let mainHead = (
  git: (args: string[]) => Promise<string>,
  have: (sha: string) => Promise<void>,
  resolve?: (host: string) => Promise<unknown>,
): Doors['main'] => {
  let ready = originReady(git, resolve)
  let shown = firstShown()
  return async () => {
    await ready()
    let sha = SHA.exec(await git(['ls-remote', 'origin', 'refs/heads/main']))
      ?.[0]
    if (!sha) throw new Error('origin has no main')
    await have(sha)
    return shown(sha)
  }
}

/** The check run Workers Builds keeps on a commit it builds for `yak`. */
let CHECK = 'Workers Builds: yak'

/** The page a visitor lands on, asked `TRIES` times `APART` before it counts
 * as not answering: a deploy leaves it cold for seconds (on 2026-10-28 probes
 * timed out at 5 s, then answered in 2.6 s and 0.04 s). */
let SITE = 'https://yaks.app/'
let TRIES = 3
let APART = 10_000

/** yaks.app's home page, asked once: nothing when it answers 200, else why
 * not. Shutdown cutting the ask off is no answer. */
let home = async (go: typeof fetch, stopping: AbortSignal) => {
  try {
    let r = await go(SITE, {
      redirect: 'manual',
      signal: AbortSignal.any([stopping, AbortSignal.timeout(10_000)]),
    })
    await r.body?.cancel()
    return r.status == 200 ? undefined : `HTTP ${r.status}`
  } catch (error) {
    if (stopping.aborted) throw new Interrupted('shut down', 'signal')
    return error instanceof Error ? error.message : String(error)
  }
}

/** The box's doors: origin and this checkout's git, wrangler, the hook, and
 * the host's yaks.app sign-in as the admin. */
export let box = (
  options: Options,
  stopping: AbortSignal,
  host: Pick<Host, 'graph' | 'vault' | 'config'>,
  dir = checkout,
  go: typeof fetch = fetch,
): Doors => {
  let run = (args: string[]) => needGit(dir, args, stopping)
  let blob = async (spec: string) => {
    let r = await output('git', {
      cwd: dir,
      args: ['cat-file', 'blob', spec],
      stdout: 'piped',
      stderr: 'piped',
    }, stopping)
    if (!r.success) {
      throw new Error(`git cat-file blob ${spec} exited ${r.code}`)
    }
    return r.stdout
  }
  let wrangled = async (args: string[]) =>
    JSON.parse(await wrangler(dir, [...args, '--json'], stopping))
  // A commit this checkout lacks comes with its trees, never its blobs.
  let have = async (sha: string) => {
    if ((await git(dir, ['cat-file', '-e', `${sha}^{commit}`], stopping)).ok) {
      return
    }
    await run([
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--filter=blob:none',
      'origin',
      sha,
    ])
  }
  return {
    main: mainHead(run, have),
    kernel: async () => (await gateway(stopping, go)).kernel,
    live: async () => {
      let [raw, observed] = await Promise.all([
        wrangled(['deployments', 'list']),
        gateway(stopping, go),
      ])
      let rows = rowsIn<Deployment>(raw, 'deployments')
      let promoted = serving(rows)
      if (!promoted) throw new Error('yak has no deployment')
      // Honor an operator's rollback as soon as Cloudflare records it. For
      // deploys, wait for the front Worker to serve the promoted kernel.
      let now = promoted.rollback || observed.kernel == promoted.version
        ? promoted
        : serving(
          rows.filter(({ versions }) =>
            versions.length == 1 && versions[0].version_id == observed.kernel
          ),
        ) ?? { version: observed.kernel, sha: undefined, at: promoted.at }
      let sha = now.sha
      if (!sha) {
        let raw = await wrangled(['versions', 'view', now.version])
        let version: Version = raw.result ?? raw
        let source = sourceOf(
          version,
          copied(version)
            ? rowsIn<Version>(await wrangled(['versions', 'list']), 'versions')
            : [],
        )
        sha = shaIn(source?.annotations?.['workers/message'])
      }
      if (!sha) {
        throw new Error(`yak serves ${now.version}, which names no commit`)
      }
      return {
        sha,
        version: now.version,
        at: Date.parse(now.at),
        rollback: promoted.rollback,
        debuts: debuts(rows).map((d) => ({ ...d, at: Date.parse(d.at) })),
      }
    },
    said: async (version) => {
      let raw = await wrangled(['versions', 'view', version])
      return (raw.result ?? raw).annotations?.['workers/message']
    },
    answers: async () => {
      for (let tries = 1;; tries++) {
        let problem = await home(go, stopping)
        if (!problem || tries == TRIES) return problem
        await sleep(APART, stopping)
      }
    },
    same: async (a, b) => {
      await have(a)
      await have(b)
      let r = await git(
        dir,
        ['diff', '--quiet', a, b, '--', ...WATCHED],
        stopping,
      )
      if (r.code != 0 && r.code != 1) {
        throw new Error(`git diff exited ${r.code}: ${r.err.trim()}`)
      }
      return r.code == 0
    },
    descends: async (a, b) => {
      await have(a)
      await have(b)
      let r = await git(dir, ['merge-base', '--is-ancestor', a, b], stopping)
      if (r.code != 0 && r.code != 1) {
        throw new Error(`git merge-base exited ${r.code}: ${r.err.trim()}`)
      }
      return r.code == 0
    },
    build: async (sha) => {
      let [built = sha, prior] =
        (await run(['rev-list', '-2', sha, '--', ...WATCHED])).match(SHAS) ??
          []
      let runs =
        `repos/{owner}/{repo}/commits/${built}/check-runs?check_name=` +
        encodeURIComponent(CHECK)
      let check = await command(
        dir,
        'gh',
        [
          'api',
          runs,
          '--jq',
          '.check_runs[0] | {status, conclusion, completed_at}',
        ],
        stopping,
      )
      return { ...ran(JSON.parse(check)), prior }
    },
    start: async () => {
      let hook = options.hook
      if (!hook) return 'no deploy hook is configured, so none was started'
      try {
        let r = await go(hook, {
          method: 'POST',
          signal: AbortSignal.any([stopping, AbortSignal.timeout(20_000)]),
        })
        return hooked(r.status, await r.json().catch(() => null)).said
      } catch {
        if (stopping.aborted) throw new Interrupted('shut down', 'signal')
        // A transport error can carry the hook's URL, which is its credential.
        return 'the deploy hook could not be reached'
      }
    },
    direct: (sha) => directDeploy(dir, sha, stopping),
    tree: async (sha, to) => {
      let tree = await run([
        'ls-tree',
        '--full-tree',
        sha,
        '--',
        to.dir,
        ...to.links ?? [],
      ])
      return tree.split('\n').some((line) => line.endsWith(`\t${to.dir}`))
        ? tree
        : undefined
    },
    release: async (sha, to, previous) => {
      let at = await account(host)(to.as ?? ADMIN)
      let [{ files, source }, message] = await Promise.all([
        filesAt(run, blobs(dir, stopping), sha, to.dir),
        releaseMessage(run, sha, [to.dir, ...to.links ?? []], previous),
      ])
      if (!message?.trim()) throw new Error(`Git ${sha}: ${RELEASE_MESSAGE}`)
      let key = JSON.stringify([zone(), at.address, 'main', to.space, to.app])
      return await push(rpc(at.bearer), files, to, {
        ...await versions(homeOf(host.config.db), key),
        message,
        make: making,
        review: false,
        keep: to.keep,
        sent: sentTexts(homeOf(host.config.db)),
        checkout: {
          earlier: (path) =>
            fileHistory(
              (args) => git(dir, args, stopping),
              path,
              source(path),
              sha,
            ),
          // What the app holds and git does not lands on main before the
          // release, so the next push carries it from git.
          write: async (carried) => {
            let writer = `deploy catch-up for ${to.space}/${to.app}`
            let sources = carried.map((f) => ({ ...f, path: source(f.path) }))
            let paths = [...new Set(sources.map((f) => f.path))]
            let inputs = [
              ...new Set([
                ...paths,
                ...carried.map((f) => `${to.dir}/${f.path}`),
              ]),
            ]
            let landed = await onMain(dir, `carry-${to.app}`, {
              run: (args, cwd) => git(cwd, args, stopping),
              out: () => {},
              note: (line) => console.log(`@yaks/admin — ${line}`),
              writer,
              formatCommit:
                `${to.space}/${to.app}: format carried files for release`,
            }, async (tree, need) => {
              await writeCarried(tree, sources)
              await commitCarried(
                tree,
                need,
                paths,
                carrying(to, carried, writer),
              )
              return []
            }, async (base, need) => {
              let changed = await need(dir, [
                '--literal-pathspecs',
                'diff',
                '--name-only',
                sha,
                base,
                '--',
                ...inputs,
              ])
              if (changed) {
                throw new ReleaseSourceMoved(
                  `${writer}: Git moved while merging these files:\n${changed}`,
                )
              }
            })
            console.log(
              `@yaks/admin — landed ${to.space}/${to.app}'s platform ` +
                `changes as ${landed.slice(0, 8)}`,
            )
            return await Promise.all(carried.map(async ({ path }) => ({
              path,
              content: new TextDecoder('utf-8', { ignoreBOM: true }).decode(
                await blob(`${landed}:${source(path)}`),
              ),
            })))
          },
        },
      })
    },
    now: Date.now,
    wait: sleep,
  }
}

let time = (c?: Comp) => c?.at ? Date.parse(String(c.at)) : undefined

/** One look at main: the head it found and what it did about it. A head
 * already `settled` (live, held or given up on) is passed over unread. */
export let pass = async (
  g: Graph,
  doors: Doors,
  report: Report,
  { late = LATE, bound = BOUND }: Pick<Options, 'late' | 'bound'> = {},
  settled?: string,
  tip?: { sha: string; at: number },
): Promise<{ sha: string; step: Step }> => {
  tip ??= await doors.main()
  if (tip.sha == settled) return { sha: tip.sha, step: 'done' }
  let [row] = await g.get([tip.sha])
  let mark = row?.rebuilt as Comp | undefined
  let head: Head = {
    ...tip,
    rebuilt: time(mark),
    answer: typeof mark?.said == 'string' ? mark.said : undefined,
    attempts: typeof mark?.attempts == 'number' ? mark.attempts : undefined,
    failed: !!row?.failed,
  }
  let next = step(head, doors.now(), undefined, late, bound)
  if (next != 'look') return { sha: tip.sha, step: next }
  let { debuts: shown, ...served } = await doors.live()
  let live: Live = {
    ...served,
    has: served.sha == tip.sha || await doors.same(served.sha, tip.sha),
  }
  if (!live.has) head = { ...head, ...await doors.build(tip.sha) }
  next = step(head, doors.now(), live, late, bound)
  let context = (fault: string, answer: string) => ({
    fault: `${fault}:yak`,
    commit: tip.sha,
    tags: { worker: 'yak', live: live.sha, builds: answer },
  })
  if (next == 'rebuild' || next == 'direct') {
    let attempts = refused(head.answer) || !head.answer
      ? (head.attempts ?? (head.answer ? 1 : 0)) + 1
      : 1
    let at = iso(doors.now())
    try {
      await g.apply([{
        entity: { eid: tip.sha },
        $was: { rebuilt: { '': token(mark) } },
        rebuilt: {
          at,
          attempts,
          said: next == 'direct'
            ? head.answer ?? 'the deploy hook did not return an answer'
            : null,
        },
        ...(head.failed ? { failed: null } : {}),
      }], { trusted: true })
    } catch (error) {
      // Another look took this ask.
      if (error instanceof Stale) return { sha: tip.sha, step: 'wait' }
      throw error
    }
    if (next == 'direct') {
      let answer = head.answer ?? 'no hook answer'
      if (head.attempts == HOOK_ATTEMPTS) {
        await report(hookStuck(head, live), context('deploy stuck', answer))
      }
      try {
        await doors.direct(tip.sha)
      } catch (error) {
        if (error instanceof Interrupted) throw error
        await report(error, context('deploy direct', answer))
      }
    } else {
      let answer = await doors.start()
      await g.apply([{
        entity: { eid: tip.sha },
        $was: { rebuilt: { at: token(at), attempts: token(attempts) } },
        rebuilt: { said: answer },
      }])
      // One push Builds dropped is Cloudflare's, and this start recovers it.
      let [before] = head.prior ? await g.get([head.prior], ['rebuilt']) : []
      let said = (before?.rebuilt as Comp | undefined)?.said
      if (ours(head, answer, typeof said == 'string' ? said : undefined)) {
        await report(
          missed(head, live, answer, late),
          context('deploy missed', answer),
        )
      }
    }
  }
  if (next == 'fail') {
    let answer = String(mark?.said ?? 'unsaid')
    let error = stuck(head, live, answer, bound)
    await g.apply([{
      entity: { eid: tip.sha },
      failed: { reason: error.message },
    }])
    await report(error, context('deploy stuck', answer))
  }
  let fresh = await untimed(
    g,
    shown.filter((d) => d.sha != tip.sha || d.sha == live.sha),
  )
  let timed = await measure(g, doors, fresh)
  let slower = timed.length ? slow(await latest(g)) : undefined
  if (slower) {
    await report(slower, {
      fault: 'deploy slow:yak',
      commit: timed.at(-1)!.sha,
      tags: { worker: 'yak' },
    })
  }
  // The head's own deploy, first seen: not a push that changed no Worker
  // source, nor a look after the head was settled.
  if (fresh.some((d) => d.sha == tip.sha)) {
    let problem = await doors.answers()
    if (problem) {
      await report(down(tip.sha, problem), {
        fault: 'deploy down:yak',
        commit: tip.sha,
        tags: { worker: 'yak', live: live.sha },
      })
    }
  }
  return { sha: tip.sha, step: next }
}

let iso = (ms: number) => new Date(ms).toISOString()

/** The deploys a look shows that have no `deployed` yet. */
let untimed = async (g: Graph, shown: Debut[]): Promise<Debut[]> => {
  if (!shown.length) return []
  let had = new Set(
    (await g.get(shown.map((d) => d.sha), ['deployed']))
      .filter((row) => row.deployed).map((row) => row.entity.eid),
  )
  return shown.filter((d) => !had.has(d.sha))
}

/** Times each deploy, oldest first, and answers the ones it timed. A version
 * that does not say when its deploy began, or says after it went live, is
 * left untimed, and so is one made for another commit: a commit that changed
 * nothing the kernel runs is deployed as the version already serving
 * (workers/yak/wrangler.ts `kernelStep`), which says when that one began. */
let measure = async (
  g: Graph,
  doors: Doors,
  fresh: Debut[],
): Promise<Deployed[]> => {
  let timed: Deployed[] = []
  for (let { sha, at, version } of fresh) {
    let said = await doors.said(version)
    let began = shaIn(said) == sha ? beganIn(said) : undefined
    if (began != null && began <= at) timed.push({ sha, began, live: at })
  }
  if (timed.length) {
    await g.apply(timed.map((d) => ({
      entity: { eid: d.sha },
      deployed: { began: iso(d.began), live: iso(d.live) },
    })))
  }
  return timed
}

/** main's latest timed deploys, the window `slow` judges. */
let latest = async (g: Graph): Promise<Deployed[]> =>
  (await g.read(line`.deployed .order=-deployed.live .limit=${WINDOW}`))
    .map((row) => {
      let d = row.deployed as Comp
      return {
        sha: row.entity.eid,
        began: Date.parse(String(d.began)),
        live: Date.parse(String(d.live)),
      }
    })

let SETTLED: Step[] = ['live', 'held', 'done']

/** Watch main and Cloudflare usage until shutdown. An already aborted
 * signal runs each look once for a one-shot command. */
export let service = async (
  host: Pick<Host, 'graph' | 'vault' | 'config' | 'report'>,
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
  doors: Doors = box(options, signal, host),
  usage: Usage = analytics(options),
): Promise<void> => {
  let report: Report = async (error, context) => {
    try {
      if (host.report) await host.report(error, context)
      else console.error('@yaks/admin —', error)
    } catch { /* a report that fails cannot stop the next look */ }
  }
  let checks = {
    activity: usage?.activity,
    trash: usage?.tail && { trashed: trashTimes(host), read: usage.tail },
  }
  await Promise.all([
    catchUp(host.graph, options, signal, doors, report),
    watch(usage?.hour, hourly(checks), signal, doors, report),
    watch(usage?.burst, rapid(checks.activity), signal, doors, report),
  ])
}

let catchUp = async (
  g: Graph,
  options: Options,
  signal: AbortSignal,
  doors: Doors,
  report: Report,
) => {
  let settled: string | undefined
  let live: string | undefined
  // Since the last look that reached origin: when the first that did not
  // began, and whether that outage has been reported. A failure other than
  // origin's silence is reported once until a look succeeds again.
  let failing = false
  let down: number | undefined, told = false
  let released = releases(doors, report, RELEASED)
  // An app's page imports what the Worker serves (`./api/client.js`, the
  // compiler's catalog), so an app is released from a commit whose Worker
  // source is live: main's head where it changed none since the commit known
  // live, else that commit until the head goes live. What is live is learned
  // at every look the head's source is not, never only once a head is late:
  // a main that moves faster than LATE would otherwise release nothing. The
  // version yaks.app answers with is one HTTP read; wrangler is asked which
  // commit it is only when it changes. A rollback, or a front still serving
  // an older deploy, never moves the release source back.
  let version: string | undefined
  let learn = async () => {
    let now = await doors.kernel()
    if (now == version) return
    let served = await doors.live()
    version = served.version
    if (served.rollback || served.sha == live) return
    if (!live || await doors.descends(live, served.sha)) live = served.sha
  }
  let has = async (tip: string) =>
    !!live && (live == tip || await doors.same(live, tip))
  let ready = async (tip: string) => {
    if (!await has(tip)) await learn()
    return await has(tip) ? tip : live
  }
  for (;;) {
    let at = doors.now()
    try {
      let tip = await doors.main()
      down = undefined
      told = false
      let sha = await ready(tip.sha)
      if (sha) await released(sha)
      let done = await pass(g, doors, report, options, settled, tip)
      if (SETTLED.includes(done.step)) settled = done.sha
      if (done.step == 'live' && live != done.sha) {
        live = done.sha
        await released(live)
      }
      failing = false
    } catch (error) {
      // Startup DNS and Git's connection failures share the outage timer.
      if (originDown(error)) {
        down ??= at
        if (doors.now() - down < OUTAGE) {
          console.warn(`@yaks/admin — deploy catch-up: ${String(error)}`)
        } else if (!told) {
          told = true
          let since = new Date(down).toISOString()
          await report(
            Error(`origin has not answered since ${since}`, { cause: error }),
            { tags: { duty: 'deploy catch-up' } },
          )
        }
      } else if (!(error instanceof Interrupted)) {
        down = undefined
        told = false
        if (!failing) {
          await report(error, { tags: { duty: 'deploy catch-up' } })
        }
        failing = true
      }
    }
    if (signal.aborted) return
    await doors.wait(options.every ?? EVERY, signal)
    if (signal.aborted) return
  }
}

/** Releases each target from the given commit when its source changes.
 * A superseded release waits for a newer eligible commit. Other failures
 * are retried at the next look and reported once per source. */
export let releases = (
  doors: Pick<Doors, 'tree' | 'release'>,
  report: Report,
  targets: Release[],
) => {
  let done = new Map<Release, { sha: string; tree?: string }>()
  let superseded = new Map<Release, string>()
  let told = new Map<Release, string>()
  return async (sha: string) => {
    for (let to of targets) {
      let last = done.get(to)
      if (last?.sha == sha || superseded.get(to) == sha) continue
      let tree: string | undefined
      try {
        tree = await doors.tree(sha, to)
        if (tree && tree != last?.tree) {
          let said = await doors.release(
            sha,
            to,
            last?.tree ? last.sha : undefined,
          )
          console.log(
            `@yaks/admin — pushed ${to.space}/${to.app} at ${
              sha.slice(0, 8)
            }: ${said.join('; ')}`,
          )
        }
        done.set(to, { sha, tree })
        superseded.delete(to)
        told.delete(to)
      } catch (error) {
        if (error instanceof Interrupted) throw error
        if (error instanceof ReleaseSourceMoved) {
          superseded.set(to, sha)
          continue
        }
        let source = tree ?? sha
        if (told.get(to) == source) continue
        told.set(to, source)
        await report(error, {
          fault: `release:${to.space}/${to.app}`,
          commit: sha,
          tags: { app: to.app, space: to.space },
        })
      }
    }
  }
}

type ReadUsage = (since: number) => Promise<Answer | undefined>
export type Usage =
  | {
    hour: ReadUsage
    burst?: ReadUsage
    tail?: ReadTail
    activity?: ReadActivity
  }
  | undefined

/** Cloudflare's analytics, with the token read each time it is asked. */
export let analytics = (options: Options): Usage => {
  let account = options.account
  if (!account) return undefined
  let read = async (query: string, vars: Record<string, string>) => {
    let token = options.analytics
    if (!token) return undefined
    let data = answered(
      await ask<Answer>({ CF_ANALYTICS_TOKEN: token }, query, vars),
    )
    if (!data) throw new Error('analytics answered no data')
    return data
  }
  return {
    hour: (since) => read(QUERY, variables(account, since)),
    burst: (since) => read(BURST_QUERY, burstVariables(account, since)),
    tail: readTail(account, () => options.analytics),
    activity: (id, since, until) =>
      read(ACTIVITY, {
        account,
        ...id,
        since: new Date(since).toISOString(),
        until: new Date(until).toISOString(),
      }),
  }
}

/** How long after an hour ends its analytics are read: Cloudflare's datasets
 * hold an hour within minutes of its end. */
export let SETTLE = 10 * 60_000
let BURST_SETTLE = 2 * MINUTE

/** How long Cloudflare's analytics may go unanswered before reporting an
 * outage. The five-minute rate-limit window and the retries within each
 * look can account for shorter interruptions. */
export let OUTAGE = 10 * EVERY

type UsageChecks = { activity?: ReadActivity; trash?: TrashUsage }

/** One look at an hour's usage: every jump it finds, reported, or none
 * without a token to look with. */
export let look = async (
  usage: ReadUsage,
  report: Report,
  hour: number,
  { activity, trash }: UsageChecks = {},
) => {
  let answer = await usage(hour)
  if (!answer) return []
  let { series, who } = readings(answer)
  let found = candidates(series, hour)
  let quiet = trash &&
    await quietTails(
      found,
      who,
      hour,
      trash,
      (error) => report(error, { tags: { duty: 'usage trash check' } }),
    )
  let alerts = []
  let until = hour + HOUR
  let sample = activity && activityFor(activity, hour, until)
  for (let jump of found) {
    if (quiet?.has(jump)) continue
    let owner = who.get(jump.subject)
    let { namespace, object } = owner?.tags ?? {}
    let { error, context } = jumped(jump, owner)
    if (namespace && object) {
      if (!sample) continue
      let evidence = runaway(
        await sample({ namespace, object }),
        jump.metric,
        hour,
        until,
        jump.costly,
      )
      if (!evidence) continue
      Object.assign(context.tags, { evidence })
    }
    await report(error, context)
    alerts.push(jump)
  }
  return alerts
}

let lookBurst = async (
  usage: ReadUsage,
  report: Report,
  since: number,
  activity?: ReadActivity,
) => {
  let answer = await usage(since)
  if (!answer || !activity) return
  let until = since + BURST
  let sample = activityFor(activity, since, until)
  for (let { error, context, who, metric, costly } of bursts(answer, since)) {
    let { namespace, object } = who.tags
    let evidence = runaway(
      await sample({ namespace, object }),
      metric,
      since,
      until,
      costly,
    )
    if (!evidence) continue
    Object.assign(context.tags, { evidence })
    await report(error, context)
  }
}

type Schedule = {
  since: (now: number) => number
  every: number
  look: (usage: ReadUsage, report: Report, since: number) => Promise<unknown>
}

let hourly = (checks: UsageChecks): Schedule => ({
  since: (now) => Math.floor((now - SETTLE) / HOUR) * HOUR - HOUR,
  every: 5 * EVERY,
  look: (usage, report, since) => look(usage, report, since, checks),
})
let rapid = (activity?: ReadActivity): Schedule => ({
  since: (now) => Math.floor((now - BURST_SETTLE) / MINUTE) * MINUTE - BURST,
  every: MINUTE,
  look: (usage, report, since) => lookBurst(usage, report, since, activity),
})

let watch = async (
  usage: ReadUsage | undefined,
  schedule: Schedule,
  signal: AbortSignal,
  doors: Pick<Doors, 'now' | 'wait'>,
  report: Report,
) => {
  if (!usage) return
  // Since the last look that succeeded: when the first that failed began, and
  // whether the failing has been reported.
  let done = -Infinity, down: number | undefined, told = false
  for (;;) {
    let since = schedule.since(doors.now())
    if (since > done) {
      let at = doors.now()
      try {
        await schedule.look(usage, report, since)
        done = since
        down = undefined
        told = false
      } catch (error) {
        // A failure is reported once until a look succeeds again.
        // Cloudflare's own failures through every retry (`Unavailable`)
        // are logged until the outage lasts OUTAGE. Other failures are
        // reported at once.
        down ??= at
        let outage = error instanceof Unavailable
        if (outage && doors.now() - down < OUTAGE) {
          console.warn(`@yaks/admin — usage watch: ${String(error)}`)
        } else if (!told) {
          told = true
          let since = new Date(down).toISOString()
          await report(
            outage
              ? Error(
                `Cloudflare's analytics has not answered since ${since}`,
                {
                  cause: error,
                },
              )
              : error,
            { tags: { duty: 'usage watch' } },
          )
        }
      }
    }
    if (signal.aborted) return
    await doors.wait(schedule.every, signal)
    if (signal.aborted) return
  }
}
