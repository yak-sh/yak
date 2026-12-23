// Who signed up, and where they came from (T-154825). `arrived` on a person's
// row is written once, by whichever door they first came in by (`welcomed`).
// They are a yaks.app sign-up once they also have a space of their own, which
// `signedUp` counts and tells once (D-523), and `arrivals` reads them back as
// one list since a time, which the admin's funnel answers beside its counts
// (admin.ts `funnelDoor`).
//
//   box          the home page's box opened their newcomer (identity.ts
//                `begun`), in the same write; keeping it hands it over
//                (newcomer.ts `keep`)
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
import type { Arrived } from './arrival.ts'
import { type Directory, idOf, type Row, testIs } from './directory.ts'
import type { Namespace } from '@yaks/durable-object/door'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { hear, type Tell } from './owner-news.ts'
import { url as hostUrl } from '@yaks/platform/host'
import { joinedBy } from './arrival.ts'
import { step } from './funnel.ts'
import { told } from './ads.ts'
import type { Env as Whole } from './env.ts'
import { joined, namedOf, type Row as NewsRow } from '@yaks/platform/owner-news'

type Env = { STORE: Namespace }

/** Keep where `person` came from, unless something already says: a person
 * arrives once, by the first door they came in by. */
export let welcomed = async (
  env: Env,
  person: string,
  arrived: Arrived,
  source?: string,
) => {
  let store = meta(env)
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
    } as Bundle], KERNEL)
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
 * (jobs.ts). */
export let forgotten = async (env: Env, now = new Date()) => {
  let store = meta(env)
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
    KERNEL,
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
  env: Whole,
  person: string,
  dir?: Pick<Directory, 'platform' | 'owners'>,
) => {
  let store = meta(env)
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
    } as Bundle], KERNEL)
  } catch (error) {
    if (error instanceof Stale) return
    throw error
  }
  // As a step a request takes is counted: a script's counts nothing.
  let test = testIs(row) || came.client == 'test'
  if (test || !came.client || came.client == 'browser') {
    step(env, 'signup', undefined, {
      who: row.email?.address ?? null,
      campaign: came.campaign,
      page: came.page,
      test,
    })
  }
  let ad = joinedBy(
    { ...came, agent: came.agent ?? undefined, clicked: came.clicked ?? '' },
    { id: crypto.randomUUID(), url: hostUrl(env, '/') },
  )
  if (ad) await told(env, ad)
  if (env.BUILDER) await heardJoin(env, person, { dir })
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

let rowsOf = async (env: Env, eids: string[]) =>
  eids.length
    ? await meta(env).query(
      stringify(and(eq('entity.eid', list(...eids)), every())),
    ) as Row[]
    : []

/**
 * Everybody who signed up at `since` or after, oldest first, each with where
 * they came from. A newcomer who has given no address yet has not signed up,
 * nor has anybody with no space of their own, and test accounts and agents'
 * checks (@yaks/platform/bots `testIs`) are not people: all are left out.
 */
export let arrivals = async (env: Env, since: string): Promise<SignUp[]> => {
  let store = meta(env)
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
    env,
    [...marked, ...unmarked].filter((r) => (r.email || r.phone) && !testIs(r)),
  )
}

/** Tell yaks.app's owners that `person` signed up, and where they came from
 * (owner-news.ts): nothing for a test account. */
export let heardJoin = (
  env: Whole,
  person: string,
  to: { send?: Tell; dir?: Pick<Directory, 'platform' | 'owners'> } = {},
) =>
  hear(env, [person], async (rows) => {
    let row = rows.get(person)! as Row
    let [came] = row.arrived ? await signUpsOf(env, [row]) : []
    return joined(person, namedOf(row as NewsRow), came ?? null)
  }, to)

// Each of `people`, who signed up, with where they came from, oldest first.
let signUpsOf = async (env: Env, people: Row[]): Promise<SignUp[]> => {
  let eids = people.map((r) => r.entity.eid)
  let referrals = eids.length
    ? await meta(env).query(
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
    (await rowsOf(env, [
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
