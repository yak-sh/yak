import { joinLink } from '@yaks/member/referral'
import type { Recall } from '@yaks/api/recall'
import { caught } from '@yaks/workerd/defects'
// What the person's own pages draw, read from the directory: the sidebar's
// spaces and apps (@yaks/dashboard/side-rows), their account, browsers and
// friends (@yaks/dashboard/account-rows), the apps a space's Apps page lists
// (@yaks/dashboard/space-apps), a space's month against its allowances
// (@yaks/selling/payment-rows), and what an owner must set up in a space
// before something works (@yaks/connections/blockers). A page asks it as it is
// drawn (manage.ts `beside`), and the directory answers the same as a live
// read of the person (graph.ts `/person/ws`), so the side the page drew and
// the one its rows redraw agree.
import {
  alertingRow,
  type Channel,
  textingRows,
} from '@yaks/operator/operator-settings'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import { routeOf } from '@yaks/notify/alerts'
import { targetEid } from '@yaks/push'
import { type Level, writes } from '@yaks/member'
import { appCodes, appStanding } from '@yaks/member/app-authority'
import type { Bundle } from '@yaks/graph'
import { logoPath } from '@yaks/platform/routes'
import {
  appRows,
  appsOf,
  appsSpace,
  type Picked,
  SIDE_SPACES,
  sideApps as appsLine,
  spaceRows,
} from '@yaks/dashboard/side-rows'
import type { Env } from './env.ts'
import { visitDayRows, visitRows } from './views.ts'
import { appRoleRows, type Directory, type Seat, walkTo } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import {
  type Listed,
  listedRows,
  listedSpace,
} from '@yaks/dashboard/space-apps'
import {
  suggested,
  suggestedSpace,
  suggestionRows,
  workRows,
  workSpace,
} from '@yaks/dashboard/dashboard'
import { pilled, standing } from './gallery-row.ts'
import {
  ACCOUNT,
  accountRow,
  CHAT_LINKS,
  chatLinkRows,
  FRIEND_MESSAGES,
  friendRows,
  FRIENDS,
  HELD_MESSAGES,
  INVITE_PAGE,
  inviteRow,
  messageRows,
  ownPasskeyRows,
  PASSKEYS,
  SHARED_APPS,
  sharedRows,
  SIGNED_IN,
  signedInRows,
} from '@yaks/dashboard/account-rows'
import { skin } from '@yaks/identity/skins'
import { invitation } from './referral.ts'
import { passkeysOf } from '@yaks/identity/passkeys'
import { friendList, messagesOf } from '@yaks/friends/friend-acts'
import { friendsOf } from '@yaks/friends/friend-reads'
import {
  admittedRows,
  admittedSpace,
  appRoleRow,
  holderRows,
  holdersSpace,
  initialRoleApps,
  INVITABLE,
  type Invitable,
  invitableRows,
  invitableSpace,
} from '@yaks/member/people-rows'
import { ranked } from '@yaks/member/space-people'
import { offerRows, offersSpace } from '@yaks/dashboard/offer-rows'
import { updatesDesk } from './updates.ts'
import { offersIn } from '@yaks/dashboard/updates-across'
import { shelf } from '@yaks/serving/app-serving'
import { kernels } from '@yaks/serving/ladder'
import { part as readPart } from '@yaks/effects/progress'
import { allowancesRow, missingRow } from '@yaks/billing/plan-rows'
import { paymentPart } from '@yaks/selling/payment-rows'
import { donationAccountsFor, invoiceProgress } from './payment-reads.ts'
import { provider } from './payments.ts'
import { draftedRow } from '@yaks/operator/app-canvas'
import { draftedApp } from '@yaks/platform/names'
import { withLegacy } from '@yaks/release/draft-choice'
import {
  movedRow,
  movedSpace,
  pageOf,
} from '@yaks/connections/connections-page'
import { connectionLinks } from '@yaks/connections/connection-links'
import { directoryLinks } from '@yaks/dashboard/directory-jump'
import { gauges } from '@yaks/billing/standing'
import { budget, monthOf, spent } from '@yaks/billing/meter'
import { split } from '@yaks/billing/budget'
import type { Who } from '@yaks/platform/caller'
import { grantRows, GRANTS } from '@yaks/dashboard/agents'
import {
  blockerRows,
  blockersRead,
  blockersSpace,
} from '@yaks/connections/blockers'

// The apps of other people's spaces this person may open (T-124081): each app
// of a space they hold a seat in and do not own, and each app they are a guest
// of. What is in the trash opens onto nothing, so it is left out, and an app
// of a space they own is on that space's own page. `within` keeps to those
// spaces, whose seats alone are read.
export let shared = async (
  dir: Directory,
  person: string,
  within?: string[],
) => {
  let [seats, all] = await Promise.all([
    within ? dir.seatedIn(person, within) : dir.seats(person),
    dir.granted(person),
  ])
  let granted = within ? all.filter((g) => within.includes(g.space.eid)) : all
  let owned = new Set(
    seats.filter((s) => s.role == 'owner').map((s) => s.space.eid),
  )
  let spaces = seats.map((s) => s.space)
    .filter((s) => !owned.has(s.eid) && !s.trashed)
  let seated = (await dir.apps(spaces)).map((app) => ({
    space: spaces.find((s) => s.eid == app.space)!,
    app,
  }))
  // One row an app, however it was shared: a seat and a grant can both
  // reach it.
  let each = new Map([...seated, ...granted].map((g) => [g.app.eid, g]))
  return [...each.values()]
    .filter(({ space, app }) =>
      !owned.has(space.eid) && !space.trashed && !app.trashed &&
      !kernels(app)
    )
    .map(({ space, app }) => ({
      eid: app.eid,
      slug: app.slug,
      title: app.title,
      space: space.slug,
    }))
}

// The spaces the side's selector offers: every one this person may work in,
// the platform's own `yak` among them for its owners, as the admin's
// directory lists their seats, the one they open first at the top, then
// those they own, then those they are a member of.
export let pickable = async (
  dir: Directory,
  person: string,
): Promise<(Picked & { eid: string })[]> => picks(await dir.seated(person))

export let picks = (seats: Seat[]): (Picked & { eid: string })[] => {
  let kept = seats.filter((s) => !s.space.trashed && writes(s.role))
    .sort((a, b) =>
      Number(b.own) - Number(a.own) ||
      Number(b.role == 'owner') - Number(a.role == 'owner')
    )
  return kept.map((s) => ({
    eid: s.space.eid,
    slug: s.space.slug,
    title: s.space.title,
    owner: s.role == 'owner',
    own: s.own,
    operator: s.space.operator,
    logo: logoPath(s.space),
  }))
}

/** The directory behind site search, without warming the listed apps or
 * asking their stores for the People page's role definitions. */
export let directoryResults = (
  env: Env,
  dir: Directory,
  person: string,
  seats: Seat[],
) =>
  directoryLinks(env, seats, {
    listing: async (seats) => {
      let listing = await dir.listingIn(seats, person)
      return { apps: listing.apps, people: ranked(listing) }
    },
    grants: () => dir.granted(person),
    friends: () => friendsOf(dir, person),
    visible: (apps, role) => shelf(apps, { person, role }).mine,
  })

/** Read the owner's connections without opening the service catalog or
 * settling sign-ins. Only the card labels and links leave the directory. */
export let connectionResults = async (
  env: Env,
  dir: Directory,
  person: string,
  { space, role }: Seat,
) => {
  if (role != 'owner' || space.trashed) return []
  let { connectionsRow } = await import('./connections.ts')
  let row = await connectionsRow(env, dir, { person, role }, space, '', {
    readOnly: true,
    catalog: false,
  })
  return connectionLinks(space, pageOf([row])!)
}

/** The apps of `space` that `who` may open from the side, none of them in
 * the trash. */
export let appsFor = async (dir: Directory, space: Space, who: Who) =>
  shelf(await dir.live(space), who).mine

/** What the side shows of each of `apps`. */
export let sideApps = (apps: App[]) =>
  apps.map(({ eid, slug, title, source, generatedIcon }) => ({
    eid,
    slug,
    title,
    source,
    generatedIcon,
  }))

/** The passkeys `person` signs in with, read through `dir` so the read
 * travels with whatever else the moment asks (manage.ts `foresee`). */
export let passkeysIn = (dir: Directory, person: string) =>
  passkeysOf({ query: (q) => dir.read(q) }, person)

/** The rows `line` asks of the person: their account, browsers, linked chat
 * accounts (whose platforms `env`'s vault says), passkeys, friends, messages with them,
 * what others shared with them, their invite (which says the number `env`
 * texts from), what the directory holds for them in a space, or the side's;
 * none for a space they hold no seat in that lets them change it. */
export let personRows = async (
  dir: Directory,
  person: string,
  line: string,
  env: Env,
  opening?: { inviteApp?: string; recall?: Recall },
): Promise<Bundle[]> => {
  if (line == ACCOUNT) {
    let [name, email, hidden, panes] = await Promise.all([
      dir.nameAt(person),
      dir.emailAt(person),
      dir.presenceHidden(person),
      dir.panes(person),
    ])
    return [accountRow(person, {
      name: name ?? '',
      email: email ?? '',
      hidden,
      skin: skin(panes.skin),
    })]
  }
  if (line == SIGNED_IN) {
    return signedInRows(await dir.browserSessions(person))
  }
  if (line == PASSKEYS) return ownPasskeyRows(await passkeysIn(dir, person))
  if (line == CHAT_LINKS) {
    let [{ ownLinks }, rows] = await Promise.all([
      import('./chat.ts'),
      dir.ownConnections(person),
    ])
    return chatLinkRows(person, await ownLinks(env, rows))
  }
  if (line == ALERTING) {
    let [channel, texting, email, pushes, losses] = await Promise.all([
      dir.alerts(person),
      dir.texting(person),
      dir.emailAt(person),
      dir.pushes(person),
      dir.pushLosses(person, 1),
    ])
    return [alertingRow(person, {
      channel,
      by: routeOf(channel, texting, email, pushes)?.by as Channel ?? 'updates',
      browsers: pushes.length,
      subscriptions: pushes.map(targetEid),
      ...losses[0] ? { lastLoss: losses[0].at } : {},
    })]
  }
  if (line == TEXTING) return textingRows(person, await dir.texting(person))
  if (line == SHARED_APPS) return sharedRows(person, await shared(dir, person))
  if (line == INVITE_PAGE) {
    return [inviteRow(person, await invitation(env, dir, person))]
  }
  if (line == GRANTS) {
    return grantRows(person, (await dir.grants(person)).rows)
  }
  if (line == FRIENDS) {
    return friendRows(
      person,
      await friendList(dir, person, (within) => shared(dir, person, within)),
    )
  }
  if (line == FRIEND_MESSAGES) {
    return messageRows(
      (await messagesOf(dir, person, HELD_MESSAGES)).map((m) => ({
        eid: m.eid,
        from: m.outgoing ? person : m.friend,
        to: m.outgoing ? m.friend : person,
        words: m.words,
        at: m.at,
        read: m.read,
        operator: m.operator,
        ...m.invite ? { invite: m.invite } : {},
      })),
    )
  }
  let inviting = invitableSpace(line)
  if (line == INVITABLE || inviting) {
    let [friends, roster] = await Promise.all([
      friendsOf(dir, person),
      inviting ? dir.inviteRoster(person, inviting) : undefined,
    ])
    if (roster === null) return []
    let choices = new Map<string, Invitable>(
      [...roster ?? []].map(([person, { name, email }]) => [
        person,
        { person, name, email },
      ]),
    )
    for (let f of friends) {
      if (f.standing == 'friend') {
        choices.set(f.person, {
          person: f.person,
          name: f.name,
        })
      }
    }
    let handles = await dir.personHandles([...choices.keys()])
    return invitableRows(
      person,
      [...choices.values()].sort((a, b) => a.name.localeCompare(b.name))
        .map((choice) => {
          let handle = handles.get(choice.person)
          return handle ? { ...choice, handle } : choice
        }),
      inviting,
    )
  }
  let people = holdersSpace(line) ?? admittedSpace(line)
  if (people) return await peopleRows(dir, person, line, people, env, opening)
  // What an owner must set up before something in the space works; none
  // to anyone else.
  let blocked = blockersSpace(line)
  if (blocked) {
    let space = await ownedBy(dir, person, blocked)
    if (!space) return []
    let all = await blockersRead(
      (q) => dir.read(q),
      space,
      dir.apps(space),
      provider,
      env,
      async (eids) =>
        (await import('./domains.ts')).pointings(
          env,
          dir,
          space,
          eids,
          await (await import('./domain-zone.ts'))
            .zonedOf(env, dir, space, opening?.recall),
          opening?.recall,
        ),
    )
    return blockerRows(person, blocked, all)
  }
  return await sideRows(dir, person, line, env)
}

/** What the Visits page of the space `eid` is drawn from: its apps as the
 * side lists them to `person`, and their views from Cloudflare's analytics
 * (@yaks/dashboard/visit-counts), which no store holds, people's or every
 * visit (`bots`). None for a space they hold no seat in that lets them change
 * it. */
export let visitsRows = async (
  env: Env,
  dir: Directory,
  person: string,
  eid: string,
  bots = false,
): Promise<{ apps: Bundle[]; counts: Bundle[] }> => {
  let apps = await personRows(dir, person, appsLine(eid), env)
  let counts = await visitRows(
    env,
    eid,
    appsOf(apps, eid).map((a) => a.eid),
    bots,
  )
  return { apps, counts }
}

/** The last day's visits to the apps of the space `eid` that `person` may
 * open, as rows (@yaks/dashboard/visit-counts `dayVisits`). */
export let visitDay = async (
  env: Env,
  dir: Directory,
  person: string,
  eid: string,
): Promise<Bundle[]> => {
  let apps = await personRows(dir, person, appsLine(eid), env)
  return visitDayRows(env, eid, appsOf(apps, eid).map((a) => a.eid))
}

let appListing = (a: App): Listed => ({
  eid: a.eid,
  slug: a.slug,
  title: a.title,
  source: a.source,
  generatedIcon: a.generatedIcon,
  home: a.home || undefined,
  access: a.access,
  chat: a.chat,
  gallery: pilled(standing(a)) || undefined,
  installed: !!a.installed || undefined,
  visits: a.meter?.visits || undefined,
})

let writableSeat = async (dir: Directory, person: string, eid: string) =>
  (await dir.seatedIn(person, [eid])).find((s) =>
    !s.space.trashed && writes(s.role)
  )

/** The Dashboard's app tiles do not show who made or deployed each app. */
export let dashboardApps = (
  person: string,
  eid: string,
  apps: App[],
): Bundle[] => listedRows(person, eid, apps.map(appListing))

/** The apps of `space` its Apps page lists for `who`, each with when it was
 * made and last deployed, and by whom, as the page draws them. */
export let listedApps = async (
  dir: Directory,
  space: Space,
  who: Who,
): Promise<Listed[]> => {
  let [{ all }, made] = await Promise.all([
    dir.live(space).then((apps) => shelf(apps, who)),
    dir.provenance(walkTo(space.slug, space.eid)),
  ])
  let named = (s?: { at: string; by: string | null } | null) =>
    s &&
    {
      ...s,
      ...s.by && made.writers.has(s.by) ? { name: made.writers.get(s.by) } : {},
    }
  return all.map((a) => ({
    ...appListing(a),
    made: named(made.of.get(a.eid)?.made),
    deployed: named(made.of.get(a.eid)?.deployed),
  }))
}

/** What the Dashboard of `space` suggests to `who`
 * (@yaks/dashboard/dashboard `suggested`): by its facts, about its apps most
 * opened first, but what they dismissed. */
let suggestionsFor = async (dir: Directory, space: Space, who: Who) => {
  let apps = (await appsFor(dir, space, who))
    .toSorted((a, b) => (b.meter?.visits ?? 0) - (a.meter?.visits ?? 0))
  let walk = walkTo(space.slug, space.eid)
  let { uses, dismissed } = await dir.suggesting(walk, apps, who.person!)
  return suggested({
    operator: space.operator,
    uses: { ...uses, selling: !!space.seller },
    apps,
    dismissed,
  })
}

/** The space `eid` when `person` owns it, out of the trash. */
export let ownedBy = async (dir: Directory, person: string, eid: string) =>
  (await dir.seatedIn(person, [eid], 'owner')).find((s) => !s.space.trashed)
    ?.space

// Who is in a space and the Operators let into it (People page,
// @yaks/member/people-rows), by the walk to its address, which the page
// asked ahead (manage.ts `rowsAhead`); none but to its owner.
let peopleRows = async (
  dir: Directory,
  person: string,
  line: string,
  eid: string,
  env: Env,
  opening?: { inviteApp?: string },
): Promise<Bundle[]> => {
  let space = await ownedBy(dir, person, eid)
  if (!space) return []
  let walk = walkTo(space.slug, space.eid)
  if (holdersSpace(line)) {
    let [people, live] = await Promise.all([
      dir.people(walk, person),
      dir.live(space),
    ])
    // Each definition read wakes an app store. Keep the initial document
    // independent of unrelated stores, including on a speculative menu fetch.
    let apps = live.filter((app) => !app.trashed)
    if (opening) apps = initialRoleApps(apps, people.held, opening.inviteApp)
    let roles = await Promise.all(
      apps.map(async (app) => {
        try {
          let definitions = await appRoleRows(env, space, app)
          let reviewers = people.reviewers.get(app.eid)
          return definitions.flatMap((row) => {
            let name = (row.app_role as { name?: string } | undefined)?.name
            let doc = row.doc as { title?: string; body?: string } | undefined
            let assigned = name && reviewers?.get(name)
            let reviewer = 'The space owners'
            if (assigned == 'operator') reviewer = 'The space’s Operator'
            else if (assigned) {
              let held = people.held.filter((place) => place.person == assigned)
              let seat = held.find((place) => place.held == 'seat')?.role as
                | Level
                | undefined
              let grants = held.filter((place) =>
                place.held == 'grant' && place.on == app.eid
              ).map((place) => place.role)
              if (appCodes(appStanding(seat, grants, definitions))) {
                reviewer = people.persons.get(assigned)?.name || reviewer
              }
            }
            return name
              ? [
                appRoleRow({
                  app: app.eid,
                  name,
                  title: doc?.title ?? name,
                  body: doc?.body ?? '',
                  reviewer,
                }),
              ]
              : []
          })
        } catch (error) {
          caught(error, {
            request: 'People role definitions',
            app: app.slug,
            space: space.slug,
          })
          return []
        }
      }),
    )
    return [
      ...holderRows(
        person,
        eid,
        ranked(people).map(({ eid: place, link, ...p }) => ({
          place,
          ...p,
          ...link ? { link: joinLink(env, link.code) } : {},
        })),
      ),
      ...roles.flat(),
    ]
  }
  return admittedRows(
    person,
    eid,
    (await dir.admits(walk)).map((r) => ({
      operator: r.space.eid,
      slug: r.space.slug,
      title: r.space.title,
      role: r.role,
    })),
  )
}

let sideRows = async (
  dir: Directory,
  person: string,
  line: string,
  env: Env,
): Promise<Bundle[]> => {
  if (line == SIDE_SPACES) {
    return spaceRows(person, await pickable(dir, person))
  }
  let drafted = draftedApp(line)
  if (drafted) return await draftedRows(dir, person, drafted)
  let moved = movedSpace(line)
  if (moved) {
    return await ownedBy(dir, person, moved) ? [movedRow(person, moved)] : []
  }
  let paid = paymentPart(line)
  if (paid) return await paymentRows(dir, person, paid)
  let apps = appsSpace(line)
  let offers = offersSpace(line)
  let listed = listedSpace(line)
  let work = workSpace(line)
  let offered = suggestedSpace(line)
  let eid = apps ?? offers ?? listed ?? work ?? offered
  if (!eid) return []
  let seat = await writableSeat(dir, person, eid)
  if (!seat) return []
  let { space, role } = seat
  let who = { person, role }
  if (listed) return listedRows(person, eid, await listedApps(dir, space, who))
  if (work) {
    let walk = walkTo(space.slug, space.eid)
    return workRows(person, eid, await dir.agentWork(walk, space.operator))
  }
  if (offered) {
    return suggestionRows(person, eid, await suggestionsFor(dir, space, who))
  }
  if (!apps) {
    return offerRows(
      person,
      eid,
      await offersIn(updatesDesk(env, dir), space, who),
    )
  }
  // Read again on every commit that may move it, so it starts none of them:
  // the page that draws the side does (manage.ts `warmRoster`).
  return appRows(person, eid, sideApps(await appsFor(dir, space, who)))
}

// Where an app's drafts stand, to a person seated in its space: what the
// page graph's door reads the app beside the chat again on (canvas-read.ts).
let draftedRows = async (
  dir: Directory,
  person: string,
  eid: string,
): Promise<Bundle[]> => {
  let at = await dir.appAt(eid)
  if (!at) return []
  let seated = (await dir.seated(person)).some((s) =>
    s.space.eid == at.space.eid && !s.space.trashed
  )
  if (!seated) return []
  let { app } = at
  let [write, rows] = await Promise.all([
    dir.newestWrite(app),
    dir.drafts(app),
  ])
  let drafts = withLegacy(app, rows)
  return [draftedRow(person, eid, {
    write,
    drafts: drafts.map((d) => d.eid),
    previews: drafts.map((d) => d.previewed),
    source: app.source ?? null,
  })]
}

// A space's payments, to its owner. The allowances are the page's rows, the
// month as the space's row holds it. The rest the page graph's door reads of
// the provider (payment-reads.ts) on the space's row as the directory
// answers it here, `paymentAccount`, which the page never sees.
let paymentRows = async (
  dir: Directory,
  person: string,
  { part, space: eid }: NonNullable<ReturnType<typeof paymentPart>>,
): Promise<Bundle[]> => {
  let seat = (await dir.seated(person)).find((s) =>
    s.space.eid == eid && !s.space.trashed && s.role == 'owner'
  )
  if (!seat) return []
  let { space } = seat
  if (part == 'allowances') {
    let month = await readPart(
      async () => {
        let { all } = shelf(await dir.live(space), { person, role: 'owner' })
        let now = new Date()
        let [paying, unsure] = await Promise.all([
          dir.withBudget(space),
          dir.unmeasured(walkTo(space.slug, space.eid), monthOf(now)),
        ])
        let draw = budget(paying, now)
        return allowancesRow(eid, {
          limits: gauges(space, all.length),
          budget: {
            ...split(draw.spent, unsure.get(space.eid)),
            limit: draw.limit,
          },
          read: spent(space).at || null,
        })
      },
      (error) =>
        caught(error, { request: 'read billing usage', space: space.slug }),
    )
    return [
      month.ok ? month.value : missingRow(
        'allowances',
        eid,
        'We couldn’t load this month’s usage. Reload Billing to check your allowances.',
      ),
    ]
  }
  return [{
    entity: { eid },
    paymentAccount: {
      ...accountOf(space),
      ...part == 'planCard'
        ? { invoicing: await invoiceProgress(dir, space) }
        : {},
    },
    ...(part == 'selling'
      ? { donations: await donationAccountsFor(dir, space, person) }
      : {}),
  }]
}

/** What a space's payments are read of its directory row: its plan,
 * seller, use past the plan and month. */
export let accountOf = (space: Space) => ({
  tier: space.tier,
  plan: space.plan,
  seller: space.seller ?? null,
  overage: space.overage ?? null,
  comped: space.comped ?? null,
  budget: space.budget,
  starter: space.starter ?? null,
  meter: space.meter,
})
