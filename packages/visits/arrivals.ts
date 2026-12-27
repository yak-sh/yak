// Who signed up, and where they came from (T-154825). `arrived` on a person's
// row is written once, by whichever door they first came in by (`welcomed`).
// They are a yaks.app sign-up once they also have a space of their own, which
// `signedUp` counts and tells once (D-523), and `arrivals` reads them back as
// one list since a time, which the admin's funnel answers beside its counts
// (./admin-funnel.ts `funnelDoor`).
//
//   box          the home page's box opened their newcomer (identity.ts
//                `begun`), in the same write; keeping it hands it over
//                (@yaks/directory/newcomer `keep`)
//   login        their first sign-in, by code, link or Google (identity.ts
//                `landed`), carrying their browser's arrival (arrival.ts)
//   connector    the same, begun from an assistant's connector, which names
//                the assistant
//   invitation   the same, by an invitation's link, which names its inviter
//   email, text  a letter or a text to the platform signed them up
//                (identity.ts `joined`, `textedIn`), with no browser to say
//                more
//   app          they signed in to an app, which it names (identity.ts
//                `cameIn`); no sign-up until they start building
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { and, eq, every, list, stringify } from '@yaks/query'
import { line } from '@yaks/query'
import { type Conversion, joinedBy } from './platform-arrival.ts'
import type { Arrived } from '@yaks/platform/directory-row'
import { type Account, testIs } from '@yaks/platform/bots'
import { type Id, idOf } from '@yaks/platform/listing'
import type { Ledger } from '@yaks/platform/directory-types'

type Row = Account & {
  entity: { eid: string }
  doc?: { title?: string | null } | null
  app?: { slug?: string | null }
  arrived?: Omit<Arrived, 'app' | 'inviter' | 'agent' | 'clicked'> & {
    app?: Id | null
    inviter?: Id | null
    agent?: string | null
    clicked?: string | null
  }
  signed_up?: { at?: string }
  signed_in?: unknown
  referral?: { inviter?: Id | null; invitee: Id }
}

type SignUpEffects = {
  url: string
  count: (
    seen: {
      who: string | null
      campaign?: string
      page?: string
      test: boolean
    },
  ) => void
  tell: (ad: Conversion) => Promise<unknown>
  hear?: (person: string) => Promise<unknown>
}

/** Keep where `person` came from, unless something already says: a person
 * arrives once, by the first door they came in by. */
export let welcomed = async (
  store: Ledger,
  person: string,
  arrived: Arrived,
  source?: string,
) => {
  let [row] = await store.query(
    line`.entity.eid=${person}&.person&?arrived&?signed_in`,
  )
  if (!row || row.arrived) return
  try {
    await store.apply([{
      entity: { eid: person },
      arrived,
      ...source && !row.signed_in
        ? {
          signup_source: { source },
          $was: { arrived: { at: null }, signed_in: { at: null } },
        }
        : {},
    } as Bundle])
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

// How long after somebody first came in their browser's user agent is kept
// for a sign-up: a day, less the hour between sweeps.
let KEPT = 23 * 60 * 60_000

/** Drop the user agent (and the click's time) from everybody who came by an
 * ad more than a day ago: it is kept for what the ad's network is told of a
 * sign-up (`signedUp`), and no sign-up followed. Run by the hourly meter
 * (@yaks/billing/effects `tend_numbers`). */
export let forgotten = async (
  store: Ledger,
  now: Date = new Date(),
): Promise<void> => {
  let rows = await store.query(
    line`.person&.arrived.agent&.arrived.at<${
      new Date(now.getTime() - KEPT).toISOString()
    }&.limit=200`,
  )
  if (!rows.length) return
  await store.apply(
    rows.map(({ entity }) => ({
      entity: { eid: entity.eid },
      arrived: { agent: null, clicked: null },
    } as Bundle)),
  )
}

/**
 * Count `person`'s sign-up, once they are everything one is: somebody with an
 * address or a number, a space of their own (`started`) and an `arrived`. The
 * funnel's `signup` step, what an ad's network is told and yaks.app's owners'
 * news all go from here. `signed_up` is written first, so they are once.
 * A newcomer has a space before an address, and an app's customer neither
 * until they start building.
 */
export let signedUp = async (
  store: Ledger,
  person: string,
  effects: SignUpEffects,
) => {
  let [row] = await store.query(
    line`.entity.eid=${person}&.person&.started&.arrived&?email&?phone&?newcomer&?test&?signed_up`,
  ) as Row[]
  if (!row || row.signed_up || !(row.email || row.phone)) return
  let came = row.arrived!
  try {
    await store.apply([{
      entity: { eid: person },
      signed_up: { at: new Date().toISOString() },
      ...came.agent ? { arrived: { agent: null, clicked: null } } : {},
      $was: { signed_up: { at: null } },
    } as Bundle])
  } catch (error) {
    if (error instanceof Stale) return
    throw error
  }
  // As a step a request takes is counted: a script's counts nothing.
  let test = testIs(row) || came.client == 'test'
  if (test || !came.client || came.client == 'browser') {
    effects.count({
      who: row.email?.address ?? null,
      campaign: came.campaign,
      page: came.page,
      test,
    })
  }
  let ad = joinedBy(
    { ...came, agent: came.agent ?? undefined, clicked: came.clicked ?? '' },
    { id: crypto.randomUUID(), url: effects.url },
  )
  if (ad) await effects.tell(ad)
  await effects.hear?.(person)
}

/** One person who signed up, where they came from, and who they are: their
 * address or number, and, for the app and the inviter that brought them, the
 * app's slug and the inviter's address. The inviter is whoever sent the
 * invitation they came in by, else whoever's invite, a texted code or a link,
 * they were credited to (referral.ts). */
export type SignUp = Arrived & {
  person: string
  who: string
  slug?: string
  invited?: string
}

let whoOf = (r?: Row) =>
  r?.email?.address ?? r?.phone?.number ?? r?.doc?.title ?? ''

let rowsOf = async (store: Ledger, eids: string[]) =>
  eids.length
    ? await store.query(
      stringify(and(eq('entity.eid', list(...eids)), every())),
    ) as Row[]
    : []

/**
 * Everybody who signed up at `since` or after, oldest first, each with where
 * they came from. A newcomer who has given no address yet has not signed up,
 * nor has anybody with no space of their own, and test accounts and agents'
 * checks (@yaks/platform/bots `testIs`) are not people: all are left out.
 */
export let arrivals = async (
  store: Ledger,
  since: string,
): Promise<SignUp[]> => {
  let [marked, unmarked] = await Promise.all([
    store.query(
      line`.person&.signed_up.at>=${since}&.arrived&?email&?phone&?doc&?newcomer&?test`,
    ),
    // Who signed up before the mark did so as they arrived.
    store.query(
      line`.person&.arrived.at>=${since}&.started&!signed_up&?email&?phone&?doc&?newcomer&?test`,
    ),
  ]) as Row[][]
  return signUpsOf(
    store,
    [...marked, ...unmarked].filter((r) => (r.email || r.phone) && !testIs(r)),
  )
}

/** The sign-up details an owners' notice carries, if the row has an arrival. */
export let signupOf = async (store: Ledger, row: Row): Promise<SignUp | null> =>
  row.arrived ? (await signUpsOf(store, [row]))[0] ?? null : null

// Each of `people`, who signed up, with where they came from, oldest first.
let signUpsOf = async (store: Ledger, people: Row[]): Promise<SignUp[]> => {
  let eids = people.map((r) => r.entity.eid)
  let referrals = eids.length
    ? await store.query(
      stringify(and(eq('referral.invitee', list(...eids)), every())),
    ) as Row[]
    : []
  let referrer = new Map(
    referrals.flatMap((r) =>
      r.referral?.inviter
        ? [[idOf(r.referral.invitee), idOf(r.referral.inviter)] as const]
        : []
    ),
  )
  let named = new Map(
    (await rowsOf(store, [
      ...new Set(
        people.flatMap((r) => {
          let a = r.arrived!
          return [a.app, a.inviter].filter(Boolean).map((e) => idOf(e!))
        }).concat([...referrer.values()]),
      ),
    ])).map((r) => [r.entity.eid, r]),
  )
  return people
    .map((r): SignUp => {
      let {
        app,
        inviter: sent,
        client: _client,
        agent: _agent,
        clicked: _clicked,
        ...arrived
      } = r.arrived!
      let inviter = sent ?? referrer.get(r.entity.eid)
      return {
        ...arrived as Arrived,
        at: r.signed_up?.at ?? arrived.at,
        person: r.entity.eid,
        who: whoOf(r),
        ...app
          ? {
            app: idOf(app),
            slug: named.get(idOf(app))?.app?.slug ?? undefined,
          }
          : {},
        ...inviter
          ? {
            inviter: idOf(inviter),
            invited: whoOf(named.get(idOf(inviter))),
          }
          : {},
      }
    })
    .sort((a, b) => a.at.localeCompare(b.at))
}
