/**
 * The tally, as a duty: the module a server imports at `@yaks/spend/service`.
 * Every pass tallies today again from its requests (./day.ts), and yesterday
 * too for the first hours of a day, while its last requests are still being
 * read in, and every past day marked `untallied` because requests reached it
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
import type { Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { sleep } from '@yaks/fp'
import { reconcileResets } from './resets.ts'
import { flagUnused } from './unused.ts'
import { recompute } from './day.ts'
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

/** One pass: today, yesterday while it may still be arriving, the days
 * requests reached late, the limits.
 * Returns the models its tallies met with no price, which are missing from
 * the dollars, not zero in them. */
export let pass = async (
  g: Graph,
  now: number = Date.now(),
  o: Options = {},
): Promise<Eid[]> => {
  let today = dayOf(now)
  let unpriced = new Set<Eid>()
  let tally = async (day: string) => {
    for (let m of (await recompute(g, day)).unpriced) unpriced.add(m)
  }
  if (now - Date.parse(midnight(today)) < LATE) {
    await tally(after(today, -1))
  }
  await tally(today)
  for (let m of await owed(g)) unpriced.add(m)
  // A day of the past week tallied before tallies kept their plans, or kept
  // them by provider before each account had its own, is tallied again, so
  // its week reads in each account's shares too.
  let kept = await g.read(
    line`.spend .spend.day>=${
      after(today, -8)
    } .fields=spend.day,spend.plans,spend.hours`,
  )
  for (let b of kept) {
    let s = b.spend as {
      day: string
      plans?: Record<Eid, unknown>
      hours?: unknown
    }
    let byProvider = Object.keys(s.plans ?? {}).some((k) => PROVIDERS.has(k))
    if ((!s.plans || byProvider || !s.hours) && s.day != today) {
      await tally(s.day)
    }
  }
  await read(g, o.usage)
  return [...unpriced]
}

/** Tally each day marked `untallied`. The mark comes off before the day is
 * read, so a request written while it is tallied marks it again. Returns the
 * models its tallies met with no price. */
export let owed = async (g: Graph): Promise<Eid[]> => {
  let unpriced = new Set<Eid>()
  for (let b of await g.read('.untallied .fields=untallied.day')) {
    let day = String((b.untallied as { day: string }).day)
    await g.apply([{ entity: b.entity, untallied: null }], { trusted: true })
    for (let m of (await recompute(g, day)).unpriced) unpriced.add(m)
  }
  return [...unpriced]
}

/** Tally, then again every `every`, and the owed days every `LOOK`, until the signal aborts. An already
 * aborted signal is one pass. */
export let service = async (
  host: {
    graph: Graph
    /** where the accounts' long-lived sign-ins are kept (`account.token`) */
    vault?: Vault
    report?: (
      error: unknown,
      context?: { tags?: Record<string, string> },
    ) => unknown
  },
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  let told = new Set<Eid>()
  let every = options.every ?? EVERY
  let due = 0
  for (;;) {
    try {
      let whole = Date.now() >= due
      if (whole) due = Date.now() + every
      let unpriced = whole
        ? await pass(host.graph, Date.now(), options)
        : await owed(host.graph)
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
