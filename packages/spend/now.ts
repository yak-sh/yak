/**
 * Every subscription as it stands now, read from the graph: what the Spend
 * page and `yak spend show --plans` say (./now-words.ts), judged by the same
 * functions that route and start work.
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountHome, type Runner } from '@yaks/model'
import { GRADES, type Reading } from '@yaks/model/route'
import { env } from '@yaks/process/env'
import {
  assigned,
  nameOf,
  offeredTo,
  readingsOf,
  type ReadUsage,
  resetsOf,
} from '@yaks/session/accounts'
import {
  burns,
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { cached } from '@yaks/session/usage'
import { gate, losing, ready } from '@yaks/spawn/fill'
import type { Now } from './now-words.ts'

/** Where a provider's CLI signs in on this machine. */
export let login = (cli: string): string | undefined =>
  accountHome(cli as Runner, env.get)

/** The accounts now, or nothing where the graph runs no sessions. */
export let planned = async (
  g: Graph,
  now: number = Date.now(),
  usage: ReadUsage = cached,
): Promise<Now | undefined> => {
  if (!['session', 'account', 'rate_limit'].every((c) => g.vocab.comp(c))) {
    return
  }
  let rows: Bundle[] = (await Promise.all(
    NATIVE_SUBSCRIPTIONS.map(({ plan }) =>
      offeredTo(g, plan, now, login(plan))
    ),
  )).flat()
  let [readings, held, running, burn, queue, next] = await Promise.all([
    rows.length ? readingsOf(g, rows, usage) : [],
    resetsOf(g, rows.map((b) => b.entity.eid), now),
    assigned(g, now),
    burns(g, now, usage, login),
    ready(g),
    Promise.all(GRADES.map(async (tier) => {
      let to = await subscriptionUsing(
        g,
        { grade: tier },
        NATIVE_SUBSCRIPTIONS,
        now,
        usage,
        login,
      )
      return {
        tier,
        why: String(to.using?.why ?? to.spent),
        account: to.using?.account,
        skipped: to.skipped,
      }
    })),
  ])
  // The newest reading of an account's window, where that window still runs.
  let read = (account: string, window: number): Reading | undefined => {
    let [r] = readings.filter((r) =>
      r.account == account && r.window == window && !r.model
    ).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
    return r && !(r.resets && Date.parse(r.resets) <= now) ? r : undefined
  }
  return {
    at: new Date(now).toISOString(),
    accounts: rows.map((b) => {
      let eid = b.entity.eid
      let week = read(eid, 10080), hours = read(eid, 300)
      let lost = burn.find((x) => x.account == eid)
      let reasons = new Map<string, string[]>()
      for (let { tier, account, skipped } of next) {
        if (account == eid) continue
        let why = skipped?.find((x) => x.account == eid)?.why ??
          'no eligible model for this tier and work'
        reasons.set(why, [...reasons.get(why) ?? [], tier])
      }
      return {
        name: nameOf(b),
        codex:
          (b.account as Comp).provider == identityEid('provider', ['codex']),
        skipped: [...reasons].map(([why, tiers]) => ({ tiers, why })),
        week: week?.used,
        ends: week?.resets,
        hours: hours?.used,
        hoursEnd: hours?.resets,
        resets: held.get(eid) ?? [],
        running: running.get(eid) ?? 0,
        ...lost ? { losing: losing(lost, now) } : {},
      }
    }),
    next: next.map(({ tier, why }) => ({ tier, why })),
    ...queue
      ? {
        ready: queue.length,
        waits: (await gate(g, { now: () => now, usage })).why,
      }
      : {},
  }
}
