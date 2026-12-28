/**
 * What the admin's Spending page reads: every space's days and every person's
 * work from the directory, and what each provider's credit has left. What a
 * space's conversations spent is its own store's tally (@yaks/spend).
 *
 * @module
 */
import { createElement as h } from 'react'
import { line } from '@yaks/query'
import { type Payer, SpendingPage, spendingSearch } from '@yaks/spend/ui'
import { ELEVENLABS } from '@yaks/speech'
import { call, CallFailed } from '@yaks/outside'
import { caught, observer } from '@yaks/workerd/defects'
import { type AdminView, adminView } from '@yaks/dashboard/admin-nav'
import { split, unmeasured } from '@yaks/billing/budget'
import { fieldsOf, spendingSince, TILES, workOf } from './census.ts'
import { keyed, type Reads } from '@yaks/platform/directory-types'
import type { Row } from '@yaks/platform/directory-row'
import { spaceOf } from '@yaks/platform/directory-space'
import { budget, byPerson, monthOf, SOURCES } from '@yaks/billing/meter'
import { NAMES as PLANS, paid, planTier } from '@yaks/platform/plans'
import {
  creditFacts,
  creditPools,
  currentCycle,
  recordedSpend,
  subscriptionCredits,
  subscriptionRefusal,
} from '@yaks/billing/provider-credits'
import { ADMIN } from '@yaks/platform/routes'
import { personName } from '@yaks/dashboard/stamps'

/** What the page is read with. */
export type SpendingHost = {
  dir: Reads
  /** the ElevenLabs key the platform serves with, whose credit is read */
  creditKey: () => Promise<string | undefined>
}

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
 * directory.
 * Every space counts, a test one too: its dollars were spent all the same. */
export let spendingPage = async (
  { dir, creditKey }: SpendingHost,
): Promise<AdminView> => {
  let now = Date.now()
  let [read, work, pools, unsure] = await Promise.all([
    dir.read(line`.space&.fields=${fieldsOf({
      spaces: [...TILES.spaces, 'trend', 'space.test'],
    }).spaces!}`) as Promise<Row[]>,
    dir.read(line`.work_spend.last>=${spendingSince(now)}&.fields=work_spend`),
    creditKey().then(providerCredits),
    unmeasured((q) => dir.read(q), monthOf(new Date(now))),
  ])
  let today = new Date(now).toISOString().slice(0, 10)
  let since = new Date(now - 29 * 86_400_000).toISOString().slice(0, 10)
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
  // Whose work spent, by name.
  let named = await keyed(
    dir,
    Object.keys(attributed.people),
    (some) =>
      line`.entity.eid=${some}&.person&.fields=doc.title,email.address,phone.number`,
  )
  return adminView(
    { title: 'Spending', search: spendingSearch() },
    h(SpendingPage, {
      spaces,
      base: ADMIN,
      now,
      names: new Map(named.map((r) => [r.entity.eid, personName(r)])),
      attributed,
      sellers: SOURCES,
      grants: pools.map((pool) => currentCycle(pool, today)).map((pool) => ({
        name: pool.name,
        facts: creditFacts(
          pool,
          today,
          pool.sources && recordedSpend(trends, pool.sources, since),
        ),
        note: pool.note,
      })),
    }),
  )
}
