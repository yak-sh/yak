// One leased heal service follows tracker query answers. Sync owns reconnects;
// each pass reads the present answer again, so neither a failed box write nor
// a failed tracker mark loses work.
//
// A failure is reported at once where it is caught, tagged with its step: the
// read of the box's owed work, opening a tracker, its read by id, a mark, a
// bug's reconcile. The same failure at the same step again, pass after pass
// or bug after bug, is the same bug and is not reported again; the first time
// the step succeeds, a line says so, and a failure after that reports anew.
// A platform tracker that could not answer for now (`Unavailable`) is a line
// instead, as it is to the tracker's own poll (@yaks/tracker/poll): only one
// still not answering that step after OUTAGE is reported, once.

import {
  type Client,
  client,
  type ClientOpts,
  type Watch,
  WriteRefused,
} from '@yaks/client'
import { sleep } from '@yaks/effects'
import { answered, failing, type Outage } from '@yaks/effects/outage'
import { type Clock, heard } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { accountHome, type Runner } from '@yaks/model'
import * as systemProcess from '@yaks/process/system'
import {
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { cached } from '@yaks/session/usage'
import { trackerDoc } from '@yaks/tracker/vocab'
import { changes, OUTAGE, poll, pollThread } from '@yaks/tracker/poll'
import {
  type Remote,
  spaces as listed,
  Unavailable,
} from '@yaks/tracker/remote'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { follow, owed, type Settle, waited } from './follow.ts'
import type { Options as FixOptions } from './fix.ts'
import { incidents, type Report, twins } from './incidents.ts'
import { hurts, priority, rate } from './pressure.ts'

export { follow, taskEid } from './follow.ts'

/** A tracker's open bugs, its acknowledged write door, and a read of any of
 * its bugs by id, on the same client. */
export type Tracker =
  & Pick<Watch, 'query' | 'value' | 'ready' | 'subscribe' | 'close'>
  & {
    refused?: string
    mutate: Client['mutate']
    /** the bugs among `eids`, whatever their marks, asked once */
    get: (eids: string[]) => Promise<Bundle[]>
  }

// A tracker answers its open bugs, carrying what reconciling one reads, so
// the answer costs what its open bugs cost. A resolved or archived bug is
// asked for by id while work here is still open about it (`owed`).
let followed = '.bug.status=open ?doc ?during ?regressed ?taken'
let named = (eids: string[]) =>
  `.bug .entity.eid=${
    eids.join(',')
  } ?doc ?during ?regressed ?resolved ?archived ?taken`

/** How long a tracker may take to answer a read by id, in ms. */
const ASK = 30_000

/** How the platform tracker is named among the followed trackers. */
export const PLATFORM = 'yaks.app'

/** The service's config and injectable graph and clock doors. */
export type Options = FixOptions & {
  /** Base URLs of tracker graphs; no tracker is followed unless named. */
  trackers?: string[]
  /** The platform tracker Worker, the same `{url, secret}` as
   * @yaks/tracker's own `remote`: polled, and followed before the trackers,
   * and each space's tracker it lists after it. */
  remote?: Remote
  /** The global eids of the spaces whose trackers are followed beside the
   * platform's (default: the platform tracker's list of them), asked each
   * periodic pass. */
  spaces?: () => Promise<string[]>
  /** Time between passes when no tracker answer changed, in ms (default
   * 60000): re-check task marks, fixer slots, cooldown and plan capacity. */
  every?: number
  /** Open a live tracker query and write door, `scope` naming a space's
   * tracker on yaks.app; defaults to the headless client and the poll. */
  open?: (url: string, scope?: string) => Tracker
  /** Pause between passes; defaults to an abortable sleep. */
  wait?: typeof sleep
  /** A step that failed succeeding again (default `console.warn`). */
  log?: (line: string) => void
}

// The replica holds the follower's answer and marks, never tracker intake,
// tools, mail or effects. Their declarations belong to the tracker host.
let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let vocab = loadVocab([
  pick(kernelDoc, 'entity', 'resolved', 'archived'),
  provenanceDoc,
  pick(docDoc, 'doc'),
  pick(
    trackerDoc,
    'bug',
    'during',
    'regressed',
    'taken',
    'resolved',
    'fix_attempt',
  ),
], [kernelKeywords])

/** A headless tracker subscription. Closing it releases the whole client. */
export let track = (
  url: string,
  { clock, ...options }: ClientOpts & { clock?: Clock } = {},
): Tracker => {
  let remote = client(vocab, [], {
    ...options,
    url,
    vault: false,
    wireVault: false,
  })
  // Reads by id still unanswered, each failed when the tracker closes.
  let asking = new Set<(error: Error) => void>()
  // A read by id is a watch the server answers, closed at its first answer.
  // One the tracker cannot answer within `ASK` of time this thread could hear
  // it fails, and a later pass asks again.
  let get = (eids: string[]) =>
    new Promise<Bundle[]>((resolve, reject) => {
      let watch = remote.watch(named(eids), { evaluate: 'server' })
      let off = () => {}
      let end = (settle: () => void) => {
        off()
        late()
        asking.delete(fail)
        watch.close()
        settle()
      }
      let fail = (error: Error) => end(() => reject(error))
      let answered = () =>
        watch.refused
          ? fail(new Error(watch.refused))
          : watch.ready && end(() => resolve(watch.value))
      let late = heard(
        ASK,
        () => fail(new Error(`${url} did not answer a read by id in time`)),
        clock,
      )
      asking.add(fail)
      off = watch.subscribe(answered)
      answered()
    })
  try {
    let watch = remote.watch(followed, { evaluate: 'server' })
    return {
      get query() {
        return watch.query
      },
      get value() {
        return watch.value
      },
      get ready() {
        return watch.ready
      },
      get refused() {
        return watch.refused
      },
      subscribe: watch.subscribe,
      mutate: remote.mutate,
      get: (eids) => eids.length ? get(eids) : Promise.resolve([]),
      close: () => {
        for (let fail of asking) fail(new Error(`${url} closed`))
        remote.close()
      },
    }
  } catch (error) {
    remote.close()
    throw error
  }
}

/** Follow named trackers until shutdown, or take one pass with an aborted signal. */
export let service = async (
  host: { graph: Graph } & Pick<Host, 'report'>,
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  // The platform's bugs reach people, so they take fixer slots first. Its
  // answer is keyed and linked as `yaks.app`, since the Worker's address is
  // no page anyone can open.
  let platform = options.remote?.url ? PLATFORM : undefined
  let trackers = [...new Set(options.trackers ?? [])]
  if (!platform && !trackers.length) return
  // Each space's tracker on yaks.app follows the platform's, keyed by its
  // scope, and joins once the platform lists it.
  let scopes = new Map<string, string>()
  let keyOf = (scope: string) => `${PLATFORM} space ${scope}`
  let thread = options.remote && !options.open
    ? pollThread(options.remote)
    : undefined
  let feed = thread && changes(thread, {
    every: options.every && Math.min(options.every, 30_000),
    report: (error) => void report(error, 'tracker line'),
  })
  let list = options.spaces ?? feed?.scopes ?? (() => listed(options.remote!))
  let urls = () => [
    ...platform ? [platform, ...scopes.keys()] : [],
    ...trackers,
  ]
  let once = signal.aborted
  let every = options.every ?? 60_000
  let watches = new Map<string, Tracker>()
  let heard = new Set<string>()
  let reconcile = follow(host.graph, {
    subscriptionAvailable: async (using, now) =>
      !!(await subscriptionUsing(
        host.graph,
        using,
        NATIVE_SUBSCRIPTIONS,
        now,
        cached,
        (runner) => accountHome(runner as Runner, systemProcess.env.get),
      )).using,
    ...options,
  })
  // A changed tracker answer only replays the rows that moved. Local task
  // and lifecycle changes, and time-based gates, are retried by the bounded
  // periodic pass. Replaying every open bug for each new hit made cap checks
  // spend the whole worker on the same fixer transcripts.
  let replayed = new Map<string, string>()
  // Open bugs and those whose departure still needs a terminal mark read.
  let members = new Map<string, Set<string>>()
  let whole = -Infinity
  // A changed answer ends the wait at once; the timer re-checks tasks and gates.
  let nudge = () => {}
  let changed = () => new Promise<void>((wake) => nudge = wake)
  let now = options.now ?? Date.now
  let log = options.log ?? console.warn
  let report = async (error: unknown, step: string) => {
    try {
      let tags = { package: '@yaks/heal', step }
      if (host.report) await host.report(error, { tags })
      else console.error(`@yaks/heal ${step} —`, error)
    } catch { /* a reporting failure cannot stop recovery */ }
  }
  // The failure each step last reported and since when
  // (@yaks/effects/outage), by the step and what it was about (a tracker, a
  // bug), while that step keeps failing; and the failures already told, so
  // one caught again further out is not.
  let failures = new Map<string, Outage>()
  let told = new WeakSet<object>()
  let fail = async (step: string, about: string, error: unknown) => {
    if (told.has(Object(error))) return
    if (Object(error) === error) told.add(error as object)
    let key = `${step} ${about}`
    let down = error instanceof Unavailable
    let { outage, fresh, stayed } = failing(failures.get(key), now(), {
      cause: String(error),
      limit: down ? OUTAGE : undefined,
    })
    failures.set(key, outage)
    if (!down) {
      if (fresh) await report(error, step)
    } else if (stayed != null) {
      await report(
        Error(`${about} has not answered ${step} for ${stayed} ms`, {
          cause: error,
        }),
        step,
      )
    } else if (fresh) {
      log(
        `@yaks/heal — ${step} of ${about}: ${error}; the next pass asks again`,
      )
    }
  }
  let fine = (step: string, about: string) => {
    let key = `${step} ${about}`, was = failures.get(key)
    let lasted = answered(was, now())
    if (lasted == null) return
    failures.delete(key)
    log(
      `@yaks/heal — ${step} of ${about} succeeds again after ${lasted} ms of ${was?.cause}`,
    )
  }
  // A failed mark is told as the mark's, not its bug's reconcile.
  let marks =
    (url: string, mutate: Tracker['mutate']): Tracker['mutate'] =>
    async (...args) => {
      try {
        let done = await mutate(...args)
        fine('mark', url)
        return done
      } catch (error) {
        await fail('mark', url, error)
        throw error
      }
    }
  // The space trackers' polls share one thread for their signed doors.
  let open = options.open ??
    ((url: string, scope?: string) =>
      url == PLATFORM
        ? poll(options.remote!, followed, {
          every: options.every && Math.min(options.every, 30_000),
          report: (error) => void report(error, 'tracker poll'),
          log: options.log,
          scope,
          doors: thread,
          version: feed?.version,
          empty: feed?.empty,
          moved: feed?.subscribe,
        })
        : track(url, {
          // A refused mark is the tracker refusing heal's own write: an
          // Error that names the refusal, never its bare body.
          report: (trouble) => {
            void report(
              trouble.refused
                ? new WriteRefused(trouble.sent, trouble.refused)
                : trouble.error,
              'tracker sync',
            )
          },
        }))
  let stopped = () => !once && signal.aborted
  let settling = async (
    settle: Settle,
    bug: Bundle,
    key: string,
    row?: string,
  ) => {
    try {
      await settle(bug)
      if (row) replayed.set(key, row)
      fine('reconcile', key)
      return true
    } catch (error) {
      replayed.delete(key)
      await fail('reconcile', key, error)
      return false
    }
  }
  let openReports = (): Report[] =>
    urls().flatMap((name) => {
      let scope = scopes.get(name)
      let watch = watches.get(name)
      return (watch?.ready ? watch.value : []).map((bug) => ({
        bug,
        url: scope ? PLATFORM : name,
        scope,
      }))
    })
  let readHistory = async (scan: boolean) => {
    let owing: string[] = []
    if (scan) {
      // Recover a closure that happened while the follower was offline.
      try {
        owing = await owed(host.graph)
        fine('owed read', 'the box')
      } catch (error) {
        await fail('owed read', 'the box', error)
      }
      let known = new Set([...members.values()].flatMap((held) => [...held]))
      owing = owing.filter((eid) => !known.has(eid))
    }
    let histories = await Promise.all(
      urls().map(async (name) => {
        if (stopped()) return
        let watch = watches.get(name)
        let seen = members.get(name)
        if (!watch?.ready || !seen) return
        let held = new Set(watch.value.map((bug) => bug.entity.eid))
        let left = [...seen].filter((eid) => !held.has(eid))
        let asked = [...new Set([...left, ...owing])].filter((eid) =>
          !held.has(eid)
        )
        if (!asked.length) return
        try {
          let rows = await watch.get(asked)
          if (stopped() || watches.get(name) != watch || !watch.ready) return
          fine('read by id', name)
          return {
            name,
            watch,
            seen,
            left,
            closed: rows.filter((bug) => bug.resolved || bug.archived),
          }
        } catch (error) {
          if (!stopped()) await fail('read by id', name, error)
        }
      }),
    )
    let reports = openReports()
    for (let found of histories) {
      if (!found) continue
      let { name, closed } = found
      let scope = scopes.get(name)
      reports.push(
        ...closed.map((bug) => ({ bug, url: scope ? PLATFORM : name, scope })),
      )
    }
    let groups = incidents(reports, now())
    for (let found of histories) {
      if (stopped()) return
      if (!found) continue
      let { name, watch, seen, left, closed } = found
      let scope = scopes.get(name)
      try {
        let settle = await reconcile(
          closed,
          scope ? PLATFORM : name,
          { mutate: marks(name, watch.mutate), get: watch.get },
          scope,
          scope || name == PLATFORM ? groups : undefined,
        )
        let retry = new Set<string>()
        for (let bug of closed) {
          if (stopped()) return
          let eid = bug.entity.eid
          if (watch.value.some((open) => open.entity.eid == eid)) continue
          if (!await settling(settle, bug, `${name} ${eid}`)) {
            retry.add(eid)
          }
        }
        let held = new Set(watch.value.map((bug) => bug.entity.eid))
        for (let eid of left) {
          if (!held.has(eid) && !retry.has(eid)) seen.delete(eid)
        }
        fine('reconcile', name)
      } catch (error) {
        if (stopped()) return
        await fail('reconcile', name, error)
      }
    }
  }
  let history: Promise<void> | undefined
  let historyDue = false
  try {
    do {
      let moved = changed()
      let began = now()
      let all = began - whole >= every
      let covered = true
      let departed = false
      if (platform && (all || feed)) {
        try {
          for (let scope of await list()) scopes.set(keyOf(scope), scope)
          fine('space list', PLATFORM)
        } catch (error) {
          covered = false
          await fail('space list', PLATFORM, error)
        }
      }
      // Take a cross-scope view before deciding which tracker owns the work.
      let upcoming: { name: string; watch: Tracker; scope?: string }[] = []
      // Every tracker's due bugs, settled together below.
      let queue: {
        bug: Bundle
        key: string
        row: string
        turn: string
        pace: number
        hurts: number
        since: string
        waiting: boolean
        lead: boolean
        settle: Settle
      }[] = []
      for (let name of urls()) {
        if (stopped()) return
        let scope = scopes.get(name)
        let url = scope ? PLATFORM : name
        let step = 'open'
        try {
          let watch = watches.get(name)
          if (!watch) {
            watch = open(url, scope)
            watch.subscribe(() => {
              heard.add(name)
              nudge()
            })
            watches.set(name, watch)
          }
          if (watch.refused) {
            watch.close()
            watches.delete(name)
            throw new Error(watch.refused)
          }
          fine('open', name)
          if (!watch.ready) {
            covered = false
            // Until the platform's first poll settles, no other tracker's bug
            // takes a fixer slot; a poll always settles, answered or failed.
            if (name == platform && !once && !heard.has(name)) break
            continue
          }
          let held = new Set(watch.value.map((bug) => bug.entity.eid))
          let seen = members.get(name)
          if (!seen) members.set(name, held)
          else {
            for (let eid of seen) {
              if (held.has(eid)) continue
              replayed.delete(`${name} ${eid}`)
              departed = true
            }
            for (let eid of held) seen.add(eid)
          }
          upcoming.push({ name, watch, scope })
        } catch (error) {
          covered = false
          await fail(step, name, error)
        }
      }
      let reports = openReports()
      let groups = incidents(reports, began)
      let alike = twins(reports)
      let refresh = new Set<string>()
      let pending = upcoming.map(({ name, watch, scope }) => ({
        name,
        watch,
        scope,
        rows: watch.value.map((bug) => {
          let key = `${name} ${bug.entity.eid}`
          let group = groups.get(bug.entity.eid)
          let tracked = bug.bug as Record<string, unknown>
          let row = JSON.stringify([
            tracked.fault,
            tracked.hits,
            tracked.first,
            tracked.last,
            tracked.minutes,
            group?.id,
            group?.peers,
            group?.lead,
            bug.doc,
            bug.regressed,
            bug.taken,
          ])
          if (group && (all || replayed.get(key) != row)) refresh.add(group.id)
          return { bug, key, row, group }
        }),
      }))
      for (let { name, watch, scope, rows } of pending) {
        try {
          let due = rows.filter(({ key, row, group }) =>
            all || replayed.get(key) != row || group && refresh.has(group.id)
          )
          if (!due.length) continue
          let settle = await reconcile(
            due.map(({ bug }) => bug),
            scope ? PLATFORM : name,
            { mutate: marks(name, watch.mutate), get: watch.get },
            scope,
            name == PLATFORM || scope ? groups : undefined,
            alike,
          )
          for (let { group, ...each } of due) {
            queue.push({
              ...each,
              settle,
              turn: await settle.turn(each.bug),
              pace: group?.pace ?? rate(each.bug, began),
              hurts: hurts(each.bug, !scope && name != PLATFORM),
              since: String(
                (each.bug.regressed as Comp | undefined)?.at ??
                  (each.bug.bug as Comp).first ?? '',
              ),
              waiting: group?.waiting ?? waited(each.bug),
              lead: group?.lead ?? true,
            })
          }
        } catch (error) {
          covered = false
          await fail('reconcile', name, error)
        }
      }
      // Waiting people go first, then active incidents by their hit rate. A
      // bug no fixer has had since it opened goes before one that has, so a
      // fixer that fails again, or wakes at each deploy, cannot keep the rest
      // waiting. Then who it hurts, then whose turn was longest ago, then the
      // one open longest.
      queue.sort((a, b) =>
        Number(b.lead) - Number(a.lead) ||
        Number(b.waiting) - Number(a.waiting) ||
        (priority(Math.max(a.pace, b.pace)) < 1 ? b.pace - a.pace : 0) ||
        Number(!!a.turn) - Number(!!b.turn) ||
        a.hurts - b.hurts ||
        a.turn.localeCompare(b.turn) ||
        a.since.localeCompare(b.since)
      )
      for (let { bug, key, row, settle } of queue) {
        if (stopped()) return
        await settling(settle, bug, key, row)
      }
      if (all && covered) whole = began
      // A single history pass can be in flight. Even when a tracker is slow
      // to answer it, watch changes still reach the fair open-bug queue.
      historyDue ||= all
      if (!history && (historyDue || departed)) {
        history = readHistory(historyDue).finally(() => history = undefined)
        historyDue = false
        if (once) await history
      }
      if (signal.aborted) return
      // A flood of hits changes the answer constantly, so passes begin at
      // least a second apart; news after a quiet spell starts one at once.
      let wait = options.wait ?? sleep
      await Promise.race([
        wait(every, signal),
        moved.then(() => wait(Math.max(0, 1000 - (now() - began)), signal)),
      ])
    } while (!signal.aborted)
  } finally {
    for (let watch of watches.values()) watch.close()
    feed?.close()
    thread?.close()
    await history
  }
}
