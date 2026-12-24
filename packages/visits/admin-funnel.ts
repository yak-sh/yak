/**
 * The funnel as the admin reads it: the counts (./funnel-read.ts) with what
 * the directory says of them, whose badges led to a sign-up and a free month
 * and who came by a verified source, and the door that answers it as data.
 *
 * @module
 */
import { type Built, line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { arrivals } from './arrivals.ts'
import type { Who } from '@yaks/platform/caller'
import { byEid, keyed } from '@yaks/platform/directory-types'
import type { Directory } from '@yaks/platform/directory-client'
import type { Row } from '@yaks/platform/directory-row'
import type { Role } from '@yaks/platform/directory-types'
import { firstAppRows, signupSourceCounts } from './firsts.ts'
import {
  type BadgeReferralCount,
  badgeReferralCounts,
  type Funnel,
  type SignupSourceCounts,
} from './funnel.ts'
import { type Counted, funnel } from './funnel-read.ts'
import { idOf } from '@yaks/platform/listing'
import { trialsSince } from '@yaks/platform/trial-state'
import type { Ledger } from '@yaks/platform/directory-types'

/** What the funnel is read with. */
export type FunnelHost = {
  env: Counted
  dir: Pick<Directory, 'appAt' | 'read' | 'count' | 'platform'>
  /** a space's Operator store, asked `q` */
  operator: (space: string, q: Built) => Promise<Row[]>
}

/** What its door takes beside that. */
export type FunnelDoor = FunnelHost & {
  dir: Pick<Directory, 'role' | 'all'>
  ledger: Ledger
  /** who asks, by their session or their bearer token */
  who: (
    req: Request,
    roleOf: (person: string) => Promise<Role | null>,
  ) => Promise<Who>
}

let badgeReferrals = async (
  dir: FunnelHost['dir'],
  since: string,
): Promise<BadgeReferralCount[]> => {
  let rows = await dir.read(
    line`.badge_referral&(.created.at>=${since}|.rewarded.at>=${since})&.referral.invitee.person.test=false&.fields=badge_referral.app,created.at,rewarded.at`,
  ) as Row[]
  let entries = rows.map((r) => ({
    app: idOf(r.badge_referral!.app),
    signed: r.created?.at ?? '',
    rewarded: r.rewarded?.at ?? '',
  }))
  let apps = await keyed<Row>(
    dir,
    entries.map((r) => r.app),
    (keys) => line`.entity.eid=${keys}&.app&.fields=app.slug,app.space`,
  )
  let spaces = byEid(
    await keyed<Row>(
      dir,
      apps.map((r) => idOf(r.app!.space)),
      (keys) => line`.entity.eid=${keys}&.space&.fields=space.slug`,
    ),
  )
  let labels = new Map(apps.map((r) => {
    let app = r.app!
    let space = spaces.get(idOf(app.space))?.space?.slug
    return [r.entity.eid, space ? `${space}/${app.slug}` : app.slug]
  }))
  return badgeReferralCounts(entries, since, (app) => labels.get(app) ?? app)
}

// Verified sources come from the directory's proof, not the visit analytics.
let signupSources = async (
  { dir, operator }: FunnelHost,
  since: string,
): Promise<SignupSourceCounts[]> => {
  let source = 'yak.sh'
  let people = await dir.read(
    line`.person&.signup_source.source=${source}&?email&?test&?newcomer&?signed_in&?started&.fields=signup_source.source,email.address,test,newcomer.client,signed_in.first,started.space`,
  ) as Row[]
  if (!people.length) return [{ source, signins: 0, apps: 0 }]
  let platform = await dir.platform()
  if (!platform) throw Error('the directory holds no platform space')
  let evidence = await firstAppRows(
    { meta: platform.eid, people },
    (q) => dir.read(q),
    async (queries) =>
      (await Promise.all(
        [...queries].map(([space, q]) => operator(space, q)),
      )).flat(),
  )
  return [signupSourceCounts(evidence, source, since)]
}

/** The funnel over the last days, or from a moment to now, or null where
 * analytics are not switched on. Sources that could not be read are left
 * out and reported. */
export let funnelOf = async (
  host: FunnelHost,
  window: number | Date,
): Promise<Funnel | null> => {
  let { env, dir } = host
  // The space each app whose badge or line was followed lives in, by its slug.
  let f = await funnel(
    env,
    window,
    async (app) => (await dir.appAt(app))?.space.slug ?? null,
  )
  if (!f) return null
  let [badges, sources] = await Promise.all([
    badgeReferrals(dir, f.since),
    signupSources(host, f.since).catch((e) => {
      caught(e, { request: 'funnel signup sources' })
      return undefined
    }),
  ])
  return { ...f, badgeReferrals: badges, signupSources: sources }
}

let refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/**
 * The funnel as data ({@link funnelOf}, the page's own read), with each
 * person who signed up in its window and where they came from (./arrivals.ts):
 * from `since`, an ISO time, or over the last `days`, a week by default. An
 * owner of the meta space is answered by a bearer token as well as by a
 * session: an agent reads what the page shows.
 */
export let funnelDoor = async (
  req: Request,
  host: FunnelDoor,
): Promise<Response> => {
  if (req.method != 'GET') {
    return refused(405, 'method_not_allowed', 'get the funnel')
  }
  let { dir, ledger } = host
  let meta = await dir.platform()
  if (!meta) {
    return refused(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await host.who(req, (person) => dir.role(meta, person))
  if (who.role != 'owner') {
    return refused(
      403,
      'not_owner',
      `the funnel is read by an owner of ${meta.slug}`,
    )
  }
  let asked = new URL(req.url).searchParams
  let since = asked.get('since')
  let at = since ? new Date(since) : null
  if (at && isNaN(at.getTime())) {
    return refused(400, 'bad_since', `not a time: ${since}`)
  }
  let f = await funnelOf(host, at ?? (Number(asked.get('days')) || 7))
  return f
    ? Response.json({
      ...f,
      people: await arrivals(ledger, f.since),
      trials: await trialsSince(dir, Date.parse(f.since)),
    })
    : refused(503, 'not_on', 'visitor counts are not switched on here')
}
