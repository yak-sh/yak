// Reads linked events for the admin page; the aggregate CLI does not read them.
import { KEPT_DAYS, ran, type Rows } from '@yaks/cloudflare/analytics-engine'
import { DATASET } from '@yaks/cloudflare/view-queries'
import { and, as, col, eq, fn, ge, lit, select, table } from '@yaks/sql/core'
import type { Directory } from '@yaks/platform/directory-client'
import type { Counted } from './funnel-read.ts'
import {
  COHORT,
  cohortCounts,
  type CohortEvent,
  type Cohorts,
  LINKED_SINCE,
} from './funnel-cohort.ts'

let DAY = 86_400_000
let LIMIT = 10_000

let points = (env: Counted, from: number) =>
  ran(
    env,
    select({
      cols: [
        as(col('blob1'), 'step'),
        as(col('blob2'), 'browser'),
        as(col('blob3'), 'person'),
        as(col('double1'), 'at'),
        as(col('_sample_interval'), 'sample'),
      ],
      from: table(env.VIEWS_DATASET ?? DATASET),
      where: and(
        eq(col('index1'), lit(COHORT)),
        ge(col('timestamp'), fn('toDateTime', lit(Math.floor(from / 1000)))),
      ),
      // Keep late-arriving payments with the actual payment time in double1.
      // The write-time range just bounds the scan.
      limit: lit(LIMIT),
    }),
  )

let eventOf = (r: Rows[number]): CohortEvent => ({
  at: Number(r.at),
  step: String(r.step),
  browser: typeof r.browser == 'string' ? r.browser : undefined,
  person: typeof r.person == 'string' ? r.person : undefined,
})

let ownerLinks = async (
  dir: Pick<Directory, 'browserOwners'>,
  events: CohortEvent[],
) => {
  let browsers = [
    ...new Set(events.map((e) => e.browser).filter((s): s is string => !!s)),
  ]
  let owners = new Map<string, string>()
  for (let offset = 0; offset < browsers.length; offset += 250) {
    let group = browsers.slice(offset, offset + 250)
    for (let [browser, person] of await dir.browserOwners(group)) {
      owners.set(browser, person)
    }
    // Opening a visitor build writes a browser session even before it has a
    // verified claim. Its start records the same link; don't guess from IP.
  }
  for (let { browser, person } of events) {
    if (browser && person && !owners.has(browser)) owners.set(browser, person)
  }
  return owners
}

/** Read retained events, then join the verified browser claims in bulk. */
export let readCohorts = async (
  env: Counted,
  dir: Pick<Directory, 'browserOwners' | 'owners' | 'platform'>,
  since: Date,
  until: number = Date.now(),
): Promise<Cohorts | undefined> => {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT) return
  let covered = Math.max(Date.parse(LINKED_SINCE), until - KEPT_DAYS * DAY)
  let rows = await points(env, covered)
  if (rows.length >= LIMIT || rows.some((r) => Number(r.sample) > 1)) return
  let events = rows.map(eventOf).filter((e) =>
    Number.isFinite(e.at) && e.at < until
  )
  let owners = await ownerLinks(dir, events)
  let platform = await dir.platform()
  let ours = new Set(platform ? await dir.owners(platform) : [])
  return cohortCounts(
    events.filter((e) =>
      !ours.has(e.person || owners.get(e.browser ?? '') || '')
    ),
    owners,
    {
      since: +since,
      until,
      previous: +since - (until - +since),
      covered,
    },
  )
}
