import { count, dollars } from '@yaks/text/money'

export type SubscriptionCredits = {
  used: number
  left: number
  limit: number
  tier: string
}

/** What a provider's billing says its grant has paid, as the directory keeps
 * it (`credit_reading`). */
export type CreditReading = {
  provider: string
  through: string
  used: number
  rate: number
  services?: { name: string; dollars: number }[]
}

export type CreditPool = {
  name: string
  unit: 'credits' | 'dollars'
  amount?: number
  issuedOn?: string
  ends?: string
  left?: number
  readOn?: string
  note?: string
  /** the spend sources it can cover (@yaks/billing/meter `SOURCES`) */
  sources?: string[]
  /** a new grant of the same amount starts each month, on the day it ends */
  renews?: true
  subscription?: SubscriptionCredits
  /** the provider whose `credit_reading` is this grant's balance */
  billed?: string
  /** dollars used a day lately, where the provider's billing says */
  rate?: number
  services?: CreditReading['services']
}

/** Platform provider grants in spending order where pools can cover the same
 * work. Use the renewing Anthropic credit first on eligible Anthropic work.
 * Dashboard readings are snapshots. ElevenLabs reports account counters,
 * which can include credits outside the grant; `unread` says why they could
 * not be read. */
export let creditPools = (
  { subscription, unread }: {
    subscription?: SubscriptionCredits
    unread?: string
  } = {},
): CreditPool[] => [
  {
    name: 'ElevenLabs',
    unit: 'credits',
    amount: 33_039_940,
    issuedOn: '2026-11-30',
    ends: '2027-11-30',
    sources: ['elevenlabs'],
    subscription,
    note: unread && `The balance could not be read. ${unread}`,
  },
  {
    name: 'OpenAI',
    unit: 'dollars',
    amount: 30_000,
    sources: ['openai'],
    issuedOn: '2026-11-05',
    ends: '2027-11-05',
    left: 29_898.83,
    readOn: '2026-11-30',
  },
  {
    name: 'Anthropic API credit (Ultra)',
    unit: 'dollars',
    amount: 200,
    sources: ['anthropic'],
    renews: true,
    issuedOn: '2026-11-25',
    ends: '2026-12-25 at 12:53 AM EST',
    left: 199.22,
    readOn: '2026-11-30',
    note:
      'Renews monthly. Use first for eligible Agent SDK, API, Batch API, Playground and Managed Agents usage.',
  },
  {
    name: 'Anthropic promotional credit',
    unit: 'dollars',
    amount: 5_000,
    issuedOn: '2026-11-04',
    sources: ['anthropic'],
    ends: '2027-10-29 at 8:00 PM EDT',
    left: 4_953.15,
    readOn: '2026-11-30',
    note: 'Applies to eligible models and products.',
  },
  {
    name: 'Resend',
    unit: 'dollars',
    amount: 15_000,
    ends: '2027-11-05',
    note: 'Up to $15,000 off each month. The unused discount expires monthly.',
  },
  {
    name: 'Nango',
    unit: 'dollars',
    ends: '2027-11-09',
    note: 'The $10,000 grant amount is unconfirmed.',
  },
  {
    name: 'Stripe Startups Credit',
    unit: 'dollars',
    amount: 5_000,
    issuedOn: '2026-11-24',
    ends: '2027-11-24',
    left: 5_000,
    readOn: '2026-11-30',
    note: 'Applies to eligible Stripe fees charged to yaks.app.',
  },
  {
    name: 'Cloudflare',
    unit: 'dollars',
    amount: 350_000,
    sources: ['workers-ai', 'browser', 'scripts', 'storage', 'files'],
  },
  {
    name: 'Google Cloud',
    unit: 'dollars',
    amount: 25_000,
    sources: ['vertex-ai', 'google'],
    billed: 'google-cloud',
    issuedOn: '2026-11-17',
    ends: '2028-11-17',
    left: 24_868.92,
    readOn: '2026-11-30',
  },
]

/** A grant with the balance its provider's billing gives, or as it was where
 * none has been read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { billedPool, type CreditPool } from '@yaks/billing/provider-credits'
 * let pool: CreditPool = {
 *   name: 'Cloud', unit: 'dollars', amount: 100, billed: 'cloud',
 * }
 * let reading = { provider: 'cloud', through: '2026-12-25', used: 30, rate: 2 }
 * equal(billedPool(pool, [reading]).left, 70)
 * equal(billedPool(pool, []), pool)
 * ```
 */
export let billedPool = (
  pool: CreditPool,
  readings: CreditReading[],
): CreditPool => {
  let read = readings.find((r) => r.provider == pool.billed)
  if (!read || pool.amount == null) return pool
  return {
    ...pool,
    left: Math.max(0, pool.amount - read.used),
    readOn: read.through,
    rate: read.rate,
    services: read.services,
  }
}

/** Why ElevenLabs refused to read the subscription, in its own words where
 * its answer has them: `{detail: {status, message}}`, or `detail` as text.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { subscriptionRefusal } from '@yaks/billing/provider-credits'
 * equal(
 *   subscriptionRefusal(401, { detail: { message: 'Missing user_read.' } }),
 *   'ElevenLabs subscription answered 401: Missing user_read.',
 * )
 * equal(subscriptionRefusal(502), 'ElevenLabs subscription answered 502')
 * ```
 */
export let subscriptionRefusal = (status: number, body?: unknown): string => {
  let detail = (body as { detail?: unknown } | null | undefined)?.detail
  let { message, status: code } = (detail ?? {}) as {
    message?: unknown
    status?: unknown
  }
  let said = [message, code, detail].find((x) => x && typeof x == 'string')
  return `ElevenLabs subscription answered ${status}${said ? `: ${said}` : ''}`
}

/** The subscription counters shown by the ElevenLabs API. */
export let subscriptionCredits = (value: unknown): SubscriptionCredits => {
  let { tier, character_count: used, character_limit: limit } =
    (value ?? {}) as {
      tier?: unknown
      character_count?: unknown
      character_limit?: unknown
    }
  let credits = (n: unknown): n is number =>
    typeof n == 'number' && Number.isSafeInteger(n) && n >= 0
  if (typeof tier != 'string' || !credits(used) || !credits(limit)) {
    throw new Error('ElevenLabs subscription omitted its credit counters')
  }
  return { tier, used, limit, left: Math.max(0, limit - used) }
}

/** The cycle of a monthly grant that `today` falls in. A cycle after the one
 * its balance was read in has no balance until it is read again.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { currentCycle } from '@yaks/billing/provider-credits'
 * let pool = {
 *   name: 'Monthly',
 *   unit: 'dollars' as const,
 *   amount: 200,
 *   ends: '2026-12-25 at 12:53 AM EST',
 *   left: 199,
 *   readOn: '2026-11-30',
 *   renews: true as const,
 * }
 * equal(currentCycle(pool, '2026-12-24'), pool)
 * let next = currentCycle(pool, '2026-12-28')
 * equal([next.issuedOn, next.ends, next.left], [
 *   '2026-12-25',
 *   '2027-01-25',
 *   undefined,
 * ])
 * ```
 */
export let currentCycle = (pool: CreditPool, today: string): CreditPool => {
  let ends = pool.ends?.slice(0, 10)
  if (!pool.renews || !ends || ends > today) return pool
  let next = new Date(ends)
  next.setUTCMonth(next.getUTCMonth() + 1)
  return currentCycle({
    ...pool,
    issuedOn: ends,
    ends: next.toISOString().slice(0, 10),
    left: undefined,
    readOn: undefined,
  }, today)
}

type Days = Record<string, number>

/** What spaces spent, by day (`trend`). */
export type SpendDays = {
  spend?: Days
  sources?: Record<string, Days>
  paid?: Days
}

/** Dollars recorded from some sources, and how many of them the platform
 * gave: the free plan, starters, comps and other promotions. */
export type RecordedSpend = { dollars: number; given: number }

/** What `trends` recorded from `sources` since a day. A space's day is split
 * as that whole day was, between what its paid plan covered and what the
 * platform gave.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { recordedSpend } from '@yaks/billing/provider-credits'
 * let day = '2026-12-20'
 * equal(
 *   recordedSpend(
 *     [
 *       { spend: { [day]: 4 }, sources: { openai: { [day]: 3 } } },
 *       {
 *         spend: { [day]: 2 },
 *         sources: { openai: { [day]: 2, '2026-11-01': 9 } },
 *         paid: { [day]: 2 },
 *       },
 *     ],
 *     ['openai'],
 *     '2026-12-01',
 *   ),
 *   { dollars: 5, given: 3 },
 * )
 * ```
 */
export let recordedSpend = (
  trends: (SpendDays | null | undefined)[],
  sources: string[],
  since: string,
): RecordedSpend => {
  let sum = { dollars: 0, given: 0 }
  for (let t of trends) {
    for (let source of sources) {
      for (let [day, n] of Object.entries(t?.sources?.[source] ?? {})) {
        if (day < since) continue
        let spent = t?.spend?.[day] ?? 0
        let covered = spent ? Math.min(1, (t?.paid?.[day] ?? 0) / spent) : 0
        sum.dollars += n
        sum.given += n * (1 - covered)
      }
    }
  }
  return sum
}

/** Average burn per day from grant issuance to the balance reading. */
export let creditRate = (
  pool: CreditPool,
  today: string,
): number | undefined => {
  let { amount, issuedOn, left, readOn, subscription } = pool
  if (pool.rate != null) return pool.rate
  if (amount == null || !issuedOn) return undefined
  let daily = (used: number, read: string) => {
    let days = (Date.parse(read) - Date.parse(issuedOn)) / 86_400_000
    return days >= 1 ? used / days : undefined
  }
  if (left != null && readOn) return daily(amount - left, readOn)
  if (subscription?.limit == amount) return daily(subscription.used, today)
}

/** The day a grant runs out at its present rate, where that is before it ends.
 * A monthly grant is meant to be used up, so it never does.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { type CreditPool, runsOut } from '@yaks/billing/provider-credits'
 * let pool: CreditPool = {
 *   name: 'Cloud', unit: 'dollars', amount: 100, ends: '2027-02-01',
 *   left: 70, readOn: '2026-12-25', rate: 7,
 * }
 * equal(runsOut(pool, '2026-12-27'), '2027-01-04')
 * equal(runsOut({ ...pool, rate: 1 }, '2026-12-27'), undefined)
 * ```
 */
export let runsOut = (pool: CreditPool, today: string): string | undefined => {
  let { left, subscription, readOn, ends, renews } = pool
  let rate = creditRate(pool, today)
  let rest = left ?? subscription?.left
  if (renews || !ends || !rate || rest == null) return undefined
  let days = Math.floor(rest / rate)
  // A date past what `Date` holds is no risk.
  if (days > 36_500) return undefined
  let out = new Date(Date.parse(readOn ?? today) + days * 86_400_000)
    .toISOString().slice(0, 10)
  return out < ends.slice(0, 10) ? out : undefined
}

/** What a reader is told of a grant that runs out early. */
export let shortfall = (
  pool: CreditPool,
  today: string,
): string | undefined => {
  let out = runsOut(pool, today)
  return out &&
    `At the present rate this runs out on ${out}, before it ends on ${
      pool.ends!.slice(0, 10)
    }.`
}

/** The readout for a pool, using the dashboard date for the live reading. */
export let creditFacts = (
  pool: CreditPool,
  today: string,
  recorded?: RecordedSpend,
): [string, string][] => {
  let { unit, amount, ends, left, readOn, subscription } = pool
  let money = (n?: number) =>
    n == null
      ? 'Unavailable'
      : n >= 1000
      ? n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
      : dollars(n)
  let credits = (n?: number) => n == null ? 'Unavailable' : count(n)
  let balance: [string, string][] = unit == 'credits'
    ? [
      ['Subscription credits used', credits(subscription?.used)],
      ['Subscription credits left', credits(subscription?.left)],
      ['Subscription limit', credits(subscription?.limit)],
      ['Plan', subscription?.tier ?? 'Unavailable'],
    ]
    : [
      [
        'Grant used',
        money(amount != null && left != null ? amount - left : undefined),
      ],
      ['Grant left', money(left)],
    ]
  let rate = creditRate(pool, today)
  balance.push([
    'Average spend per day',
    unit == 'credits' ? credits(rate) : money(rate),
  ])
  if (readOn) {
    balance.push([
      pool.rate == null ? 'Balance read on' : 'Billed through',
      readOn,
    ])
  }
  for (let { name, dollars } of pool.services ?? []) {
    balance.push([`${name} cost`, money(dollars)])
  }
  return [
    [
      'Grant',
      unit == 'credits' && amount != null
        ? `${credits(amount)} credits`
        : money(amount),
    ],
    ['Ends', ends ?? 'Unknown'],
    ...balance,
    ...recorded
      ? [
        ['Recorded spend, 30 days', money(recorded.dollars)],
        ['Of it, given by the platform', money(recorded.given)],
      ] as [string, string][]
      : [],
  ]
}
