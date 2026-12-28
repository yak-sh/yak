import { trash } from '@yaks/process/trash'
import type { Work } from '@yaks/model/route'
import * as disk from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { type Clock, system as systemClock } from '@yaks/fp'
// A managed session: the provider run as a detached command, its stdout read
// back into the graph as the transcript.
//
// Three facts hold it up, and two of them belong to other packages.
//
// 1. The child outlives US. @yaks/process owns that: a launcher that exits
//    immediately, a wrapper in a session of its own beyond the server's
//    service manager, a pidfile, and a file holding the exit code — enough
//    to pick the run back up later. The `process` component is stored on the
//    session's own entity: one entity, one run at a time. Nothing here reaps
//    child processes. Its `watcher` is the process that took the session for
//    the run and reads it; once that one is over or leaving, the duty takes
//    the run up, and starts again a run it never launched (`takeUp`), so a
//    restart that lands while a run starts costs a moment, not the run.
// 2. The file is the log. The child's stdout is written to @yaks/process's
//    `<eid>.out` by the wrapper, and survives every restart of the server. The
//    graph stores the transcript read out of it by @yaks/session's importer,
//    the same one that reads an interactive harness's own transcript file:
//    each entry records the file and the line it came from, and the log how
//    many of its lines have been read, which is where a resume begins.
// 3. The request is an entry. A session asks for a provider, a model and an
//    effort through the `using` component on its first entry, and the text next
//    to it is the instruction. There is no HTTP endpoint that launches an agent
//    and no `launch` property: the transaction that writes that entry is the
//    request, and ./effects.ts is what answers it. A request written after a
//    run ended starts the next run on the provider's own thread, given what
//    was said since; so does one written while it ran, as it ends.
//
// A run that ends cleanly while the task it holds waits on a dependency is
// parked there (@yaks/session `waits`): it keeps its claim, its checkout and
// its log, and the dependency finishing asks for its next run
// (`session_wake`), as does one that finished while it ran (`rouse`, as it
// ends).
//
// A run starts with its selected persona, or else the common persona of the
// work it holds a claim on, which for a sub-project's task is its own and each
// one above it (@yaks/persona `owed`). It goes through the provider's
// instruction flag, unless the instruction file the provider reads there
// already says it: a run's own worktree has the repository's AGENTS.md link but
// not the ignored directory it points into. What it was given is snapshotted into its
// transcript as an instruction entry (@yaks/context), the same record a
// session the harness opens carries.
//
// Killing a run means writing a `stop` component on the session's own entity,
// next to its `process` — the same component @yaks/process reads next to a
// `service` row. A `stop` on an entry means something else: the end of a
// transcript. The two never conflict, because one is written on a session and
// the other on an entry.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { guarded, token } from '@yaks/graph/guard'
import { enqueue, sleep } from '@yaks/effects'
import type { Room } from '@yaks/machine/room'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import {
  accounted,
  CLAIM,
  cleanEnd,
  codexRollout,
  latestRequest,
  parked,
  planWait,
  type Reader,
  receiptOf,
  reported,
  requested,
  rouse,
  saidOf,
  seqOf,
  SESSION,
  sessionEnv,
  textOf,
  told as everything,
  unanswered,
  unwait,
  waitsOnPlans,
} from '@yaks/session'
import { pull, recount, type Tail, tail } from '@yaks/session/tail'
import {
  home as signedIn,
  moveThread,
  rollouts,
  transcriptsOf,
} from '@yaks/session/files'
import {
  accountEid,
  accountHome,
  exhausted,
  limitRows,
  rateReadings,
  resetSaid,
  signingIn,
} from '@yaks/model'
import { cached } from '@yaks/session/usage'
import { codexRequests, kept } from '@yaks/session/service'
import {
  clean,
  EXIT,
  type Exit,
  gone,
  launch,
  paths,
  PROCESS,
  type Process,
  type Run,
  selfEid,
  signal,
  store,
  watch,
} from '@yaks/process'
import { retained } from '@yaks/git/workspace'
import {
  createWorktree,
  discover,
  inUse,
  keepSpare,
  locate,
  processPaths,
  reclaim,
} from '@yaks/git/host'
import { owed } from '@yaks/persona'
import { promptEntry, snapshot } from '@yaks/context'
import { type Adapter, adapters as known } from './adapters.ts'
import {
  type Account,
  assigning,
  best,
  offered,
  offeredTo,
  PLAN_SPENT,
  PlanSpent,
  roomAt,
  spentPlan,
  tokenOf,
} from '@yaks/session/accounts'
import { continuing, conversation } from './brief.ts'
import { complete } from './completion.ts'
import { cliSubscription } from './subscription.ts'
import {
  type Asked,
  asked,
  carry,
  going,
  graded,
  launchedJob,
  proc,
} from './asked.ts'

export { type Account, offeredTo } from '@yaks/session/accounts'
export { type Asked, asked, carry, requestOf, spelling } from './asked.ts'

/** How a spawn runs, all optional. */
export type Opts = {
  /** the providers that are commands, by name (default the package's table) */
  adapters?: Record<string, Adapter>
  /** where the child runs (default this process's own cwd) — and, with
   * `worktrees`, the checkout each run's own is cut from */
  cwd?: string
  /** where each run gets a checkout of its own: `<worktrees>/<session>` on
   * branch `session-<session>`, cut from main and taken back when the
   * run ends unless it holds work, so two runs never write in one worktree
   * and no run writes in its launcher's */
  worktrees?: string
  /** the child's whole environment (default the server's own, since a
   * provider's subscription credentials are found through `HOME` and its CLI
   * through `PATH`) */
  env?: Record<string, string>
  /** the value of a connection's key, which reads the long-lived token of the
   * account a run signs in with (`account{token}`); without it a run signs in
   * with the login its CLI keeps */
  reveal?: (connection: string) => Promise<string | undefined>
  /** where @yaks/process keeps its files (default its own rule) */
  dir?: string
  /** how often the log and the ending are read (ms, default 250) */
  poll?: number
  /** how long the wrapper has to report in (ms, @yaks/process default) */
  birth?: number
  /** how long a stopped run has after TERM before KILL (ms, default 10_000) */
  grace?: number
  /** the MCP servers each run is connected to, by name to URL, each told the
   * run's session in `x-via` so the server stamps its writes with the
   * session's actor (./adapters.ts `Job.mcp`) */
  mcp?: Record<string, string>
  /** the MCP servers of a provider's own configuration its runs go without,
   * by the provider's name and then the names that provider lists them under
   * (./adapters.ts `Job.without`) */
  without?: Record<string, string[]>
  /** how a command is started (default @yaks/process `launch`): the one
   * place a run touches the machine's processes, so a host that starts them
   * another way, or a test that starts none, lends its own */
  launch?: typeof launch
  /** A queued start's available room or a caller's own admission decision.
   * By default the managed slice and recent launches bound available room. */
  admit?: () => Promise<Room | boolean>
  /** Read memory available to managed runs before applying reservations. */
  room?: () => Promise<Room>
  /** the clock for account limit resets and weekly pace (default system time) */
  clock?: Clock
  /** the Claude usage cache directory */
  usage?: string
  /** how often a running run's plan readings are looked at (ms, default
   * 10_000): one whose account has used up a window is cut off ({@link endAtLimit}) */
  capped?: number
  /** mint an entry's eid (default a uuid) */
  mint?: () => string
  /** where a failure that has nobody to throw at goes: the host's tracker
   * (@yaks/cli `Host.report`), else the console */
  report?: Report
  /** leave each run a {@link start} launches to the duty (./service.ts), which
   * records its ending and reads its log: what an effect does, since its own
   * run is over once the process is recorded (default false) */
  handed?: boolean
  /** the host shutting down (@yaks/cli `Host.stopping`): a run's log is read
   * until the run is over or this aborts, so a tail never polls a graph that
   * has closed (default never) */
  signal?: AbortSignal
  /** where work a run leaves going past the call that began it is handed (its
   * log's reader, a kill, a spare checkout being cut), so a host that closes
   * waits it out while its graph is open ({@link detached}); default let go */
  detach?: (work: Promise<unknown>) => void
}

/** Where a failure is told, with what it happened to (@yaks/tracker
 * `Context`). */
export type Report = (
  err: unknown,
  context?: {
    tags?: Record<string, string>
    during?: { session?: string }
  },
) => unknown

let told = (o: Opts): Report =>
  o.report ?? ((err, context) => console.error(err, context ?? ''))

// Work left going past the call that began it: told where it fails, and handed
// to whatever waits it out.
let loose = (o: Opts, work: Promise<unknown>): void => {
  let caught = work.catch(told(o))
  o.detach?.(caught)
}

/**
 * An {@link Opts.detach} whose release, handed to `defer` (@yaks/host
 * `Host.defer`), waits out all the work given to it, including work that
 * work starts as it finishes. A host defers it, so no reader of a run is
 * still reading when the host's graph closes.
 *
 * ```ts
 * import { detached } from '@yaks/spawn'
 *
 * let releases: (() => Promise<void>)[] = []
 * let detach = detached((release) => void releases.push(release))
 * detach(Promise.resolve())
 * await releases[0]()
 * ```
 */
export let detached = (
  defer: (release: () => Promise<void>) => void,
): (work: Promise<unknown>) => void => {
  let going = new Set<Promise<unknown>>()
  defer(async () => {
    while (going.size) await Promise.allSettled(going)
  })
  return (work) => {
    going.add(work)
    let gone = () => void going.delete(work)
    work.then(gone, gone)
  }
}

// A failure that happened to a session's run, told where it is seen (M-37965).
// Its message keys the bug it is filed under, so what varies run to run, such
// as the line a killed run happened to print last, goes in its `cause`.
let failure = (
  o: Opts,
  session: string,
  step: string,
  message: string,
  cause?: string,
) =>
  void Promise.resolve(
    told(o)(new Error(message, cause ? { cause } : undefined), {
      tags: { package: '@yaks/spawn', step },
      during: { session },
    }),
  ).catch(() => {})

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let str = (v: unknown): string => v == null ? '' : String(v)

let one = async (
  g: Graph,
  eid: string,
  comps?: string[],
): Promise<Bundle | undefined> => (await g.get([eid], comps))[0]

// How a session's run stands: its process, how it exited, and whether it was
// asked to stop. Read alone wherever a run is watched: the rest a session
// wears (its computed status and cost) reads every entry of its transcript.
let ran = (g: Graph, session: string) =>
  one(g, session, [PROCESS, EXIT, 'stop'])

// A session taken for its next run that has not launched it: the row a take
// writes, before a launch gives it a pid and a command line.
let unlaunched = (row: Bundle | undefined): boolean => {
  let p = proc(row)
  return !!p && row![EXIT] == null && p.pid == null && p.command == null
}

/** How the process watching a run stands: this one (`self`); another that
 * still works the effects, whose tails go on (`reading`); one alive but
 * leaving, which gave that role up as its tails stopped (`leaving`,
 * @yaks/cli `retire`); or one that is over, or that nobody recorded
 * (`over`). */
export type Watcher = 'self' | 'reading' | 'leaving' | 'over'

export let watcherOf = async (
  g: Graph,
  row: Bundle | undefined,
): Promise<Watcher> => {
  let w = proc(row)?.watcher
  if (w == null) return 'over'
  let me = selfEid()
  if (w == me) return 'self'
  if (await gone(store(g), String(w), { me })) return 'over'
  let roles = proc((await g.get([String(w)], [PROCESS]))[0])?.roles
  return Array.isArray(roles) && !roles.includes('effects')
    ? 'leaving'
    : 'reading'
}

/**
 * The account a run signs in with: the one its request names while it is
 * offered and has room, else the offered account (`account{offered}`) of its
 * CLI's provider with the most room (@yaks/model `freest`), and none where its
 * CLI keeps no account or its provider offers none. A session resumed on an
 * account whose plan is spent so goes on in another with room, its thread
 * moved there ({@link start}). Where none has room, or a CLI that signs in
 * only with an offered account (`offeredOnly`) has none, nothing starts: that
 * is {@link PlanSpent}.
 *
 * ```ts
 * import { accountFor } from '@yaks/spawn'
 *
 * // let account = await accountFor(graph, adapters.claude, job)
 * ```
 */
export let accountFor = async (
  g: Graph,
  adapter: Adapter,
  job: Asked,
  now: number = systemClock.now(),
  usage?: string,
  login?: string,
): Promise<Account | undefined> => {
  if (!adapter.account || job.recorded && job.account) return job.account
  let readUsage = (g: Graph) => cached(g, usage)
  let named = job.account?.closed ? undefined : job.account
  let kept = named &&
    await best(g, await g.get([named.eid], ['account']), now, readUsage)
  if (named && !kept?.full) return named
  let chosen = await best(
    g,
    await offeredTo(g, adapter.account, now, login),
    now,
    readUsage,
  )
  if (chosen?.full && !job.recorded) throw new PlanSpent(spentPlan(chosen))
  let own = login &&
    comp(await one(g, accountEid(login), ['account']), 'account')
  let withdrawn = own &&
    (own.offered === false || Date.parse(String(own.expires)) <= now)
  if (!chosen && (adapter.offeredOnly || withdrawn)) {
    throw new PlanSpent(
      `No ${adapter.account} account is offered to runs, so ${job.session} ` +
        'starts nothing.',
    )
  }
  return chosen && { eid: chosen.eid, home: chosen.home }
}

let outOfPlan = async (
  g: Graph,
  session: string,
  error: PlanSpent,
  expected?: string,
) => {
  let request = await latestRequest(g, session)
  if (!request || expected && request.entity.eid != expected) return
  if (await answered(g, session, request)) return
  let row = await ran(g, session)
  if (going(row) || unlaunched(row) && await watcherOf(g, row) != 'over') {
    return
  }
  await g.apply([
    ...unlaunched(row) ? [{ entity: { eid: session }, [PROCESS]: null }] : [],
    {
      entity: { eid: derivedEid(`spawn spent ${request.entity.eid}`) },
      entry: { session },
      ask: { through: request.entity.eid },
      stop: {},
      failed: { reason: PLAN_SPENT },
      content: { body: error.message },
      output: { source: session },
    },
  ], { trusted: true })
  await complete(g, session, true)
}

// What a run its plan's limit ended is told as it carries on elsewhere.
const MOVED = "Your account's plan limit ended your last turn, and you now " +
  'run on another account. Carry on where you left off.'

// Prefer another account of the same CLI, then use Codex if Claude's plan
// has no room. Both selections become ordinary continuation requests.
let nextPlan = async (
  g: Graph,
  job: Asked,
  request: Bundle,
  o: Opts,
): Promise<Bundle | undefined> => {
  let adapter = adapterOf(job, o)
  let runner = adapter?.account
  if (job.recorded || !adapter || !runner) return
  let from = loginOf(adapter, job, o)
  let now = (o.clock ?? systemClock).now()
  let selected = comp(request, 'using')
  if (selected?.grade) {
    let { using } = await selectSubscription(
      g,
      selected,
      o,
      (eid) => !from || eid != accountEid(from),
    )
    return using && {
      entity: { eid: derivedEid(`spawn moving ${request.entity.eid}`) },
      entry: { session: job.session },
      using,
      content: { body: MOVED },
    }
  }
  let to = await offered(
    g,
    runner,
    now,
    (eid) => !from || eid != accountEid(from),
    (g) => cached(g, o.usage),
  )
  let using: Comp | false | undefined = to && !to.full
    ? { ...comp(request, 'using'), account: to.eid }
    : runner == 'claude' &&
      await codexPlan(g, job, o, now, comp(request, 'using')?.work as Work)
  if (!using) return
  return {
    entity: { eid: derivedEid(`spawn moving ${request.entity.eid}`) },
    entry: { session: job.session },
    using,
    content: {
      body: using.provider == comp(request, 'using')?.provider
        ? MOVED
        : "Claude's plan limit ended your last turn. Continue on Codex.",
    },
  }
}

let codexPlan = async (
  g: Graph,
  job: Asked,
  o: Opts,
  now: number,
  work?: Work,
) => {
  if (job.bare) return
  let provider = identityEid('provider', ['codex'])
  let row = await one(g, provider, ['provider', 'using'])
  let codex = (o.adapters ?? known).codex
  let served = comp(row, 'provider')
  if (
    !codex || served?.transport != 'process' || served.machine ||
    served.recorded
  ) return
  let login = loginOf(codex, { ...job, account: undefined }, o)
  let choice = await best(g, await offeredTo(g, 'codex', now, login), now)
  if (!choice || choice.full) return
  let grade = job.ask.to &&
    comp(await one(g, String(job.ask.to), ['model']), 'model')?.grade
  let model =
    (grade && (await graded(g, provider, String(grade), work))?.model) ||
    // Codex's own default may refuse security work, so that waits for Claude.
    (work == 'security' ? undefined : comp(row, 'using')?.model)
  if (typeof model == 'string') return { provider, model, account: choice.eid }
}

// How long a run cut off waits where nothing says when its plan resets.
const UNSAID = 60 * 60_000

// A run its plan's limit ended, with no other account to go on in, waits on
// budget (@yaks/session `planWait`) until an offered account has room again:
// when the plan readings say one does (`roomAt`), else when the limit's own
// words say it resets, else an hour on. Then its operator is knocked with the
// run, its task and what it was doing, and chooses whether it resumes. The
// session stays live meanwhile: a sweep that marked it over before the wait
// was written is undone.
let waitOnPlan = async (g: Graph, session: string, o: Opts): Promise<void> => {
  if (!waitsOnPlans(g)) return
  let job = await launchedJob(g, session)
  let adapter = adapterOf(job, o)
  let runner = adapter?.account
  if (!job || job.recorded || !adapter || !runner) return
  let from = loginOf(adapter, job, o)
  let now = (o.clock ?? systemClock).now()
  let end = await receiptOf(g, session)
  let ending = end && await one(g, end.entity.eid, ['content'])
  let limit = str(comp(ending, 'content')?.body)
  let read = await roomAt(g, runner, now, (g) => cached(g, o.usage))
  let at = read && Date.parse(read) > now
    ? read
    : resetSaid(limit, now) ?? new Date(now + UNSAID).toISOString()
  let name = human(g.vocab)
  let [row] = await g.get([session], [SESSION])
  let { tasks } = await reported(g, session)
  let worked = tasks.length ? await g.get(tasks, ['doc']) : []
  let said = await saidOf(g, session)
  let doing = said ? textOf(said) : ''
  let note = [
    `${name(row)}${
      worked.map((t) => ` on ${name(t)} (${str(comp(t, 'doc')?.title)})`)
        .join(',')
    } was cut off by its plan's limit, and no other account had room. ` +
    'An account has room now: resume it (session_send), rebrief it, or ' +
    'stop it.',
    limit && `Its ending: ${limit}`,
    doing && `What it was doing:\n\n${doing}`,
  ].filter(Boolean).join('\n\n')
  await g.apply([
    planWait(session, {
      at,
      ...from ? { account: accountEid(from) } : {},
      note,
    }),
    { entity: { eid: session }, [SESSION]: { ended: null } },
  ], { trusted: true, stamp: false })
}

// The environment a run starts in: the server's own, the adapter's
// variables, and the sign-in of the account it runs on, with that account's
// long-lived `token`. A token the server inherited never reaches a run.
let runEnv = (
  adapter: Adapter,
  job: Asked,
  o: Opts,
  token?: string,
): Record<string, string> => {
  let env = { ...o.env ?? system.env.toObject(), ...adapter.env }
  if (job.subscription) {
    for (let key in env) {
      if (
        /^(ANTHROPIC_|CLAUDE_CODE_(?:OAUTH_|USE_)|OPENAI_|CODEX_API_KEY$)/.test(
          key,
        )
      ) {
        delete env[key]
      }
    }
  }
  return adapter.account
    ? signingIn(adapter.account, job.account?.home, env, token)
    : env
}

let loginOf = (adapter: Adapter, job: Asked, o: Opts) => {
  let env = runEnv(adapter, job, o)
  return adapter.account &&
    signedIn(adapter.account, { get: (name) => env[name] })
}

// What a run used says which ask it answers the way a daemon's ask entry
// does, so whatever reads usage off `ask` rows (@yaks/session
// `transcriptUsage`) reads a run's too. A request the log names keeps its own
// id and model.
let answering = (read: Reader, ask: Comp): Reader => (e) => {
  let said = read(e)
  return {
    ...said,
    entries: said.entries.map((c) =>
      c.usage || c.stop && e.type == 'turn.completed'
        ? { ...c, ask: { ...ask, ...c.ask } }
        : c
    ),
  }
}

// The adapter a request is run and read by: the one its provider speaks.
let adapterOf = (job: Asked | null, o: Opts): Adapter | undefined =>
  job ? (o.adapters ?? known)[job.speaks] : undefined

// A reader whose plan limits are the job's provider's: a stream names its
// CLI's own plan, and the plan a run spends is its provider row's, so a
// provider that speaks another's CLI never moves that one's readings. A
// recording's readings (`provider.recorded`) are of no plan, and none is kept.
let metered = (read: Reader, job: Asked): Reader => (e) => {
  let { limits, ...said } = read(e)
  if (!limits || job.recorded) return said
  let { provider } = job
  return { ...said, limits: limits.map((l) => ({ ...l, provider })) }
}

// How a run's log reads: its usage answers `ask`, and the plan limits it
// reports are its provider's, of the account its CLI signs in with in the
// run's environment.
let reading = (
  adapter: Adapter,
  job: Asked,
  o: Opts,
  ask: Comp = job.ask,
): Reader => {
  let env = runEnv(adapter, job, o)
  let dir = adapter.account &&
    signedIn(adapter.account, { get: (name) => env[name] })
  return accounted(
    metered(answering(adapter.read, ask), job),
    dir ? accountEid(dir) : undefined,
  )
}

/**
 * Read a run's log into its transcript until the run is over.
 *
 * ```ts
 * import { adapters, follow } from '@yaks/spawn'
 *
 * // await follow(graph, session, adapters.claude.read)
 * ```
 *
 * It resumes where the transcript stands, so the same call serves a fresh
 * launch and a run adopted back after a restart; and it reads the ending
 * before the last bytes, so nothing written just before an exit is lost. A
 * pass that fails (a store that stayed locked past its busy timeout) is told,
 * and the next opens the tail again where the transcript stands: a failure
 * costs a pause, never the rest of the run. A run that a later one has taken
 * the session over from is left to the later one's reader.
 */
export let follow = async (
  g: Graph,
  session: string,
  read: Reader,
  o: Opts = {},
  run: Attempt = {},
): Promise<void> => {
  let poll = o.poll ?? 250
  let t: Tail | undefined = run.tail
  let looked = 0
  while (!o.signal?.aborted) {
    let wait = poll
    try {
      t ??= await tail(g, paths(session, o).out, { session })
      let row = await ran(g, session)
      let over = comp(row, EXIT) != null
      await pull(g, t, read, { final: over, report: told(o) })
      if (!over && Date.now() - looked >= (o.capped ?? CAPPED)) {
        looked = Date.now()
        let used = await usedUp(g, session, o)
        if (used) await endAtLimit(g, session, used, o)
      }
      if (over) {
        let now = await ran(g, session)
        let pid = (b?: Bundle) => comp(b, PROCESS)?.pid
        if (
          comp(now, EXIT) == null || pid(now) != pid(row) ||
          proc(now)?.request != proc(row)?.request
        ) return
        // A run handed to another process (this one leaving, at a restart) is
        // finished by its new watcher alone: two taking its checkout back at
        // once each pull files from under the other.
        let watcher = proc(now)?.watcher
        if (watcher != null && watcher != selfEid()) return
        await countCodex(g, session, o, run.through)
        let well = await finish(g, session, o, run.through)
        if (well != null) {
          let reboot = comp(now, EXIT)?.reason == 'reboot'
          await onward(g, session, o, well, reboot, now!).catch(told(o))
          return
        }
        wait = poll * 20
      }
    } catch (e) {
      told(o)(e)
      t = undefined
      wait = poll * 20
    }
    await sleep(wait, o.signal)
  }
}

const CAPPED = 10_000

type Used = { window: number; used: number; resets?: string; model?: string }

// The rollout file of each Codex thread a run is on, once found.
let rolloutOf = new Map<string, string>()

let rolloutPath = async (thread: string, dir: string) => {
  let key = `${dir}:${thread}`
  let path = rolloutOf.get(key) ??
    (await rollouts(transcriptsOf({ runner: 'codex', dir })))
      .find((f) => f.id == thread)?.path
  if (path && !path.endsWith('.zst')) rolloutOf.set(key, path)
  return path
}

// Read after the process closes its rollout, before the next attempt starts.
// The thread includes earlier attempts, so begin at this process's launch.
let countCodex = async (
  g: Graph,
  session: string,
  o: Opts,
  through?: string,
) => {
  let job = await launchedJob(g, session)
  if (job?.speaks != 'codex' || job.recorded) return
  let adapter = adapterOf(job, o)
  let dir = adapter && loginOf(adapter, job, o)
  let thread = comp((await g.get([session], [SESSION]))[0], SESSION)?.id
  let started = Number(await text(paths(session, o).started))
  if (!dir || typeof thread != 'string' || !(started > 0)) return
  let path = await rolloutPath(thread, dir)
  if (!path) return
  await codexRequests(g, session, path, {
    since: new Date(started).toISOString(),
    signal: o.signal,
    ask: { ...job.ask, ...(through ? { through } : {}) },
  })
}

// Codex reports its plan's limits in the rollout, not on stdout.
let rolloutLimits = async (
  g: Graph,
  session: string,
  job: Asked,
  dir: string,
): Promise<void> => {
  let thread = comp((await g.get([session], [SESSION]))[0], SESSION)?.id
  if (typeof thread != 'string') return
  let path = await rolloutPath(thread, dir)
  if (!path || path.endsWith('.zst')) return
  let text = disk.tailTextSync(path, 256 * 1024)?.text ?? ''
  let read = accounted(metered(codexRollout, job), accountEid(dir))
  for (let l of text.split('\n').reverse()) {
    let e: Record<string, unknown>
    try {
      e = JSON.parse(l)
    } catch {
      continue
    }
    let said = read(e)
    if (!said.limits?.length) continue
    let rows = limitRows(said.limits, said.at).filter((b) => b.rate_limit)
    await g.apply([...rows, ...rateReadings(rows)], {
      trusted: true,
      stamp: false,
    })
    return
  }
}

// A window of its plan a running run's account has used up, and has not
// reset: past it, a plan that allows overage spends paid credits on every
// turn. A limit on one model counts only for the model the run asked.
let usedUp = async (
  g: Graph,
  session: string,
  o: Opts,
): Promise<Used | undefined> => {
  if (!g.vocab.comp('rate_limit')) return
  let job = await launchedJob(g, session)
  let adapter = adapterOf(job, o)
  if (!job || job.recorded || !adapter?.account) return
  let env = runEnv(adapter, job, o)
  let dir = signedIn(adapter.account, { get: (name) => env[name] })
  if (!dir) return
  if (adapter.account == 'codex') await rolloutLimits(g, session, job, dir)
  let readings = (await g.read(
    line`.rate_limit.account=${accountEid(dir)} .fields=rate_limit`,
  )).map((b) => b.rate_limit as Used)
  return exhausted(
    readings.filter((r) => !r.model || r.model == job.ask.to),
    (o.clock ?? systemClock).now(),
  )
}

/**
 * Cut a running run off at its plan's limit, before another turn spends paid
 * credits: its transcript says the plan refused it (`rate_limit`) and its
 * process is ended. It then ends as any run its plan's limit ended does: it
 * goes on in another account with room, or waits on budget for its operator
 * to resume it once one has room ({@link finish}).
 */
let endAtLimit = async (
  g: Graph,
  session: string,
  used: Used,
  o: Opts,
): Promise<void> => {
  let request = proc(await ran(g, session))?.request
  if (!request) return
  let hours = used.window % 60 == 0 ? used.window / 60 : undefined
  let span = used.window == 10080
    ? 'week'
    : hours
    ? `${hours} hours`
    : `${used.window} minutes`
  await g.apply([{
    entity: { eid: derivedEid(`spawn used up ${request}`) },
    entry: { session },
    refusal: { code: 'rate_limit' },
    content: {
      body: `Its account has used ${used.used}% of its ${span}` +
        (used.resets ? `, which resets ${used.resets}` : '') +
        ". Past its plan's limit every turn spends paid credits, so the run " +
        'was ended before its next one.',
    },
    output: { source: session },
  }], { trusted: true })
  loose(o, down(g, session, o))
}

/** One run of a session, as its reader needs it. */
export type Attempt = {
  /** the request entry it answers (@yaks/session `ask.through`), whose stop
   * says the run ended; where unknown, the newest request */
  through?: string
  /** the tail on its log, placed before it wrote a line */
  tail?: Tail
}

/** Where a run's own checkout is, under `worktrees`. */
export let checkoutOf = (session: string, worktrees: string): string =>
  `${worktrees}/${session}`

/** Where a bare run is started: an empty directory of its own beside its
 * log, so no checkout's files or instruction files are near it. It is made
 * for the run and removed with the run's files. */
export let emptyOf = (session: string, o: Opts = {}): string =>
  paths(session, o).out.replace(/\.out$/, '.bare')

// A bare run's directory, made empty.
let emptied = async (session: string, o: Opts): Promise<string> => {
  let dir = emptyOf(session, o)
  await trash(dir)
  await disk.mkdir(dir, { recursive: true })
  return dir
}

// A run's own checkout, cut from main on a branch named
// after the session. Committed work only: what is uncommitted in the source
// stays there.
let cut = async (g: Graph, session: string, o: Opts): Promise<string> => {
  let tree = await createWorktree(g, o.cwd ?? system.cwd(), {
    path: checkoutOf(session, o.worktrees!),
    branch: `session-${session}`,
    base: 'refs/heads/main',
    spare: true,
  })
  return String(comp(tree, 'workspace')?.root)
}

// A file's text, or nothing where there is none: a link that dangles is no
// file.
let text = (path: string): Promise<string | undefined> =>
  disk.readTextFile(path).catch((e) => {
    if (e instanceof disk.errors.NotFound) return undefined
    throw e
  })

// The persona a run in `checkout` is given beside the file its provider reads
// there, snapshotted into its transcript where the graph keeps instruction
// snapshots.
let given = async (
  g: Graph,
  session: string,
  checkout: string,
  adapter: Adapter,
): Promise<string | undefined> => {
  let found = adapter.file ? await text(`${checkout}/${adapter.file}`) : null
  let selected = comp(await one(g, session), SESSION)?.persona
  let [work] = (await g.read(line`.${CLAIM}.session=${session}`))
    .map((b) => b.entity.eid).sort()
  let owes = await owed(g, checkout, found == null ? [] : [found], {
    persona: selected == null ? undefined : String(selected),
    work,
  })
  if (!owes) return undefined
  if (g.vocab.comp('prompt')) {
    let s = await snapshot(owes.text, owes.source)
    await g.apply([
      promptEntry(session, undefined, s.body, s.source, 'shared', s.revision),
    ])
  }
  return owes.text
}

// The same verified subscription route is used before a claim and at the
// runner boundary, including requests written directly by Browse.
let selectSubscription = (
  g: Graph,
  using: Comp,
  o: Opts,
  accepts?: (eid: string) => boolean,
) =>
  cliSubscription(
    g,
    using,
    (o.clock ?? systemClock).now(),
    (g) => cached(g, o.usage),
    accountHome('codex', (name) => o.env ? o.env[name] : system.env.get(name)),
    accepts,
  )

let prepare = async (
  g: Graph,
  session: string,
  row: Bundle,
  input: Bundle,
  o: Opts,
) => {
  let named = comp(input, 'using')
  let selected: Comp | undefined
  if (named?.grade) {
    let held = named.account
      ? await selectSubscription(g, named, o, (eid) => eid == named.account)
      : undefined
    let result = held?.using && held.using.model == named.model
      ? held
      : await selectSubscription(g, named, o)
    selected = result.using
    if (!selected) {
      await outOfPlan(
        g,
        session,
        new PlanSpent(result.spent!),
        input.entity.eid,
      )
      return
    }
  }
  let job = await asked(g, session, input.entity.eid, selected)
  let adapter = adapterOf(job, o)
  if (!job || !adapter) return
  let request = job
  let self = comp(row, SESSION)
  let thread = self?.id
  let prior = row[PROCESS] ? await launchedJob(g, session, row) : null
  let fresh = prior
    ? prior.provider != job.provider || thread == null && !!self?.transcript
    : !!self?.transcript
  if (row?.[PROCESS]) {
    // A session that ran before carries on its provider's thread, given what
    // it was told since. One whose start was cut off before its provider
    // began a thread begins now, given everything it was told.
    let said = thread == null && !fresh
      ? await everything(g, session)
      : await unanswered(g, session)
    let carried = carry(row, job, said)
    if (!carried) return
    job = carried
  }
  // A bare run has no tools to work in a checkout with, so none is cut for
  // it: it starts in an empty directory of its own.
  let home = job.bare
    ? emptyOf(session, o)
    : o.worktrees
    ? checkoutOf(session, o.worktrees)
    : o.cwd
  let chosen
  try {
    let login = adapter.account == 'codex'
      ? loginOf(adapter, { ...request, account: undefined }, o)
      : undefined
    chosen = job.subscription ? job.account : await accountFor(
      g,
      adapter,
      request,
      o.clock?.now(),
      o.usage,
      login,
    )
  } catch (error) {
    if (!(error instanceof PlanSpent)) throw error
    if (row[PROCESS] && adapter.account == 'claude' && !request.recorded) {
      let now = (o.clock ?? systemClock).now()
      let using = await codexPlan(g, request, o, now)
      if (using) {
        await g.apply([{
          entity: { eid: derivedEid(`spawn moving ${request.ask.through}`) },
          entry: { session },
          using,
          content: { body: "Claude's plan has no room. Continue on Codex." },
        }], { trusted: true })
        return
      }
    }
    await outOfPlan(g, session, error)
    return
  }
  // A thread begun before its request recorded an account lives in the
  // box's default login, and one begun on an account since withdrawn or
  // spent lives there. Move it before recording the selected login.
  if (
    prior && !fresh && thread != null && chosen &&
    prior.account?.eid != chosen.eid
  ) {
    let from = loginOf(adapter, prior, o)
    if (from && from != chosen.home) {
      let moved = await moveThread(
        { runner: adapter.account!, dir: from },
        chosen.home,
        String(thread),
      )
      fresh = !!prior.account && !moved
    }
  }
  let selection = {
    entity: { eid: String(request.ask.through) },
    using: {
      ...selected,
      ...request.ask.to ? { model: String(request.ask.to) } : {},
      ...adapter.account ? { account: chosen?.eid ?? null } : {},
    },
  }
  if (!await take(g, session, row, home ?? system.cwd(), selection, fresh)) {
    return
  }
  if (adapter.account) job = { ...job, account: chosen }
  return { job, adapter, fresh, thread, request }
}

/**
 * Start a session's provider, with the persona its checkout is owed, and read
 * its output back into the transcript.
 *
 * ```ts
 * import { start } from '@yaks/spawn'
 *
 * // let run = await start(graph, session)
 * ```
 *
 * `null` when this session asked for nothing, or asked for a provider this
 * package has no adapter for: it launches command-line agents only, and a
 * provider a host lends a model for is the session runner's (@yaks/session
 * `running`). The tail keeps running after this call returns: what it returns
 * is the started process, not the finished run.
 */
export let start = async (
  g: Graph,
  session: string,
  o: Opts = {},
  admit?: () => Promise<boolean>,
): Promise<Run | null> => {
  let row = await one(g, session)
  if (!row || row.stop || row.native || going(row)) return null
  let input = await latestRequest(g, session)
  if (!input) return null
  if (
    row[PROCESS]
      ? !await requested(g, session)
      : await answered(g, session, input)
  ) return null
  let active = proc(row)?.request
  if (active && row[EXIT] && !await receiptOf(g, session, active)) return null
  if (admit && !await admit()) return null
  let prepared = await assigning(g, () => prepare(g, session, row, input, o))
  if (!prepared) return null
  let { job, adapter, fresh, thread, request } = prepared
  let run: Run
  let t: Tail
  try {
    if (row[PROCESS] || fresh) {
      let history = fresh
        ? await conversation(g, session, String(request.ask.through))
        : ''
      let briefs = await continuing(g, session)
      job = {
        ...job,
        ...fresh
          ? {
            thread: undefined,
            newThread: derivedEid(`spawn thread ${request.ask.through}`),
          }
          : {},
        instruction: [
          history,
          ...briefs,
          fresh ? request.instruction : job.instruction,
        ]
          .filter(Boolean).join('\n\n'),
      }
    }
    let cwd = job.bare
      ? await emptied(session, o)
      : o.worktrees
      ? await cut(g, session, o)
      : o.cwd
    let persona = await given(g, session, cwd ?? system.cwd(), adapter)
    let stdin = fresh && adapter.stdin ? job.instruction : undefined
    let token = o.reveal && job.account
      ? await tokenOf(g, job.account.home, o.reveal)
      : undefined
    let [program, ...args] = adapter.argv({
      ...job,
      stdin: stdin != null,
      persona,
      mcp: o.mcp,
      without: o.without?.[job.provider],
    })
    // Placed before the child writes a line: a log cleaned since the last run
    // is new, and its lines are numbered on from where the transcript stands,
    // which this writes down for whoever reads it.
    t = await tail(g, paths(session, o).out, { session })
    run = await (o.launch ?? launch)(o.handed ? handing(g) : store(g), {
      command: job.command ?? program,
      args,
      cwd,
      env: sessionEnv(session, runEnv(adapter, job, o, token)),
      ...stdin == null ? {} : { stdin },
    }, {
      ...o,
      eid: session, // one entity: the transcript is the thing running
      ...o.handed ? { watched: false } : {},
    })
  } catch (e) {
    await g.apply([{
      entity: { eid: session },
      ...held(row),
      ...row[PROCESS]
        ? { [PROCESS]: { ...proc(row), request: active ?? null } }
        : {},
      ...fresh ? { session: { id: thread ?? null } } : {},
    }])
    throw e
  }
  // A stop can land while the wrapper starts, before its process row exists.
  // The stop effect had no pid then; now that launch has stamped one, answer it.
  if ((await ran(g, session))?.stop) loose(o, down(g, session, o))
  // The next run's checkout is made from a spare in about a second, where one
  // cut whole takes several: one is cut once this run has launched.
  if (o.worktrees && !job.bare) {
    loose(
      o,
      keepSpare(
        o.cwd ?? system.cwd(),
        checkoutOf(session, o.worktrees),
        'refs/heads/main',
      ),
    )
  }
  if (o.handed) return run
  let through = String(job.ask.through)
  run.done.catch(told(o))
  loose(
    o,
    follow(g, session, reading(adapter, job, o), o, { through, tail: t }),
  )
  return run
}

// A store whose launch leaves its run with no watcher, in the write that
// records its pid: the duty takes it up from there.
let handing = (g: Graph): ReturnType<typeof store> => {
  let to = store(g)
  return {
    ...to,
    apply: (bundles) =>
      to.apply(
        bundles.map((b) =>
          b[PROCESS] ? { ...b, [PROCESS]: { ...proc(b), watcher: null } } : b
        ),
      ),
  }
}

// The run a session's row records, as it was read.
let held = (row: Bundle | undefined) => ({
  [PROCESS]: comp(row, PROCESS) ?? null,
  [EXIT]: comp(row, EXIT) ?? null,
})

// Take a session for its next run before anything is cut or launched: one
// write guarded on the run its row records as read (none yet, one that ended,
// or a take whose process is over before it launched), which it replaces with
// a run that has no pid yet and this process as its watcher. Of two requests
// that read the same row, one takes it and the other is refused, so a session
// launches once however many requests arrive while it starts; a wake landing
// meanwhile is refused rather than missed (@yaks/session `rouse`), and the run
// reads it with the rest. A run still going is not taken, nor is a take a
// process that is not over may still launch.
let take = async (
  g: Graph,
  session: string,
  row: Bundle | undefined,
  cwd: string,
  selection: Bundle,
  fresh: boolean,
): Promise<boolean> => {
  if (going(row)) return false
  if (unlaunched(row) && await watcherOf(g, row) != 'over') return false
  let was = held(row)
  let p = (was[PROCESS] ?? {}) as Process
  // A run waiting on budget is dealt with once it runs again.
  let waited = await unwait(g, session)
  return guarded(g, [...waited, {
    entity: { eid: session },
    // Every claim writes over a value the last one left: a first run's
    // `cwd`, a later run's `command`, which only a launch writes.
    [PROCESS]: {
      pid: null,
      command: null,
      cwd,
      watcher: selfEid(),
      request: selection.entity.eid,
    },
    [EXIT]: null,
    session: { ended: null, ...fresh ? { id: null } : {} },
    brief: null,
    $was: {
      [EXIT]: { code: token(was[EXIT]?.code) },
      [PROCESS]: {
        pid: token(p.pid),
        command: token(p.command),
        cwd: token(p.cwd),
        watcher: token(p.watcher),
        request: token(p.request),
      },
    },
  }, selection])
}

/** Finish a managed turn and tell it about dependencies completed during
 * the run. Called only after its final log bytes have been imported. */
export let finish = async (
  g: Graph,
  session: string,
  o: Opts = {},
  through?: string,
): Promise<boolean | undefined> => {
  through ??= proc(await ran(g, session))?.request ?? undefined
  let next = await ended(g, session, o, through)
  try {
    if (next == 'restart') return true
    let row = await ran(g, session)
    let code = comp(row, EXIT)?.code
    // A run cut off at its plan's limit (`endAtLimit`) was signalled to end, and
    // goes on like any other its plan's limit ended.
    if (
      !row?.stop &&
      (next == 'limit' || ![129, 130, 143].includes(Number(code))) &&
      await requested(g, session)
    ) {
      return true
    }
    if (next == 'limit') {
      await waitOnPlan(g, session, o)
    }
    if (next == 'retry') return await retry(g, session), true
    let well = cleanEnd(await ran(g, session))
    if (well) await rouse(g, session)
    await complete(g, session, true)
    return well
  } catch (e) {
    told(o)(e)
    return undefined
  }
}

// After a run: one that ended cleanly is told now of a dependency that
// finished while it ran (@yaks/session `rouse`), and what was said to it
// meanwhile starts its next run. One parked keeps its checkout and its files,
// for its next run to carry on in and append to (@yaks/process `sweep` takes
// the files in a day); every other run's are taken back.
let onward = async (
  g: Graph,
  session: string,
  o: Opts,
  well: boolean,
  reboot: boolean,
  previous: Bundle,
): Promise<void> => {
  let same = async () => {
    let row = await ran(g, session)
    let p = proc(previous), n = proc(row)
    return !!row?.[EXIT] && p?.request == n?.request && p?.pid == n?.pid
  }
  if (!await same()) return
  if (well && reboot) {
    // The restart receipt already queued the continuation in the same write.
    if (!g.vocab.comp('effect') && await requested(g, session)) {
      await start(g, session, o)
    }
    return
  }
  let pending = well && await requested(g, session)
  if (!pending && (!well || !await parked(g, session))) {
    if (o.worktrees) await taken(g, session, checkoutOf(session, o.worktrees))
    if (!await same()) return
    await trash(emptyOf(session, o))
    if (await same()) await clean(session, o)
  }
  if (!pending) return
  // The original effect may already have seen the live process and settled.
  // Once the session can launch again, put its request back in the queue.
  if (g.vocab.comp('effect')) {
    let request = await latestRequest(g, session)
    if (request) await enqueue(g, 'spawn_start', request.entity.eid)
  } else await start(g, session, o)
}

// Read a run's log on, from where its transcript stands, against the request
// in force: the newest, which is what the run being read answers.
let readOn = async (g: Graph, session: string, o: Opts): Promise<void> => {
  let job = await launchedJob(g, session)
  let adapter = adapterOf(job, o)
  if (job && adapter) {
    loose(
      o,
      follow(g, session, reading(adapter, job, o), o, {
        through: String(job.ask.through),
      }),
    )
  }
}

// Final import belongs to one watcher, including when a reboot or worker
// restart left an exit in the graph but not an ending in the transcript.
let takeEnding = async (g: Graph, row: Bundle): Promise<boolean> => {
  let watcher = await watcherOf(g, row)
  if (watcher == 'reading') return false
  if (watcher == 'self') return true
  let p = proc(row)
  return guarded(g, [{
    entity: { eid: row.entity.eid },
    [PROCESS]: { watcher: selfEid() },
    $was: {
      [PROCESS]: {
        pid: token(p?.pid),
        watcher: token(p?.watcher),
        request: token(p?.request),
      },
      [EXIT]: {
        code: token(comp(row, EXIT)?.code),
        reason: token(comp(row, EXIT)?.reason),
      },
    },
  }])
}

/**
 * Take up every managed run nobody reads, and start again every start cut off
 * before its launch. A run going whose watcher is over, or leaving, is this
 * process's from now on: its watcher, its pid watched and its log read on
 * from where the transcript stands. A start a process that is over never
 * launched is started again, given what the session was told: a process
 * ending with a start half made is what a restart does, and starting it again
 * is its recovery, so nothing is told unless the start again fails. What
 * another process still reads, or still starts, is left to it, for
 * the next look. The duty looks once as it starts ({@link resume}) and again
 * every so often after (@yaks/spawn/service). In between it looks more often
 * for the runs `handed` to it alone, which were launched and have no watcher.
 *
 * ```ts
 * import { takeUp } from '@yaks/spawn'
 *
 * // let runs = await takeUp(graph)
 * ```
 */
export let takeUp = async (
  g: Graph,
  o: Opts = {},
  { handed = false }: { handed?: boolean } = {},
): Promise<Run[]> => {
  let me = selfEid()
  let mine: Bundle[] = []
  // Many runs share a watcher, and asking after one starts a process.
  let looked = new Map<unknown, Promise<Watcher>>()
  let going = handed
    ? line`.${SESSION}&.process.command&!process.watcher&!${EXIT}&*`
    : line`.${SESSION}&.${PROCESS}&!${EXIT}&*`
  for (let row of await g.read(going)) {
    let w = proc(row)?.watcher
    if (!looked.has(w)) looked.set(w, watcherOf(g, row))
    let watcher = await looked.get(w)!
    if (unlaunched(row)) {
      if (watcher == 'over') loose(o, again(g, row, o))
      continue
    }
    if (watcher == 'self' || watcher == 'reading') continue
    // One write guarded on the watcher as read, so of two processes taking
    // the same run up, one reads it.
    let taken = await guarded(g, [{
      entity: { eid: row.entity.eid },
      [PROCESS]: { watcher: me },
      $was: { [PROCESS]: { watcher: token(proc(row)?.watcher) } },
    }])
    if (taken) mine.push(row)
  }
  // Narrowing the store is the seam @yaks/process already offers: here
  // `running` returns only the runs taken up, so the shell's own child
  // processes stay the shell's to watch.
  let runs = await watch({ ...store(g), running: () => mine }, o)
  // The watch's own loop outlives this call and nobody awaits it, so its
  // failure is told rather than thrown at nobody — a process that let the
  // graph go while a tail was still polling is the ordinary way this ends.
  for (let run of runs) {
    run.done.catch(told(o))
    await readOn(g, run.eid, o)
  }
  return runs
}

// A start cut off before its launch, by a process that is over: started
// again. One with nothing left to start (asked to stop meanwhile, or a request
// this host has no provider for) is let go, so it no longer reads as running.
let again = async (g: Graph, row: Bundle, o: Opts): Promise<void> => {
  let session = row.entity.eid
  if (!g.vocab.comp('effect')) {
    if (await start(g, session, o)) return
  } else if (
    !row.stop && await requested(g, session) &&
    adapterOf(await asked(g, session), o)
  ) {
    let request = await latestRequest(g, session)
    if (request) {
      // An interrupted effect may already be pending. Let the same queue
      // admit recovery starts so they share room with ordinary starts.
      let target = request.entity.eid
      let [pending] = await g.read(
        line`.effect.handler=spawn_start&.effect.target=${target}&.effect.state=pending&.fields=entity.eid&.limit=1`,
      )
      if (!pending) await enqueue(g, 'spawn_start', target)
      return
    }
  }
  let ended = await guarded(g, [{
    entity: { eid: session },
    [EXIT]: {},
    $was: {
      [EXIT]: { code: token(undefined) },
      [PROCESS]: { watcher: token(proc(row)?.watcher) },
    },
  }])
  if (!ended) return
  // Its transcript is ended the way any run's is, saying it never started.
  await readOn(g, session, o)
}

// A provider can print its stop before the process exits. Its output file
// stays until final import and completion succeed, so look at it regardless
// of the transcript's ending. Ignore files that belong to other processes.
let logsOf = async (o: Opts): Promise<Set<string>> => {
  let logs = new Set<string>()
  let dir = paths('', o).out.replace(/\/[^/]*$/, '')
  try {
    for await (let file of disk.readDir(dir)) {
      if (file.isFile && file.name.endsWith('.out')) {
        logs.add(file.name.slice(0, -4))
      }
    }
  } catch (error) {
    if (!(error instanceof disk.errors.NotFound)) throw error
  }
  return logs
}

// Seek receipts by the request each process took, not by counting historical
// entries. The work for a settled run is an indexed lookup, even if its
// transcript has millions of entries. Older processes without a request key
// use the transcript check while the session is still open.
let receipted = async (g: Graph, rows: Bundle[]): Promise<Set<string>> => {
  let requests = rows.flatMap((row) => {
    let request = proc(row)?.request
    return request ? [request] : []
  })
  let found = new Set<string>()
  for (let i = 0; i < requests.length; i += 128) {
    for (
      let row of await g.read(
        line`.ask.through=${
          requests.slice(i, i + 128)
        }&.stop&!lines&.fields=ask.through`,
        { keyed: true },
      )
    ) found.add(str(comp(row, 'ask')?.through))
  }
  return found
}

/**
 * Adopt live runs and finish importing exited runs that still have a log or
 * no ending for the request they took. Call once on startup.
 *
 * ```ts
 * import { resume } from '@yaks/spawn'
 *
 * // let runs = await resume(graph)
 * ```
 */
export let resume = async (g: Graph, o: Opts = {}): Promise<Run[]> => {
  let runs = await takeUp(g, o)
  let [logs, exited] = await Promise.all([
    logsOf(o),
    g.read(
      line`.${SESSION}&.${PROCESS}&.${EXIT}&.fields=session.ended,process.request,process.pid,process.watcher,exit.code,exit.reason`,
    ),
  ])
  let adopted = new Set(runs.map((r) => r.eid))
  let candidates = exited.filter((row) =>
    !adopted.has(row.entity.eid) &&
    (logs.has(row.entity.eid) || proc(row)?.request ||
      !comp(row, SESSION)?.ended)
  )
  let receipts = await receipted(
    g,
    candidates.filter((row) => !logs.has(row.entity.eid)),
  )
  for (let row of candidates) {
    let eid = row.entity.eid
    let active = proc(row)?.request
    let log = logs.has(eid)
    if (!log) {
      if (active && receipts.has(active)) continue
      let request = active
        ? await one(g, active, ['entry'])
        : await latestRequest(g, eid)
      if (!request || await answered(g, eid, request)) continue
    }
    // An old log without a recorded request cannot tell which attempt its
    // watcher ended. Leave its watcher alone unless recovering a reboot.
    let claims = !log || active || comp(row, EXIT)?.reason == 'reboot'
    if (!claims || await takeEnding(g, row)) await readOn(g, eid, o)
  }
  return runs
}

// An ending answers the request its process took and whatever came before it.
let answered = async (
  g: Graph,
  session: string,
  request: Bundle | undefined,
): Promise<boolean> => {
  let stop = await receiptOf(g, session)
  let through = comp(stop, 'ask')?.through
  if (!stop || !request) return !!stop
  if (through == request.entity.eid) return true
  let active = proc(await ran(g, session))?.request
  let boundary = through && active
    ? await one(g, String(through), ['entry'])
    : stop
  let entry = request.entry
    ? request
    : await one(g, request.entity.eid, ['entry'])
  return !!boundary && !!entry && seqOf(boundary) >= seqOf(entry)
}

// The launch time belongs to the process whose exit we observed. Keep its
// files until the retry starts, so another watcher can replay this write even
// when the newest transcript request already belongs to the retry.
let restart = async (g: Graph, session: string, request: Bundle, o: Opts) => {
  let at = await text(paths(session, o).started)
  let attempt = at?.trim() ?? ''
  let end = derivedEid(`spawn reboot ${session} ${attempt}`)
  if ((await one(g, end, ['stop']))?.stop) return
  let latest = await latestRequest(g, session)
  await g.apply([{
    entity: { eid: end },
    entry: { session },
    ask: { through: request.entity.eid },
    stop: {},
    interrupted: { code: 'restart' },
    content: { body: 'The machine restarted while the provider ran.' },
    output: { source: session },
  }, {
    entity: { eid: derivedEid(`spawn reboot retry ${session} ${attempt}`) },
    entry: { session },
    using: comp(latest, 'using'),
    content: {
      body:
        'The machine restarted and ended your last turn. Carry on where you left off.',
    },
  }], { trusted: true })
}

// A run that ended without saying so. A provider prints a terminal event when
// it finishes a turn; one that was killed, crashed, or simply stopped talking
// prints nothing, and a transcript whose newest line is a `say` reads as
// running forever. So the ending is written down — the process ending is
// observed, not inferred from the conversation, which is the difference
// between evidence and a guess. A run said it ended when the request it
// answered has a stop after it. What ended it, unasked, when it goes on: its
// plan's limit, or a provider it could not reach the first time.
let ended = async (
  g: Graph,
  session: string,
  o: Opts,
  through?: string,
): Promise<Onward | undefined> => {
  let request = through
    ? await one(g, through)
    : await latestRequest(g, session)
  let seq = (b?: Bundle) => Number(comp(b, 'entry')?.seq ?? 0)
  let row = await ran(g, session)
  let exit = comp(row, EXIT) as Exit | undefined
  let code = exit?.code
  // A shell or service manager can ask the provider to stop without writing
  // through session_stop. These signals request termination; SIGKILL and
  // crash signals still report a failure.
  let signalled = [129, 130, 143].includes(code ?? 0)
  let stopped = !!row?.stop || signalled
  let reboot = exit?.reason == 'reboot'
  if (reboot && !stopped && request) {
    await restart(g, session, request, o)
    return 'restart'
  }
  if (await answered(g, session, request)) return undefined
  let said = code === 0 ? undefined : await refused(g, session, seq(request))
  let no = declined(said?.code)
  // A run cut off at its plan's limit (`endAtLimit`) was signalled, not asked, to end.
  if (signalled && !row?.stop && no == DECLINED.rate_limit) stopped = false
  // An unreachable provider gets one retry before its failure is reported.
  let again = !stopped && no == DECLINED.server_error &&
    !await retried(g, request)
  let end = code === 0
    ? undefined
    : no && !exit?.reason
    ? { how: no.why, last: said!.body, own: true }
    : await cause(session, row, o, said?.body)
  let why = end
    ? `${stopped ? 'asked to stop, ' : ''}${end.how}${
      end.last ? `: ${end.last}` : ''
    }`
    : ''
  let limited = !stopped && no == DECLINED.rate_limit
  let job = limited && request ? await launchedJob(g, session, row) : null
  let move = job && request ? await nextPlan(g, job, request, o) : undefined
  let queued = move && (await latestRequest(g, session))?.entity.eid
  await g.apply([{
    entity: {
      eid: (o.mint ?? (() =>
        derivedEid(`spawn ending ${session} ${request?.entity.eid ?? ''}`)))(),
    },
    entry: { session },
    ...request ? { ask: { through: request.entity.eid } } : {},
    stop: {},
    ...(code === 0 ? {} : {
      failed: {
        reason: stopped
          ? 'Asked to stop'
          : exit?.reason == 'disk_full'
          ? 'Disk full'
          : reboot
          ? 'Machine restarted'
          : no
          ? no.reason
          : code == null
          ? 'Provider exit was not observed'
          : `Provider exited ${code}`,
      },
      content: { body: why },
      output: { source: session },
    }),
  }, ...move && queued == request?.entity.eid ? [move] : []], {
    trusted: true,
  })
  // A run nobody asked to stop that ended any way but cleanly is a failure,
  // told where it is seen. One its provider declined ended as the provider
  // chose, and its starter hears why (./completion.ts); one that played a
  // recording ended as it was chosen to; one that is retried goes on.
  if (exit?.reason && !reboot) {
    failure(
      o,
      session,
      'process exit record',
      exit.reason == 'disk_full'
        ? 'Disk full during a spawned process exit'
        : 'Could not write a spawned process exit to disk',
      why || undefined,
    )
  } else if (
    code !== 0 && !stopped && !again && !reboot &&
    (!no || no == DECLINED.server_error) &&
    !(await launchedJob(g, session, row))?.recorded
  ) {
    let { how, last, own } = end!
    failure(
      o,
      session,
      'run ended',
      `a spawned run ended: ${own ? why : how}`,
      own ? undefined : last,
    )
  }
  return stopped
    ? undefined
    : no == DECLINED.rate_limit
    ? 'limit'
    : again
    ? 'retry'
    : undefined
}

// How a run that ended goes on: in another account (`moveOn`), or retried
// after its provider was out of reach or its machine restarted.
type Onward = 'limit' | 'retry' | 'restart'

const RETRIED = 'The provider could not be reached and ended your last turn. ' +
  'Carry on where you left off.'

// Whether a request is the retry of a run.
let retried = async (g: Graph, request?: Bundle): Promise<boolean> =>
  !!request &&
  comp(await one(g, request.entity.eid, ['content']), 'content')?.body ==
    RETRIED

// A run a provider it could not reach ended (a network down, a DNS not up
// yet at boot) is asked again on its thread and account, once.
let retry = async (g: Graph, session: string): Promise<void> => {
  let last = await latestRequest(g, session)
  await g.apply([{
    entity: {
      eid: derivedEid(`spawn retrying ${session} ${last?.entity.eid ?? ''}`),
    },
    entry: { session },
    using: comp(last, 'using'),
    content: { body: RETRIED },
  }], { trusted: true })
}

// The refusals that are the provider declining a run, not a fault of it: its
// plan's limit, its content filter refusing what the run was asked, and its
// API out of reach (`server_error`: a 5xx, or no network). Each is the reason
// the run's ending records, and what its account begins with.
let DECLINED: Record<string, { reason: string; why: string }> = {
  rate_limit: {
    reason: 'Plan limit reached',
    why: "the provider's plan limit ended the run",
  },
  content_policy: {
    reason: 'Provider refused the content',
    why: "the provider's content filter refused the run",
  },
  server_error: {
    reason: 'Provider unreachable',
    why: 'the provider could not be reached',
  },
}
let declined = (code?: string) =>
  code && Object.hasOwn(DECLINED, code) ? DECLINED[code] : undefined

// What the provider said refused this turn, if it did: a `refusal` after the
// request, one that declined the run (DECLINED) first, else the newest.
// A failed tool result is a refusal of that call, not of the turn.
let refused = async (
  g: Graph,
  session: string,
  after: number,
): Promise<{ code: string; body: string } | undefined> => {
  let rows = await g.read(
    line`.entry.session=${session}&.refusal&!result&.entry.seq>${after}&.order=-entry.seq&.limit=8&*`,
  )
  let hit = rows.find((r) => declined(String(comp(r, 'refusal')?.code))) ??
    rows[0]
  return hit && {
    code: String(comp(hit, 'refusal')?.code),
    body: String(comp(hit, 'content')?.body || 'the turn failed'),
  }
}

// The signals a provider is commonly ended by, by number: a wrapper's `wait`
// answers 128 plus the signal for a child a signal ended.
let SIGNALS: Record<number, string> = {
  1: 'SIGHUP',
  2: 'SIGINT',
  3: 'SIGQUIT',
  6: 'SIGABRT',
  9: 'SIGKILL',
  11: 'SIGSEGV',
  13: 'SIGPIPE',
  15: 'SIGTERM',
}

// A SIGKILL in a run whose scope the OOM killer took processes from is the
// session's memory cap (bin/limits), not a kill anyone sent.
let capped = (oom: number) =>
  ` at its session's memory cap: the kernel's OOM killer ended ${oom} ` +
  `process${oom == 1 ? '' : 'es'} in the run`

// How a run ended, as its row and its files show it: the code its wrapper
// wrote, the signal that code names and whether the memory cap sent it, or
// why there is none; then the last line it printed on stderr, which is where a
// provider says what went wrong, unless it said why in its transcript
// (`said`, a refusal's text), which comes first. That line is the run's `own`
// reason when the provider exited by itself; when something killed it, the
// line is only what it happened to be printing.
type End = { how: string; last?: string; own: boolean }

let cause = async (
  session: string,
  row: Bundle | undefined,
  o: Opts,
  said?: string,
): Promise<End> => {
  let exit = comp(row, EXIT) as Exit | undefined
  let code = exit?.code
  let signal = code != null && code > 128 ? SIGNALS[code - 128] : undefined
  let f = paths(session, o)
  let reported = proc(row)?.pid != null ||
    await disk.stat(f.pid).then(() => true, () => false)
  let cap = signal == 'SIGKILL' && exit?.oom ? capped(exit.oom) : ''
  let how = exit?.reason == 'reboot'
    ? 'the machine restarted while the provider ran'
    : code != null
    ? signal
      ? `the provider was ended by ${signal} (exit ${code})${cap}`
      : `the provider exited ${code}`
    : reported
    ? 'the provider and its wrapper ended without an exit record'
    : 'the provider never started: its wrapper reported no pid'
  if (exit?.reason == 'disk_full' || exit?.reason == 'exit_write_failed') {
    how += exit.reason == 'disk_full'
      ? ' during a disk-full incident'
      : ' and the wrapper could not write its exit record to disk'
  }
  let last = said ?? (await text(f.err).catch(() => undefined))
    ?.split('\n').map((l) => l.trim()).filter(Boolean).at(-1)
  return {
    how,
    ...last ? { last: last.slice(0, 300) } : {},
    own: said != null || (code != null && !signal),
  }
}

// A run's checkout, taken back now that the run is over — its row brought up
// to date first, so a resume can create it again where it stood. One that
// holds work (uncommitted, or commits nothing has landed) is kept, and so is
// one whose session a next run has taken meanwhile (`take` clears its exit):
// that run is starting in it.
let taken = async (g: Graph, session: string, path: string): Promise<void> => {
  let over = async () => (await ran(g, session))?.[EXIT] != null
  if (!await over()) return
  try {
    await disk.stat(path)
  } catch {
    return
  }
  // Lost Git metadata cannot establish that a directory holds no unique work.
  if (!await locate(path)) {
    await trash(path)
    return
  }
  let tree = await discover(g, path)
  if (comp(tree, 'worktree')?.managed && !await retained(g, tree.entity.eid)) {
    let base = comp(tree, 'checkout')?.base
    await reclaim(
      path,
      'refs/heads/main',
      base == null ? undefined : String(base),
      async () =>
        !inUse(path, await processPaths()) && await over() &&
        !await retained(g, tree.entity.eid),
    )
  }
}

/**
 * Take a run down: TERM its process group, then KILL what is still there after
 * the grace. The ending is stamped by whoever is watching it, here as
 * everywhere — this only asks.
 *
 * ```ts
 * import { down } from '@yaks/spawn'
 *
 * // await down(graph, session)
 * ```
 */
export let down = async (
  g: Graph,
  session: string,
  o: Opts = {},
): Promise<void> => {
  let over = async () => comp(await ran(g, session), EXIT) != null
  let pid = Number(
    (comp(await ran(g, session), PROCESS) as Process | undefined)?.pid ?? 0,
  )
  if (!pid || await over()) return
  await signal(session, pid, 'TERM', o)
  for (let end = Date.now() + (o.grace ?? 10_000); Date.now() < end;) {
    if (await over()) return
    await sleep(o.poll ?? 250)
  }
  await signal(session, pid, 'KILL', o)
}

/**
 * Read every run written since `since` again for its model requests
 * (@yaks/session/tail `recount`): the requests and what each one carried,
 * where a reading from before requests were read counted only the run's whole
 * usage on its ending. A run is read from the copy its provider keeps of its
 * thread (@yaks/session/service `kept`), which also holds the parts every
 * request carried ahead of the conversation (its system prompt, its tools),
 * else from its own log, which is tidied away in time. Answers how many
 * requests it wrote.
 *
 * ```ts
 * import { recounted } from '@yaks/spawn'
 *
 * // await recounted(graph, '2026-10-13')
 * ```
 */
export let recounted = async (
  g: Graph,
  since: string,
  o: Opts = {},
): Promise<number> => {
  let after = Date.parse(since)
  let copies = await kept()
  let wrote = 0
  for (let b of await g.read(line`.${SESSION}&.${PROCESS}&*`)) {
    if (o.signal?.aborted) break
    let session = b.entity.eid
    let copy = copies.get(String(comp(b, SESSION)?.id ?? session))
    // Codex requests are read at the boundary of each managed attempt.
    // Recounting its whole thread here would detach those request boundaries.
    if (
      copy?.runner == 'codex' || /^codex exec\b/.test(proc(b)?.command ?? '')
    ) continue
    let log = copy ?? await own(g, session, o)
    if (!log || (await mtime(log.path) ?? 0) < after) continue
    wrote += await recount(g, log.path, log.read, {
      session,
      signal: o.signal,
      stream: copy?.stream?.(o.signal),
    })
  }
  return wrote
}

let mtime = async (path: string) => {
  try {
    return (await disk.stat(path)).mtime?.getTime()
  } catch {
    return undefined
  }
}

// A run's own log and how its provider's lines read, while it is kept.
let own = async (g: Graph, session: string, o: Opts) => {
  let path = paths(session, o).out
  if (await mtime(path) == null) return null
  let job = await launchedJob(g, session)
  let adapter = adapterOf(job, o)
  return adapter ? { path, read: adapter.read } : null
}
