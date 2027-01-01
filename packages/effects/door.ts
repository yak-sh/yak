// The store's side of a worker that opens no graph (./work.ts). A worker asks
// for runs its code can take, keeps its claim alive, and answers each with
// what to write. The store judges every claim, by its own clock and from its
// own rows.
//
// A claim through this door always writes and checks the lease, whatever the
// store's own pool does. A `singleOwner` pool writes none and ignores them, so
// it and the workers share a store by having no handler in common: that pool
// skips the runs it has no code for. A resource's slots are counted from the
// rows too, so its handlers belong all to workers or all to such a pool.
import { abandoned } from './abandon.ts'
import { ending } from './cleanup.ts'
import type {
  Access,
  ApplyOpts,
  Below,
  Bundle,
  Comp,
  Eid,
  ReadOpts,
  ReadTx,
  WriteOpts,
} from '@yaks/graph'
import { backoff, groupBy, system } from '@yaks/fp'
import { Refused, Stale } from '@yaks/graph/errors'
import { token as tokenOf } from '@yaks/graph/sha256'
import {
  and,
  eq,
  every,
  limit as window,
  line,
  list,
  present,
} from '@yaks/query'
import { decode, stringify } from '@yaks/vocab/wire'
import { type Failure, retryOf } from './perform.ts'
import { capacity } from './capacity.ts'
import { except, firstPending, owing, ready } from './ready.ts'
import {
  claimTags,
  eventOf,
  final,
  FREED,
  interrupted,
  judged,
  missed,
  said,
  stamp,
} from './run.ts'
import { type PoolOpts, TRIES } from './pool.ts'
import { late, LONG, type Times, times } from './times.ts'
import type { Parking } from './park.ts'
import type { Report, Slot } from './registry.ts'
import { marked } from './write.ts'

/** What a worker asks for: runs of these handlers, at most `n`. */
export type Ask = {
  handlers: string[]
  /** how many it has room for (default 1) */
  n?: number
  /** the worker, which its claims name */
  owner: Eid
  /** the code it runs: a run cut off under other code goes again as the same
   * attempt (`PoolOpts.version`) */
  version?: string
  /** by handler, the dependency it still lacks: runs deferred for that reason
   * stay in the queue */
  waiting?: Record<string, string>
  /** by `fifo` handler, the run its rank puts first (./registry.ts `ranked`):
   * only the worker has the code that ranks them. Unnamed, the oldest is. */
  first?: Record<string, Eid>
  /** the runs it is still running. A store that could not be written for longer
   * than a lease finds their claims lapsed, and the worker that asks must not
   * take its own run again beside itself: it renews them instead. */
  running?: Eid[]
  /** with nothing to take, how long (ms) the store parks the claim for a run a
   * commit leaves (./park.ts) */
  park?: number
  /** the worker is leaving: it takes nothing, and its parked claim is
   * answered */
  leaving?: boolean
}

/** A run a worker holds. */
export type Claimed = {
  run: Eid
  /** what the worker's renewals and its answer prove the claim with */
  token: string
  /** how long the claim stands from now, in ms: renew before then */
  hold: number
  /** the most attempts this run gets */
  tries: number
  /** the run's row as claimed */
  effect: Comp
  /** its target as the store holds it; absent where it has gone */
  target?: Bundle
}

/** How a run ended: its writes, and a failure or a deferral where it has
 * either. With neither, the run is done. */
export type Answer = {
  bundles?: Bundle[]
  failure?: {
    error: string
    stack?: string
    retry?: Failure
    /** it was reported where it failed, so the store's reporter adds nothing
     * (@yaks/tracker/report `counted`) */
    counted?: true
  }
  /** try again no sooner than this many ms from now, as the same attempt */
  defer?: { ms: number; reason?: string }
  /** how long the handler ran, in ms, by the worker's clock */
  ran?: number
}

/** What an answered run came to. */
export type Ended = 'done' | 'pending' | 'failed'

/** The verbs a store serves its workers. Each past `claim` throws `Stale` on
 * the run's `effect.lease_token` once the claim is no longer the caller's,
 * and then writes nothing. */
export type Door = {
  claim: (ask: Ask) => Promise<Claimed[]>
  /** Hold the claim longer. `progressed` also counts the next failure as the
   * run's first (`Attempt.progressed`). */
  renew: (run: Eid, token: string, progressed?: boolean) => Promise<void>
  /** Write before the run ends, and keep the claim: what must be on record
   * before the handler reaches outside. Trusted unless `how` says not. */
  land: (
    run: Eid,
    token: string,
    bundles: Bundle[],
    how?: Landing,
  ) => Promise<Bundle[]>
  /** Write what the run answered and settle it, in one apply. Writes the
   * graph refuses are this attempt's failure. */
  answer: (run: Eid, token: string, answer: Answer) => Promise<Ended>
}

/** How a landed write is made. Over the wire a `receipt` is the store's own
 * wording of the answer written ({@link doors}), whatever the worker's says. */
export type Landing =
  & Omit<WriteOpts, 'branch'>
  & Pick<ApplyOpts, 'receipt'>
  & {
    /** Written as code calling the store's own graph writes, not as a
     * handler's `write`: it counts no generation deeper, so a chain of such
     * writes, as a conversation's steps are, never reaches the depth past
     * which a commit owes nothing. */
    own?: boolean
  }

/** Whether `err` says a worker's claim on `run` is no longer its own. */
export let lapsed = (err: unknown, run: Eid): boolean =>
  err instanceof Stale && err.eid == run && err.comp == 'effect'

/// dormant(Object.assign(new Error('in the trash'), { dormant: true })) -> true
/// dormant(new Error('no route')) -> false
/** Whether `err` is a store saying it sleeps, as an app's does in the trash.
 * It takes nothing until it is woken, and its runs wait there: one a worker
 * held is ready again once its claim lapses. */
export let dormant = (err: unknown): boolean =>
  err instanceof Error && 'dormant' in err && err.dormant === true

// The most runs one claim looks at, past those it takes: settling a backlog
// of spent ones is several claims' work.
let PAGE = 32

// How long no run may start late before a late one is a new wait (ms).
let QUIET = 60_000

// A ready run as a claim picks it, with the resource it needs a slot of.
type Picked = { b: Bundle; room?: { key: string; left: number; below?: Below } }

// The claim one is to be written under.
type Held = {
  run: Eid
  row: Comp
  token: string
  was: Comp
  patch: Comp
  room?: Picked['room']
}

// The longest a kind of run waited in one claim, and which run that was.
type Slow = { run: Eid; row: Comp; waited: number }

// What a claim has cost so far: the ms spent finding ready runs, writing their
// claims and reading what they are about, and all of it said.
type Cost = { found: number; wrote: number; read: number; said: () => string }

/** When a run a person waits on last started late, by the store's clock. */
export type Lag = { at?: number }

type Opts = Partial<PoolOpts> & {
  slots: () => Slot[]
  report: Report
  /** the effects a person waits on: a run of one that starts over five
   * seconds late is reported */
  realtime?: ReadonlySet<string>
  /** where runs' times are counted, for a host that makes a door a request */
  times?: Times
  /** the workers that have asked for runs, kept likewise */
  seen?: Set<string>
  /** the last late start, kept likewise */
  lag?: Lag
  /** where a claim waits for runs, for a store whose commits serve it */
  parked?: Parking
}

// The longest one claim is parked (ms), whatever it asks.
let PARKED = 60_000

/** The door over one graph, whose declared effects `slots` lists. */
export let door = (g: Access, opts: Opts): Door => {
  let clock = () => (opts.clock ?? system).now()
  let hold = opts.lease ?? 60_000
  let wait = opts.backoff ?? backoff
  let mint = opts.mint ?? (() => crypto.randomUUID() as Eid)
  let freely = opts.free ?? (<T>(write: () => Promise<T>) => write())
  let spans = opts.times ?? times({
    now: clock,
    free: opts.free,
    report: (err) => opts.report(err, { handler: 'effect_hour' }),
  })
  let slotOf = (name: unknown) =>
    opts.slots().find((s) => s.effect && s.id == name)
  let limit = (s?: Slot) => s?.effect?.tries ?? opts.tries ?? TRIES
  let tell = (
    err: unknown,
    run: Eid,
    row: Comp,
    tags?: Record<string, string>,
  ) =>
    opts.report(err, {
      handler: String(row.handler),
      event: eventOf(run, row),
      slot: slotOf(row.handler),
      ...tags ? { tags } : {},
    })

  // A patch, or the erasure, of a run under its claim.
  let guarded = (run: Eid, was: Comp, write: Partial<Bundle>): Bundle => ({
    ...write,
    entity: { eid: run },
    $was: {
      effect: Object.fromEntries(
        Object.entries(was).map(([k, v]) => [k, tokenOf(v ?? null)]),
      ),
    },
  })
  // The runs these wrote, in one transaction; none where a claim has moved on.
  let swapped = async (
    writes: Bundle[],
    below?: Below,
  ): Promise<Set<Eid> | undefined> => {
    try {
      return new Set(await g.book(writes, undefined, below))
    } catch (err) {
      if (err instanceof Stale) return
      throw err
    }
  }
  let swap = async (
    run: Eid,
    was: Comp,
    write: Partial<Bundle>,
    below?: Below,
  ): Promise<boolean> =>
    !!(await swapped([guarded(run, was, write)], below))?.has(run)

  // A worker asking for the first time may replace one that died, whose claims
  // would otherwise stand until they expire. What it held is let go, and judged
  // as any interrupted run is.
  let seen = opts.seen ?? new Set<string>()
  let lag = opts.lag ?? {}
  let inherit = async ({ owner, handlers }: Ask) => {
    if (!opts.gone || seen.has(owner) || !handlers.length) return
    let held = await g.read(and(
      eq('effect.handler', list(...handlers)),
      eq('effect.state', 'pending'),
      present('effect.lease_owner'),
      every(),
    ))
    let by = groupBy(held, (b) => String((b.effect as Comp).lease_owner))
    for (let [holder, runs] of by) {
      if (holder == owner || !await opts.gone(holder)) continue
      for (let b of runs) {
        let { lease_token } = b.effect as Comp
        await swap(b.entity.eid, { lease_token }, { effect: { ...FREED } })
      }
    }
    seen.add(owner)
  }

  // The run as its holder left it, or `Stale` where the claim has moved on.
  let mine = async (run: Eid, token: string): Promise<Comp> => {
    let [found] = await g.outside.get([run], ['effect'])
    let row = found?.effect as Comp | undefined
    if (!token || row?.state != 'pending' || row.lease_token != token) {
      throw new Stale(run, 'effect', 'lease_token', row?.lease_token ?? null)
    }
    return row
  }
  // An apply under the claim. A guard on a deleted entity's component is
  // passed over (@yaks/graph guard.ts), so it also says the run still stands.
  let under = async (
    run: Eid,
    token: string,
    row: Comp,
    bundles: Bundle[],
    settle: Partial<Bundle> = {},
    { own, ...how }: Landing = {},
  ): Promise<Bundle[]> => {
    let held: Bundle = {
      ...settle,
      entity: { eid: run },
      $was: {
        effect: { lease_token: tokenOf(token) },
        tombstone: { '': tokenOf(null) },
      },
    }
    let deep = own ? 0 : Number(row.generation ?? 0) + 1
    let batch = marked([held, ...bundles], deep)
    try {
      let applied = await g.apply(batch, { trusted: true, ...how })
      return applied.filter((b) => b.entity.eid != run)
    } catch (err) {
      // Erased since it was read, the run is refused as naming nothing.
      if ((err as { eid?: Eid } | null)?.eid == run) {
        throw new Stale(run, 'effect', 'lease_token', null)
      }
      throw err
    }
  }

  // The writes, then how the run stands: one apply, or the run's own write
  // through storage alone where there are none (`Graph.book`).
  let settle = async (
    run: Eid,
    token: string,
    row: Comp,
    bundles: Bundle[],
    write: Partial<Bundle>,
  ) => {
    if (bundles.length) return void await under(run, token, row, bundles, write)
    if (!await swap(run, { lease_token: token }, write)) {
      throw new Stale(run, 'effect', 'lease_token', null)
    }
  }
  let fail = async (
    run: Eid,
    token: string,
    row: Comp,
    bundles: Bundle[],
    err: unknown,
  ): Promise<Ended> => {
    let hint = retryOf(err)
    let { last, attempts, patch } = missed({
      tries: Number(row.attempts),
      limit: limit(slotOf(row.handler)),
      error: said(err),
      hint,
      now: clock(),
      wait,
    })
    await settle(run, token, row, bundles, {
      effect: { ...patch, attempts, ...FREED },
    })
    // One that asks to be tried again is expected until nothing will.
    if (last || !hint) tell(last ? final(err) : err, run, row)
    return last ? 'failed' : 'pending'
  }

  // The claim one ready run is to be held under, or what stops it written down.
  let judge = async (
    { b, room }: Picked,
    ask: Ask,
  ): Promise<Held | undefined> => {
    let run = b.entity.eid, row = b.effect as Comp
    // A due time on a held claim is a deliberate handoff, good once its
    // process has gone.
    if (
      row.next && row.lease_owner && opts.gone &&
      !await opts.gone(String(row.lease_owner))
    ) return
    let s = slotOf(row.handler)
    let verdict = judged(row, {
      limit: limit(s),
      safe: s?.effect?.idempotent != false,
      version: ask.version,
      now: clock(),
      wait,
    })
    let was = {
      lease_token: row.lease_token,
      lease_expiry: row.lease_expiry,
      attempts: row.attempts,
    }
    if ('failed' in verdict) {
      let error = verdict.failed
      let effect = { state: 'failed', error, next: null, ...FREED }
      if (await swap(run, was, { effect })) {
        tell(
          new Error(`${row.handler}: ${error}`),
          run,
          row,
          claimTags(row, ask.version),
        )
        let gen = Number(row.generation ?? 0) + 1
        await abandoned(
          s,
          run,
          row,
          g.outside,
          (bundles) => g.apply(marked(bundles, gen), { trusted: true }),
          opts.report,
        )
      }
      return
    }
    if ('next' in verdict) {
      await swap(run, was, { effect: { ...verdict, ...FREED } })
      return
    }
    let token = mint()
    let patch = {
      ...verdict,
      ...row.next ? { next: null } : {},
      ...row.resource || room ? { resource: room?.key ?? null } : {},
      ...ask.version ? { version: ask.version } : {},
      lease_owner: ask.owner,
      lease_token: token,
      lease_expiry: stamp(clock() + hold),
    }
    return { run, row, token, was, patch, room }
  }

  // Those of these claims that landed. They are one write, for each write
  // waits its turn on the store's thread; where another worker took one of
  // them the write is refused whole, and each is tried alone. A resource's
  // slots are counted in the transaction that takes one, so those go alone.
  let secure = async (held: Held[]): Promise<Held[]> => {
    let free = held.filter((h) => !h.room)
    let all = free.length > 1 &&
      await swapped(
        free.map(({ run, was, patch }) => guarded(run, was, { effect: patch })),
      )
    let out: Held[] = []
    for (let h of held) {
      let { run, was, patch, room } = h
      let mine = all && !room
        ? all.has(run)
        : await swap(run, was, { effect: patch }, room?.below)
      if (mine) out.push(h)
    }
    return out
  }

  // Claim these ready runs for a worker, and read what each is about.
  let take = async (
    picks: Picked[],
    ask: Ask,
    cost: Cost,
  ): Promise<Claimed[]> => {
    let held: Held[] = []
    for (let pick of picks) {
      let one = await judge(pick, ask)
      if (one) held.push(one)
    }
    let from = clock()
    held = await secure(held)
    let wrote = clock()
    cost.wrote += wrote - from
    if (!held.length) return []
    let tx = g.outside
    let read = async () => {
      let found = await tx.get([
        ...new Set(held.map(({ row }) => String(row.target))),
      ])
      return new Map(found.map((b) => [b.entity.eid, b]))
    }
    let targets = read()
    // Each run that needs its target hears a failed read for itself.
    targets.catch(() => {})
    let slow = new Map<string, Slow>()
    let took = await Promise.all(held.map(async (h) => {
      let { run, row, token } = h
      let effect: Comp = { ...row, ...h.patch }
      let s = slotOf(row.handler)
      try {
        let eid = String(row.target)
        let match = (row.invocation as { match?: string } | undefined)?.match
        let chosen = match
          ? opts.slots().find((x) => x.id == s?.id && x.declaration == match)
          : s
        if (!chosen || chosen.eligible && !await chosen.eligible(eid, tx)) {
          await swap(run, { lease_token: token }, ending(run, row))
          return
        }
        let target = (await targets).get(eid)
        // One cut off had started: the time since it was recorded is mostly
        // its own running, not a wait.
        if (!interrupted(row)) {
          let waited = late(row, clock()), handler = String(row.handler)
          spans.count('waited', handler, waited)
          if (
            waited > LONG && opts.realtime?.has(handler) &&
            waited > (slow.get(handler)?.waited ?? 0)
          ) slow.set(handler, { run, row, waited })
        }
        return { run, token, hold, tries: limit(s), effect, target }
      } catch (err) {
        await fail(run, token, effect, [], err)
      }
    }))
    cost.read += clock() - wrote
    if (slow.size) behind([...slow.values()], cost.said())
    return took.filter((c) => !!c)
  }

  // A queue that is behind makes every run in it late, so the wait is said
  // once, by the claim that found it, and again only after QUIET with none
  // late. The message is the same whichever kinds are late, for a tracker
  // groups by it: its cause names each kind, the longest wait first.
  let behind = (slow: Slow[], spent: string) => {
    let now = clock(), last = lag.at
    lag.at = now
    if (last != null && now - last < QUIET) return
    slow.sort((a, b) => b.waited - a.waited)
    let [{ run, row }] = slow
    let kinds = slow.map(({ row, waited }) =>
      `${row.handler} waited ${Math.round(waited / 1000)} s`
    )
    tell(
      new Error('runs a person waits on are starting late', {
        // Whether their worker asked late, or its claim was slow.
        cause: new Error(
          `${kinds.join(', ')}; the first due ${row.next ?? row.at}; ${spent}`,
        ),
      }),
      run,
      row,
    )
  }

  // What is ready for this claim now, claimed.
  let claimNow = async (ask: Ask) => {
    let asked = clock(), thread = opts.thread?.()
    await inherit(ask)
    let inherited = clock()
    let left = ask.n ?? 1, looks = left + PAGE
    let known = [...new Set(ask.handlers)].filter((name) =>
      !opts.disabled?.includes(name) && slotOf(name)
    )
    let { names } = await owing(g, known)
    let owed = clock()
    let cost: Cost = {
      found: 0,
      wrote: 0,
      read: 0,
      said: () =>
        [
          `its worker asked ${stamp(asked)}`,
          `claims left by dead workers took ${inherited - asked} ms, ` +
          `reading what is owed ${owed - inherited} ms, ` +
          `taking runs ${clock() - owed} ms, ` +
          `${cost.found} ms of it finding them, ` +
          `${cost.wrote} ms writing their claims, ` +
          `${cost.read} ms reading their targets`,
          ...thread ? [thread()] : [],
        ].join('; '),
    }
    if (!names.length) return []
    let slots = names.flatMap((name) => slotOf(name) ?? [])
    let rooms = slots.some((s) => s.effect?.resource)
      ? await capacity(g, slots, clock())
      : undefined
    let waiting = new Map(Object.entries(ask.waiting ?? {}))
    let seen: Eid[] = [...ask.running ?? []]
    let out: Claimed[] = []
    let ahead = async ({ id, effect }: Slot): Promise<Bundle[]> => {
      if ((rooms?.get(id)?.left ?? 1) <= 0) return []
      let now = clock()
      let q = ready([id], { waiting })
      if (!effect?.fifo) {
        return await g.read(
          except({ ...q, clauses: [...q.clauses, window(left)] }, seen),
          { unordered: true, keyed: true, now },
        )
      }
      // A fifo queue has one candidate, ready or not: the run its worker
      // ranks first while nobody holds one, else its oldest.
      let first = ask.first?.[id] ??
        (await firstPending(g, id))?.entity.eid
      if (!first || seen.includes(first)) return []
      if (ask.first?.[id]) {
        let [held] = await g.read(
          line`.effect.handler=${id}&.effect.state=pending&.effect.lease_expiry>${
            stamp(now)
          }&.limit=1`,
          { unordered: true, keyed: true },
        )
        if (held) return []
      }
      return await g.read(q, { eids: [first], keyed: true, now })
    }
    // Each handler's ready runs, asked for together: a worker names dozens of
    // handlers and few have any. A short page holds every ready run, so only
    // a full one, which a backlog may fill, is followed by a read for each.
    let heads = async (peers: Slot[]): Promise<Bundle[][]> => {
      let open = peers.filter(({ id }) => (rooms?.get(id)?.left ?? 1) > 0)
      if (!open.length) return peers.map(() => [])
      let q = ready(open.map((s) => s.id), { waiting })
      let page = await g.read(
        except({ ...q, clauses: [...q.clauses, window(PAGE)] }, seen),
        { unordered: true, keyed: true, now: clock() },
      )
      let by = groupBy(page, (b) => String((b.effect as Comp).handler))
      let queues: Bundle[][] = []
      for (let s of peers) {
        let held = by.get(s.id) ?? []
        let whole = page.length < PAGE && (!held.length || !s.effect?.fifo)
        queues.push(whole ? held : await ahead(s))
      }
      return queues
    }
    let levels = groupBy(slots, (s) => s.effect?.priority ?? 0)
    for (let [, peers] of [...levels].sort(([a], [b]) => a - b)) {
      // Another worker may take what this one read, so it reads again until
      // it is full or nothing is ready.
      while (left > 0 && looks > 0) {
        let from = clock()
        let queues = await heads(peers)
        cost.found += clock() - from
        if (!queues.some((q) => q.length)) break
        // A run from each handler in turn, so no backlog starves another.
        while (left > 0 && looks > 0 && queues.some((q) => q.length)) {
          let picks: Picked[] = []
          let more = () => picks.length < Math.min(left, looks)
          while (more() && queues.some((q) => q.length)) {
            for (let [i, q] of queues.entries()) {
              let room = rooms?.get(peers[i].id)
              if (!more()) break
              if (room && room.left <= 0) q.length = 0
              let b = q.shift()
              if (!b) continue
              if (room) room.left--
              picks.push({ b, room })
            }
          }
          if (!picks.length) break
          looks -= picks.length
          seen.push(...picks.map(({ b }) => b.entity.eid))
          let runs = await take(picks, ask, cost)
          left -= runs.length
          out.push(...runs)
          // One not taken gives its slot back.
          let got = new Set(runs.map((c) => c.run))
          for (let { b, room } of picks) {
            if (room && !got.has(b.entity.eid)) room.left++
          }
        }
      }
    }
    return out
  }

  // A store hears no hang-up from a worker that was killed, so it can answer a
  // parked claim nobody waits on. The runs go first, and those sent to a worker
  // that has gone are freed, as if never claimed.
  let back = async (owner: Eid, sent: Claimed[]) => {
    if (!await opts.gone?.(owner)) return
    for (let { run, token, effect } of sent) {
      await swap(run, { lease_token: token }, {
        effect: { attempts: Number(effect.attempts) - 1, ...FREED },
      })
    }
  }
  let sent = async (ask: Ask) => {
    let out = await claimNow(ask)
    if (out.length) {
      opts.parked?.took(ask.owner, out.map((c) => c.run))
      void back(ask.owner, out).catch((err) =>
        opts.report(err, { handler: 'parked_claim' })
      )
    }
    return out
  }

  return {
    claim: async (ask) => {
      if (ask.leaving) {
        opts.parked?.release(ask.owner)
        return []
      }
      let out = await claimNow(ask)
      if (out.length) {
        opts.parked?.took(ask.owner, out.map((c) => c.run))
        return out
      }
      if (!ask.park || !opts.parked) return out
      return await opts.parked.park(ask, sent, Math.min(ask.park, PARKED))
    },
    renew: async (run, token, progressed) => {
      let row = await mine(run, token)
      // Once a resource claim lapses another run can take its slot, even
      // when nobody took this one.
      let over = row.resource &&
        !(Date.parse(String(row.lease_expiry)) > clock())
      let effect = {
        lease_expiry: stamp(clock() + hold),
        ...progressed ? { attempts: 1 } : {},
      }
      let was = { lease_token: token, lease_expiry: row.lease_expiry }
      if (over || !await swap(run, was, { effect })) {
        throw new Stale(run, 'effect', 'lease_token', null)
      }
    },
    land: async (run, token, bundles, how) =>
      await under(run, token, await mine(run, token), bundles, {}, how),
    answer: async (run, token, answer) => {
      let handler = ''
      let ended = await freely(async () => {
        let row = await mine(run, token)
        handler = String(row.handler)
        let { bundles = [], failure, defer } = answer
        try {
          if (failure) {
            let err = Object.assign(new Error(failure.error), {
              ...failure.stack ? { stack: failure.stack } : {},
              ...failure.retry ? { retry: failure.retry } : {},
              ...failure.counted ? { counted: true } : {},
            })
            return await fail(run, token, row, bundles, err)
          }
          if (defer) {
            if (!(defer.ms > 0 && Number.isFinite(defer.ms))) {
              throw new Refused('an effect deferral needs a positive delay')
            }
            await settle(run, token, row, bundles, {
              effect: {
                state: 'pending',
                next: stamp(clock() + defer.ms),
                waiting: defer.reason ?? null,
                attempts: Math.max(0, Number(row.attempts) - 1),
                ...FREED,
              },
            })
            return 'pending'
          }
          await settle(run, token, row, bundles, ending(run, row))
          return 'done'
        } catch (err) {
          if (lapsed(err, run) || !bundles.length) throw err
          return await fail(run, token, row, [], err)
        }
      })
      if (answer.ran != null) spans.count('ran', handler, answer.ran)
      await spans.save(g)
      return ended
    },
  }
}

/** Where a store serves its {@link Door}, each verb a POST, and the matches a
 * worker's `tx` asks of committed rows. */
export let PATHS = {
  full: '/effects/full',
  claim: '/effects/claim',
  /** `claim` again, for one that waits (./park.ts): a host may carry its
   * answer by a way that sends it at once */
  park: '/effects/park',
  renew: '/effects/renew',
  land: '/effects/land',
  write: '/effects/write',
  answer: '/effects/answer',
  read: '/effects/read',
  bindings: '/effects/bindings',
  rows: '/effects/rows',
  book: '/effects/book',
  scoped: '/effects/scoped',
}

/** A read under options, such as whose sight it is read with: which of the
 * store's reads, and what it is asked. */
export type Scoped = {
  verb: 'read' | 'rows' | 'tx.read' | 'tx.get'
  q?: string
  eids?: Eid[]
  comps?: string[]
  opts: ReadOpts
}

type Said = {
  run: Eid
  token: string
  progressed?: boolean
  bundles: Bundle[]
  answer: Answer
  how?: Omit<Landing, 'receipt'>
  say?: boolean
}

let told = (value: unknown) =>
  new Response(stringify(value), {
    headers: { 'content-type': 'application/json' },
  })

// What `tx.bindings` is asked, as a worker sends it.
type Matching = Parameters<NonNullable<ReadTx['bindings']>>

let matched = async (request: Request, graph: Access) => {
  let [matches, bundles, covers] = await request.json() as Matching
  let { bindings } = graph.outside
  if (!bindings) throw new Error('this store evaluates no bindings')
  return told(await bindings(matches, decode(graph.vocab, bundles), covers))
}

// What a handler's own `tx.read` answers in the store: whole rows, or only the
// components named beside the query. `/query` keeps those the query itself
// names, so a handler reading through it would miss the rest.
let wholly = async (request: Request, graph: Access) => {
  let { q, eids, now, comps } = await request.json() as {
    q: string
    eids?: Eid[]
    now?: number
    comps?: string[]
  }
  return told(
    await graph.outside.read(
      q as never,
      { ...eids ? { eids } : {}, ...now == null ? {} : { now } },
      comps,
    ),
  )
}

// A query's raw rows, and a writer's own bookkeeping such as a lease.
let rowed = async (request: Request, graph: Access) => {
  let { q } = await request.json() as { q: string }
  return told(await graph.rows(q as never))
}

// Every option crosses, or the worker refuses to ask (./work.ts). The path is
// its own, so a store whose code would pass over a screen has no such door,
// and answers no rows rather than rows its reader may not see.
let scoped = async (request: Request, graph: Access) => {
  let { verb, q, eids = [], comps, opts } = await request.json() as Scoped
  let { outside } = graph
  let reads = {
    read: () => graph.read(q as never, opts),
    rows: () => graph.rows(q as never, opts),
    'tx.read': () => outside.read(q as never, opts, comps),
    'tx.get': () => outside.get(eids, comps, opts),
  }
  if (!Object.hasOwn(reads, verb)) throw new Refused(`no read is named ${verb}`)
  return told(await reads[verb]())
}
let booked = async (request: Request, graph: Access) => {
  let { bundles } = await request.json() as { bundles: Bundle[] }
  return told(await graph.book(decode(graph.vocab, bundles)))
}

/** The reads alone, for a graph that owes no runs, such as a branch lent no workers: served,
 * like {@link doors}, only to requests the host trusts. */
export let readDoors: Record<
  string,
  (request: Request, graph: Access) => Promise<Response>
> = {
  [PATHS.read]: wholly,
  [PATHS.bindings]: matched,
  [PATHS.rows]: rowed,
  [PATHS.scoped]: scoped,
}

/** Whether `token` is a claim that still stands at `now`: the holder of what a
 * worker took under its run's token (a lease, a call) is over once it is not. */
export let claimed = async (
  g: Pick<Access, 'read'>,
  token: string,
  now: number,
): Promise<boolean> =>
  (await g.read(line`.effect.lease_token=${token}&?effect`)).some((b) =>
    Date.parse(String((b.effect as Comp).lease_expiry)) > now
  )

/** The door's paths, for a host to serve to requests it trusts and to nobody
 * else (@yaks/api `Options.trusted`): an answer's writes are the store's own.
 * What a verb throws is the host's to answer. `saying` words the receipt of an
 * answer a worker lands; a store without it refuses to. */
export let doors = (
  fx: () => { door: (g: Access) => Door; look?: () => void },
  saying?: (bundles: Bundle[]) => ApplyOpts['receipt'],
): Record<string, (request: Request, graph: Access) => Promise<Response>> => {
  let serve =
    (run: (door: Door, said: Said & Ask) => Promise<unknown>) =>
    async (request: Request, graph: Access) => {
      let said = await request.json() as Said & Ask
      if (said.bundles) said.bundles = decode(graph.vocab, said.bundles)
      if (said.answer?.bundles) {
        said.answer.bundles = decode(graph.vocab, said.answer.bundles)
      }
      return told(await run(fx().door(graph), said) ?? null)
    }
  return {
    [PATHS.claim]: serve((d, ask) => d.claim(ask)),
    [PATHS.park]: serve((d, ask) => d.claim(ask)),
    [PATHS.renew]: serve((d, s) => d.renew(s.run, s.token, s.progressed)),
    [PATHS.land]: serve((d, s) => d.land(s.run, s.token, s.bundles)),
    [PATHS.write]: serve((d, s) => {
      if (s.say && !saying) throw new Error('this store words no receipt')
      let receipt = s.say ? saying!(s.bundles) : undefined
      return d.land(s.run, s.token, s.bundles, {
        ...s.how,
        ...receipt ? { receipt } : {},
      })
    }),
    [PATHS.answer]: serve((d, s) => d.answer(s.run, s.token, s.answer)),
    // A worker holds all it can: the runs it left may want another.
    [PATHS.full]: () => {
      fx().look?.()
      return Promise.resolve(told(null))
    },
    ...readDoors,
    [PATHS.book]: booked,
  }
}
