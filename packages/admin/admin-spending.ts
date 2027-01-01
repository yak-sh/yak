/**
 * What the admin's Spending page reads: every space's days and every person's
 * work from the directory, what each provider's credit has left, and, through
 * the host, what the Operators of the spaces that spent most spent.
 *
 * @module
 */
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { reconciled, type Spending } from '@yaks/spend/ledger'
import {
  type Asked,
  type Payer,
  SpendingPage,
  spendingSearch,
} from '@yaks/spend/ui'
import { ELEVENLABS } from '@yaks/speech'
import { series } from '@yaks/ui/chart'
import { call, CallFailed } from '@yaks/outside'
import { caught, observer } from '@yaks/workerd/defects'
import { type AdminView, adminView } from '@yaks/dashboard/admin-nav'
import { split, unmeasured } from '@yaks/billing/budget'
import { fieldsOf, spendingSince, TILES, workOf } from './census.ts'
import { byEid, keyed, type Reads } from '@yaks/platform/directory-types'
import { SPACE_PARTS } from '@yaks/platform/directory-space'
import type { Row } from '@yaks/platform/directory-row'
import { spaceOf } from '@yaks/platform/directory-space'
import type { Space } from '@yaks/platform/directory-types'
import { budget, byPerson, monthOf, SOURCES } from '@yaks/billing/meter'
import { receiptEid } from '@yaks/billing/model-spend'
import { NAMES as PLANS, paid, planTier } from '@yaks/platform/plans'
import {
  billedPool,
  creditFacts,
  creditPools,
  type CreditReading,
  currentCycle,
  recordedSpend,
  shortfall,
  subscriptionCredits,
  subscriptionRefusal,
} from '@yaks/billing/provider-credits'
import { ADMIN } from '@yaks/platform/routes'
import { personName } from '@yaks/dashboard/stamps'

// The days the page covers.
let DAYS = 30

/** What a page that asks spaces' Operators reads of each: its space whole. */
export let OPERATORS: string[] = ['space', ...SPACE_PARTS, 'trend']

/** What the page is read with. */
export type SpendingHost = {
  dir: Reads
  /** what every space is given free each month */
  free: Space['freeMonthly']
  /** what a space's Operator spent, or what kept it from being read */
  spending: (space: Space) => Promise<Spending | Error>
  /** the ElevenLabs key the platform serves with, whose credit is read */
  creditKey: () => Promise<string | undefined>
}

/** An Operator's spending with each request it has no cost for settled from
 * the directory's receipt of it (@yaks/billing/model-spend `receiptEid`). */
export let receipted = async (
  read: (query: Built) => Promise<Bundle[]>,
  spending: Spending,
): Promise<Spending> => {
  let missing =
    spending.requests?.filter((r) =>
      (r.cost as { dollars?: number } | undefined)?.dollars == null
    ) ?? []
  let ids = new Map(
    missing.map((r) => [receiptEid(r.entity.eid), r.entity.eid]),
  )
  let batches: string[][] = []
  let keys = [...ids.keys()]
  for (let i = 0; i < keys.length; i += 50) batches.push(keys.slice(i, i + 50))
  let receipts = (await Promise.all(batches.map((batch) =>
    read(
      line`.entity.eid=${batch}&.fields=cost.dollars,model_reservation.dollars`,
    )
  ))).flat()
  return reconciled(
    spending,
    new Map(receipts.map((r) => [ids.get(r.entity.eid)!, r])),
  )
}

// How many of the spaces that spent most the Spending page asks.
let SPENDERS = 30

// Read the account the serving key belongs to. Only the counters and tier
// reach the page, including when the account answers with other details; a
// balance that can't be read says why on its card.
let providerCredits = async (key?: string) => {
  if (!key) return creditPools({ unread: 'No ElevenLabs key is connected.' })
  try {
    let { status, body } = await call(
      {
        service: ELEVENLABS.name,
        name: 'GET user',
        replay: { kind: 'read' },
        attempts: 2,
        totalTimeout: 3000,
        transient: () => true,
      },
      async (signal) => {
        let res = await fetch(ELEVENLABS.api + '/v1/user/subscription', {
          headers: { [ELEVENLABS.header!]: ELEVENLABS.authorization(key) },
          redirect: 'manual',
          signal,
        })
        let { status } = res
        let body = await res.json().catch(() => undefined)
        if (status == 429 || status >= 500) {
          throw new Error(subscriptionRefusal(status, body))
        }
        return { status, body }
      },
      { observe: observer() },
    )
    if (status != 200) throw new Error(subscriptionRefusal(status, body))
    return creditPools({ subscription: subscriptionCredits(body) })
  } catch (error) {
    caught(error, { request: 'provider credits', provider: ELEVENLABS.name })
    let why = error instanceof CallFailed ? error.raw : error
    return creditPools({
      unread: why instanceof Error ? why.message : String(why),
    })
  }
}

/** Where the platform's dollars went over the last thirty days
 * (@yaks/spend/ui): every space's and every person's days from the
 * directory, and the conversations and requests of the Operators of the spaces
 * that spent most.
 * Every space counts, a test one too: its dollars were spent all the same. */
export let spendingPage = async (
  { dir, free, spending, creditKey }: SpendingHost,
): Promise<AdminView> => {
  let now = Date.now()
  let [read, work, pools, unsure, readings] = await Promise.all([
    dir.read(line`.space&.fields=${fieldsOf({
      spaces: [...TILES.spaces, 'trend', 'space.test'],
    }).spaces!}`) as Promise<Row[]>,
    dir.read(line`.work_spend.last>=${spendingSince(now)}&.fields=work_spend`),
    creditKey().then(providerCredits),
    unmeasured((q) => dir.read(q), monthOf(new Date(now))),
    dir.read(line`.credit_reading&.fields=credit_reading`),
  ])
  let today = new Date(now).toISOString().slice(0, 10)
  let since = new Date(now - 29 * 86_400_000).toISOString().slice(0, 10)
  let billed = readings.map((r) => r.credit_reading as CreditReading)
  let trends = read.map((r) => r.trend)
  let attributed = byPerson(
    workOf(work),
    read.map((r) => r.trend?.spend),
  )
  let spaces: Payer[] = read.map((r) => ({
    eid: r.entity.eid,
    slug: r.space!.slug,
    plan: PLANS[spaceOf(r).tier ?? 'free'],
    about: [
      r.space!.test && 'Test space',
      paid(spaceOf(r).tier) && !paid(planTier(r.plan, now)) &&
      'Plan granted without payment',
    ].filter(Boolean).join('. ') || undefined,
    ...(({ spent, held, estimated }) => ({ month: spent, held, estimated }))(
      split(budget(spaceOf(r)).spent, unsure.get(r.entity.eid)),
    ),
    trend: r.trend,
  }))
  let spent = (s: Payer) =>
    series(s.trend?.spend, DAYS, now).values.reduce((a, b) => a + b, 0)
  let top = spaces.filter((s) => spent(s) > 0)
    .sort((a, b) => spent(b) - spent(a))
    .slice(0, SPENDERS)
  let whole = byEid(
    await keyed(
      dir,
      top.map((s) => s.eid),
      (some) => line`.entity.eid=${some}&.fields=${OPERATORS}`,
    ),
  )
  let [asked, named] = await Promise.all([
    Promise.all(top.map(async (space): Promise<Asked> => ({
      space,
      spending: await spending({
        ...spaceOf(whole.get(space.eid)!),
        freeMonthly: free,
      }),
    }))),
    // Whose work spent, by name.
    keyed(
      dir,
      Object.keys(attributed.people),
      (some) =>
        line`.entity.eid=${some}&.person&.fields=doc.title,email.address,phone.number`,
    ),
  ])
  return adminView(
    { title: 'Spending', search: spendingSearch() },
    h(SpendingPage, {
      spaces,
      asked,
      base: ADMIN,
      now,
      names: new Map(named.map((r) => [r.entity.eid, personName(r)])),
      attributed,
      sellers: SOURCES,
      grants: pools.map((pool) => currentCycle(billedPool(pool, billed), today))
        .map((pool) => ({
          name: pool.name,
          facts: creditFacts(
            pool,
            today,
            pool.sources && recordedSpend(trends, pool.sources, since),
          ),
          note: [shortfall(pool, today), pool.note].filter(Boolean).join(' ') ||
            undefined,
        })),
    }),
  )
}
