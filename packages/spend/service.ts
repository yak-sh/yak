/**
 * The tally, as a duty: the module a server imports at `@yaks/spend/service`.
 * Every pass tallies today again, counting only what changed since the last
 * (./counting.ts), and yesterday too for the first hours of a day, while its
 * last requests are still being read in, or when one of them changed since,
 * and every past day marked `untallied` because requests reached it
 * late, as a transcript read in after the fact does (./graph.ts); then it
 * keeps the plans' newest limits (@yaks/session/usage), asking each
 * account's provider for its meters as well, so a window that resets while
 * nothing runs is seen. A
 * page that shows where the tokens went reads these rows, never the
 * requests, so looking costs nothing.
 *
 * It is a loop because a tally is owed as time passes, not when one write
 * commits: a day of requests is thousands of writes, and tallying after each
 * would cost more than the tally saves.
 *
 * @module
 */
import type { Observe } from '@yaks/model/asking'
import type { Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { sleep } from '@yaks/fp'
import { reconcileResets } from './resets.ts'
import { flagUnused } from './unused.ts'
import { type Counter, counter, recompute } from './counting.ts'
import type { News } from '@yaks/graph/storage'
import { after, dayOf, midnight } from './window.ts'
import { meter, read } from '@yaks/session/usage'
import { revealOf, type Vault } from '@yaks/secrets'
import { identityEid } from '@yaks/graph/identity'

// The plans a tally kept by provider, before each account kept its own.
let PROVIDERS = new Set(
  ['claude', 'codex'].map((name) => identityEid('provider', [name])),
)

/** What a config can set for this duty. */
export type Options = {
  /** how long a pass waits for the next, in milliseconds (default ten
   * minutes) */
  every?: number
  /** where claude-status keeps its readings (default `$CLAUDE_USAGE_DIR` or
   * `~/.cache/claude-usage`) */
  usage?: string
}

/** How long a pass waits for the next. */
export let EVERY = 10 * 60 * 1000

/** How often the duty looks for days marked `untallied` between passes, so
 * transcripts read in on a first `yak serve` show within a minute. */
export let LOOK = 60 * 1000

/** How long into a day yesterday is tallied again. */
export let LATE = 3 * 60 * 60 * 1000

// Tally a day: today and yesterday from what is counted of them, any day
// before from its requests, keeping nothing.
let tallied = (g: Graph, counts: Counter, now: number) => (day: string) =>
  day < after(dayOf(now), -1) ? recompute(g, day) : counts.tally(day)

/** One pass: today, yesterday while it may still be arriving, the days
 * requests reached late, the limits. `counts` is what earlier passes counted;
 * without it every day is counted whole.
 * Returns the models its tallies met with no price, which are missing from
 * the dollars, not zero in them. */
export let pass = async (
  g: Graph,
  now: number = Date.now(),
  o: Options = {},
  counts: Counter = counter(g),
): Promise<Eid[]> => {
  let today = dayOf(now)
  let yesterday = after(today, -1)
  counts.forget(yesterday)
  let count = tallied(g, counts, now)
  let unpriced = new Set<Eid>()
  let tally = async (day: string) => {
    for (let m of (await count(day)).unpriced) unpriced.add(m)
  }
  if (
    now - Date.parse(midnight(today)) < LATE || await counts.owes(yesterday)
  ) await tally(yesterday)
  await tally(today)
  for (let m of await owed(g, now, counts)) unpriced.add(m)
  // A day of the past week tallied before tallies kept their plans, or kept
  // them by provider before each account had its own, or before they said
  // which harness ran each request, is tallied again, so its week reads whole.
  let kept = await g.read(
    line`.spend .spend.day>=${
      after(today, -8)
    } .fields=spend.day,spend.plans,spend.hours,spend.harnesses`,
  )
  for (let b of kept) {
    let s = b.spend as {
      day: string
      plans?: Record<Eid, unknown>
      hours?: unknown
      harnesses?: unknown
    }
    let byProvider = Object.keys(s.plans ?? {}).some((k) => PROVIDERS.has(k))
    if (
      (!s.plans || byProvider || !s.hours || !s.harnesses) && s.day != today
    ) {
      await tally(s.day)
    }
  }
  await read(g, o.usage)
  return [...unpriced]
}

/** Tally each day marked `untallied`. The mark comes off before the day is
 * read, so a request written while it is tallied marks it again. Returns the
 * models its tallies met with no price. */
export let owed = async (
  g: Graph,
  now: number = Date.now(),
  counts: Counter = counter(g),
): Promise<Eid[]> => {
  let count = tallied(g, counts, now)
  let unpriced = new Set<Eid>()
  for (let b of await g.read('.untallied .fields=untallied.day')) {
    let day = String((b.untallied as { day: string }).day)
    await g.apply([{ entity: b.entity, untallied: null }], { trusted: true })
    for (let m of (await count(day)).unpriced) unpriced.add(m)
  }
  return [...unpriced]
}

/** A counter that hears every commit: this graph's own through its `effect`
 * phase, and every other process's through the host's feed, from where the
 * process before it stopped. `heard` is the feed's place it has heard up to. */
export let hearing = async (
  { graph, feed, report = console.error }: Pick<
    Serving,
    'graph' | 'feed' | 'report'
  >,
  signal: AbortSignal,
): Promise<{ counts: Counter; heard: () => number | undefined }> => {
  let counts = counter(graph)
  let seq: number | undefined
  let heard = () => seq
  if (!feed || signal.aborted) return { counts, heard }
  graph.use({
    name: '@yaks/spend/counting',
    hooks: {
      effect: (bundles) => {
        if (!signal.aborted) counts.hear(bundles)
        return bundles
      },
    },
  })
  try {
    seq = await counts.load()
  } catch (e) {
    // What was kept can't be read: count from nothing.
    counts.miss()
    report(e, { tags: { step: 'spend slices' } })
  }
  if (signal.aborted) return { counts, heard }
  let caught = Promise.withResolvers<void>()
  if (seq == null) caught.resolve()
  let deaf = feed((news) => {
    if (news.missed) counts.miss()
    counts.hear(news.applied.flat())
    seq = news.seq ?? seq
    caught.resolve()
  }, seq)
  signal.addEventListener('abort', () => {
    deaf()
    caught.resolve()
  }, { once: true })
  await caught.promise
  return { counts, heard }
}

/** The commits other processes make to the same store, as a host hears them
 * (@yaks/host `Host.feed`). */
export type Feed = (
  each: (news: News) => void,
  from?: number,
) => () => void

/** What the duty is handed of its host. */
export type Serving = {
  graph: Graph
  /** without one, other processes' commits go unheard, so every pass counts
   * its days whole */
  feed?: Feed
  /** where the accounts' long-lived sign-ins are kept (`account.token`) */
  vault?: Vault
  /** hears how the plans' providers fare (@yaks/host `observed`) */
  observed?: Observe
  report?: (
    error: unknown,
    context?: { tags?: Record<string, string> },
  ) => unknown
}

/** Tally, then again every `every`, and the owed days every `LOOK`, until the signal aborts. An already
 * aborted signal is one pass. */
export let service = async (
  host: Serving,
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  let told = new Set<Eid>()
  let every = options.every ?? EVERY
  let due = 0
  let { counts, heard } = await hearing(host, signal)
  for (;;) {
    try {
      if (!host.feed) counts.miss()
      let reached = heard()
      let whole = Date.now() >= due
      if (whole) due = Date.now() + every
      let unpriced = whole
        ? await pass(host.graph, Date.now(), options, counts)
        : await owed(host.graph, Date.now(), counts)
      if (reached != null) await counts.save(reached, signal)
      if (whole) {
        let vault = host.vault
        let token = async (connection: Eid) =>
          vault && await revealOf(host.graph, vault, connection)
        let failed = await meter(
          host.graph,
          fetch,
          Date.now(),
          undefined,
          token,
          { observe: host.observed },
        )
        await reconcileResets(host.graph, Date.now())
        await flagUnused(host.graph, Date.now())
        for (let { account, error } of failed) {
          ;(host.report ?? console.error)(error, {
            tags: { step: 'spend meter', account },
          })
        }
      }
      for (let m of unpriced) {
        if (told.has(m)) continue
        told.add(m)
        // A model with no price counts as nothing: a failure, fixed with a
        // `price` on its row, told once while this server runs. A request
        // that named no model is fixed where it was asked, so its ask names
        // what ran (@yaks/spawn `asked`).
        let row = m
          ? (await host.graph.get([m], ['model']))[0]?.model as
            | { name?: string }
            | undefined
          : undefined
        ;(host.report ?? console.error)(
          new Error(
            m
              ? `model ${row?.name ?? m} has no price`
              : 'a request named no model, so it has no price',
          ),
          { tags: { step: 'spend unpriced', model: m } },
        )
      }
    } catch (e) {
      // A pass that failed is told, and the next one tallies again.
      ;(host.report ?? console.error)(e, { tags: { step: 'spend pass' } })
    }
    if (signal.aborted) return
    await sleep(Math.min(every, LOOK), signal)
    if (signal.aborted) return
  }
}
