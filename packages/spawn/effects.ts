// The code behind the effects this package declares (./vocab.json), exported
// as `@yaks/spawn/effects`. It runs after a transaction commits, in whichever
// process works the effects, and decides what that commit means for a managed
// session.
//
// Two components, both defined elsewhere:
//
// - a `using` written on an entry is a request — this session wants that
//   provider, that model, that effort. When the provider is a command line,
//   answering the request means running that command.
// - a `stop` written on the session's own entity, next to the `process` it is
//   running, kills the run.
//
// Picking up the agents a restart left running is not a commit's business: it
// is the duty at `@yaks/spawn/service`, held by the process that stays up.
//
// The start effect waits until the process is recorded, so the durable pool
// owns launch failures and retries. Following the log outlives that effect;
// no handler stays open while the agent works, and the host's release waits
// out a reader still under way as it closes, before its graph does.
//
// Config sets the checkout agents work from, the directory each run's own
// checkout is cut under, how often its log is read, the MCP servers a run is
// connected to, and the ones of a provider's own it goes without:
//
// ```json
// { "use": "@yaks/spawn",
//   "with": { "cwd": "/srv/repo", "worktrees": "/srv/runs", "poll": 250,
//     "mcp": { "tasks": "http://localhost:5173/mcp" },
//     "without": { "claude": ["claude.ai Google Drive"] } } }
// ```
//
// Providers are not in it: an adapter is a function, so a server with one of
// its own calls {@link spawning} from a module of its own.

import type { Bundle, Comp, Graph, ReadTx } from '@yaks/graph'
import { type Handlers, type Rank, ranked } from '@yaks/effects'
import { line } from '@yaks/query'
import { asking, sooner, urgencies } from '@yaks/session'
import { EXIT, PROCESS } from '@yaks/process'
import {
  detached,
  down,
  type Opts,
  type Report,
  requestOf,
  start,
} from './run.ts'
import { complete } from './completion.ts'
import { revealOf, type Vault } from '@yaks/secrets'
import { fits, managedRoom, reserving, type Room } from '@yaks/machine/room'

/** How long a start the machine has no room for waits before it asks again
 * (ms). */
export let WAIT = 15_000

let describeRoom = (room: Room): string =>
  `${(room.available / 1024 ** 3).toFixed(1)} GiB available, ` +
  `${room.pressure}% memory pressure (PSI avg10)` +
  (room.cpuPressure == null
    ? ''
    : `, ${room.cpuPressure}% CPU pressure (PSI avg60)`) +
  (room.ioPressure == null
    ? ''
    : `, ${room.ioPressure}% I/O pressure (PSI avg60)`)

/** What these handlers are given: the open graph, where a failure is told
 * (@yaks/cli `Host.report`), and where a release the host awaits before its
 * graph closes is handed (@yaks/host `Host.defer`). */
export type Host = {
  graph: Graph
  /** where the accounts' long-lived tokens are kept (`account{token}`) */
  vault?: Vault
  stopping?: AbortSignal
  report?: Report
  defer?: (release: () => Promise<void>) => void
}

/** Where a run's work that outlives its call goes: the caller's own, else
 * a release the host awaits as it closes ({@link detached}). */
export let detaching = (
  o: Opts,
  host: Pick<Host, 'defer'>,
): Opts['detach'] => o.detach ?? (host.defer && detached(host.defer))

/** How a run reads its account's token: the caller's own way, else from the
 * host's vault. */
export let revealing = (
  o: Opts,
  { graph, vault }: Pick<Host, 'graph' | 'vault'>,
): Opts['reveal'] =>
  o.reveal ?? (vault && ((eid) => revealOf(graph, vault, eid)))

/** Where a run's failures go: the caller's own, else the host's tracker, else
 * the console. */
export let reporting = (o: Opts, host: { report?: Report }): Report =>
  o.report ?? host.report ??
    ((err, context) => console.error('spawn —', err, context ?? ''))

/** What config can set — the JSON-expressible half of {@link Opts}. */
export type Options = {
  /** whether this host starts, stops and reports runs itself (default
   * true). With `false` a session waits for the machine it was asked of to
   * take it (./machines.ts), and no commit owes a run here. */
  starts?: boolean
  /** where an agent runs (default the server's own cwd), or with `worktrees`
   * the checkout each run's own is cut from */
  cwd?: string
  /** where each run gets a checkout of its own (@yaks/spawn `Opts`) */
  worktrees?: string
  /** where @yaks/process keeps its files */
  dir?: string
  /** how often a log and an ending are read (ms) */
  poll?: number
  /** how long a killed agent gets after SIGTERM before SIGKILL (ms) */
  grace?: number
  /** the MCP servers a run is connected to, by name to URL, each told the
   * run's session in `x-via` (@yaks/spawn `Opts`) */
  mcp?: Record<string, string>
  /** the MCP servers of a provider's own configuration its runs go without,
   * by provider name (@yaks/spawn `Opts`) */
  without?: Record<string, string[]>
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let one = async (g: Graph, eid: string): Promise<Bundle | undefined> =>
  (await g.get([eid]))[0]

// The sessions these runs of `spawn_start` would start, run by run.
let starters = async (tx: Pick<ReadTx, 'get'>, runs: Bundle[]) => {
  let targets = runs.map((b) => String(comp(b, 'effect')?.target))
  let sessions = new Map(
    (targets.length ? await tx.get(targets, ['entry']) : []).filter(Boolean)
      .map((b) => [b.entity.eid, String(comp(b, 'entry')?.session)]),
  )
  return targets.map((t) => sessions.get(t) ?? '')
}

// Queued starts go in the order all waiting work does (@yaks/session
// `sooner`): the most urgent, and among equals the newest.
let priority = (g: Graph): Rank => async (runs, tx) => {
  let sessions = await starters(tx, runs)
  let ranks = await urgencies(tx, g.vocab, [
    ...new Set(sessions.filter(Boolean)),
  ])
  let waits = runs.map((b, i) => ({
    session: b.entity.eid,
    urgency: ranks.get(sessions[i]) ?? Infinity,
    at: Date.parse(String(comp(b, 'effect')?.at)) || 0,
  }))
  let place = new Map(waits.toSorted(sooner).map((w, i) => [w.session, i]))
  return runs.map((b) => place.get(b.entity.eid))
}

// Only the head of the queue asks for room, so it says for every start behind
// it that it waits too, and why.
let waitBehind = async (
  g: Graph,
  session: string,
  ask: { lane: string; now: number; full: string },
) => {
  let runs = await g.read(
    line`.effect.handler=spawn_start&.effect.state=pending&.fields=effect.target&.limit=50`,
  )
  for (let other of new Set(await starters(g, runs))) {
    if (other && other != session) await asking(g, other, ask)
  }
}

/**
 * The same handlers, with providers of your own added.
 *
 * ```ts ignore
 * import { spawning } from '@yaks/spawn/effects'
 * import { adapters } from '@yaks/spawn'
 *
 * export let effects = spawning({ adapters: { ...adapters, mine } })
 * ```
 *
 * A server that wants only the providers this package ships names the
 * package in its config and gets {@link effects}, which is this with nothing
 * added.
 */
export let spawning =
  (o: Opts = {}) => (host: Host, options: Options = {}): Handlers => {
    if (options.starts === false) return {}
    let report = reporting(o, host)
    let opts: Opts = {
      ...options,
      ...o,
      signal: host.stopping,
      report,
      detach: detaching(o, host),
      reveal: revealing(o, host),
    }
    let admit = o.admit ??
      reserving(o.room ?? managedRoom, undefined, o.clock?.now)
    return {
      spawn_complete: async (e) => {
        let entry = await one(host.graph, e.entity.eid)
        let session = comp(entry, 'entry')?.session
        if (session) await complete(host.graph, String(session), true)
      },
      // The request. A `using` recorded on an `ask` row says what was
      // served, not what is wanted. A session whose run is going is told when
      // that run ends (./run.ts); one whose run is over carries on its thread;
      // one whose start a process that is over cut off starts again, so this
      // effect run again after its worker died finishes what it began.
      // A start the machine has no room for waits in the pool, pending, and
      // asks again (T-1463): the fleet slows down rather than falling over.
      spawn_start: ranked(async (e, _tx, _write, attempt) => {
        let entry = await one(host.graph, e.entity.eid)
        if (!requestOf(entry)) return
        let session = String(comp(entry, 'entry')?.session ?? '')
        if (!session) return
        let defer = attempt?.defer
        // Reporting a pid does not account for a run's growing memory yet.
        // The pool keeps the queued start pending while room is reserved.
        await start(
          host.graph,
          session,
          opts,
          defer && (async () => {
            let room = await admit()
            let full = (typeof room == 'boolean' ? room : fits(room))
              ? undefined
              : typeof room == 'boolean'
              ? 'Waiting for machine room'
              : `Waiting for machine room (${describeRoom(room)})`
            let ask = {
              lane: 'machine room',
              now: o.clock?.now() ?? Date.now(),
            }
            // The pool has already put the starts in order.
            let told = await asking(host.graph, session, {
              ...ask,
              full,
              first: true,
            })
            if (!told) return true
            if (told.over) return false
            await defer(WAIT, told.why)
            await waitBehind(host.graph, session, { ...ask, full: told.why })
            return false
          }),
        )
      }, priority(host.graph)),
      // Kill. A `stop` on an entry only marks the end of a transcript; only
      // a `stop` on the entity that is running a process means kill it.
      spawn_stop: async (e) => {
        let row = await one(host.graph, e.entity.eid)
        if (!row?.[PROCESS] || row[EXIT] != null) return
        let killing = down(host.graph, e.entity.eid, opts).catch(report)
        opts.detach?.(killing)
      },
    }
  }

/** The handlers, with the providers this package ships. */
export let effects: (host: Host, options?: Options) => Handlers = spawning()
