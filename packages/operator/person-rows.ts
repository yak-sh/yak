/**
 * What the person's own pages draw, read from the directory: the sidebar's
 * spaces and apps (@yaks/dashboard/side-rows), their account, browsers and
 * friends (@yaks/dashboard/account-rows), the apps a space's Apps page lists
 * (@yaks/dashboard/space-apps), a space's month against its allowances
 * (@yaks/selling/payment-rows), and what an owner must set up in a space
 * before something works (@yaks/connections/blockers). A page asks it as it
 * is drawn, and the directory answers the same as a live read of the person,
 * so the side the page drew and the one its rows redraw agree.
 *
 * @module
 */
import { ownedBy } from '@yaks/member/people-writes'
import { joinLink } from '@yaks/member/referral'
import type { Recall } from '@yaks/api/recall'
import { caught } from '@yaks/workerd/defects'
import { alertingRow, type Channel, textingRows } from './operator-settings.ts'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import { routeOf } from '@yaks/notify/alerts'
import { targetEid } from '@yaks/push'
import { type Level, writes } from '@yaks/member'
import { appCodes, appStanding } from '@yaks/member/app-authority'
import { profilePicture } from './manage-reads.ts'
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
import type { Directory } from '@yaks/platform/directory-client'
import type { Seat } from '@yaks/platform/directory-decisions'
import { walkTo } from '@yaks/platform/platform-helpers'
import type { Host } from '@yaks/platform/host'
import type { Invitation } from '@yaks/dashboard/account-rows'
import type { Desk } from '@yaks/dashboard/updates-across'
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
  SIGNS_IN,
  signsInRows,
} from '@yaks/dashboard/account-rows'
import { machine } from '@yaks/directory/app-list-tool'
import { admin } from '@yaks/identity/admission'
import { skin } from '@yaks/identity/skins'
import { addressesIn } from '@yaks/identity/addresses'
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
import { offersIn } from '@yaks/dashboard/updates-across'
import { shelf } from '@yaks/serving/app-serving'
import { kernels } from '@yaks/serving/ladder'
import { paymentPart } from '@yaks/selling/payment-rows'
import { draftedRow } from './app-canvas.ts'
import { draftedApp } from '@yaks/platform/names'
import { type ViewsEnv, visitDayRows, visitRows } from '@yaks/visits/page-views'
import { withLegacy } from '@yaks/release/draft-choice'
import {
  movedRow,
  movedSpace,
  pageOf,
} from '@yaks/connections/connections-page'
import { connectionLinks } from '@yaks/connections/connection-links'
import { directoryLinks } from '@yaks/dashboard/directory-jump'
import type { Who } from '@yaks/platform/caller'
import { grantRows, GRANTS } from '@yaks/dashboard/agents'
import {
  blockerRows,
  blockersRead,
  blockersSpace,
  type Pointings,
  type Provider,
} from '@yaks/connections/blockers'

/** What a host lends the reads of a person's pages. */
export type PersonHost<E> = {
  /** where an app stands with the gallery, in words, or nothing */
  gallery: (app: App) => string
  /** what the person's invite page offers */
  invitation: (env: E, dir: Directory, person: string) => Promise<Invitation>
  /** the chat accounts the person could link, with those they have */
  ownLinks: (
    env: E,
    rows: Bundle[],
  ) => Promise<Parameters<typeof chatLinkRows>[1]>
  /** a space's Connections page, as a row */
  connectionsRow: (
    env: E,
    dir: Directory,
    who: Who & { person: string },
    space: Space,
    ask: string,
    opts: { readOnly: boolean; catalog: boolean },
  ) => Promise<Bundle>
  updatesDesk: (env: E, dir: Directory) => Desk<Who>
  paymentRows: (
    env: E,
    dir: Directory,
    person: string,
    part: NonNullable<ReturnType<typeof paymentPart>>,
  ) => Promise<Bundle[]>
  /** what people call the payment provider */
  provider: Provider
  /** where the domains `eids` serve point */
  pointings: (
    env: E,
    dir: Directory,
    space: Space,
    eids: string[],
    recall?: Recall,
  ) => ReturnType<Pointings>
  /** an app's own role definitions, which wake its store */
  appRoleRows: (env: E, space: Space, app: App) => Promise<Bundle[]>
}

/** The reads of a person's pages that a host's part is needed for. */
export type PersonReads<E> = {
  personRows: (
    dir: Directory,
    person: string,
    line: string,
    env: E,
    opening?: { inviteApp?: string; recall?: Recall },
  ) => Promise<Bundle[]>
  connectionResults: (
    env: E,
    dir: Directory,
    person: string,
    seat: Seat,
  ) => Promise<ReturnType<typeof connectionLinks>>
  visitsRows: (
    env: E,
    dir: Directory,
    person: string,
    eid: string,
    bots?: boolean,
  ) => Promise<{ apps: Bundle[]; counts: Bundle[] }>
  visitDay: (
    env: E,
    dir: Directory,
    person: string,
    eid: string,
  ) => Promise<Bundle[]>
  dashboardApps: (person: string, eid: string, apps: App[]) => Bundle[]
  listedApps: (dir: Directory, space: Space, who: Who) => Promise<Listed[]>
}

// The apps of other people's spaces this person may open (T-124081): each app
// of a space they hold a seat in and do not own, and each app they are a guest
// of. What is in the trash opens onto nothing, so it is left out, and an app
// of a space they own is on that space's own page. `within` keeps to those
// spaces, whose seats alone are read.
export let shared = async (
  dir: Directory,
  person: string,
  within?: string[],
): Promise<{ eid: string; slug: string; title: string; space: string }[]> => {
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
): Promise<(Picked & { eid: string })[]> => {
  let seats = await dir.seated(person)
  // Only an admin's machine answers them, so who is one is asked only where a
  // space of theirs has a machine.
  let chief = seats.some((s) => machine(s, true)) &&
    await admin({ dir, person })
  return picks(seats, chief)
}

export let picks = (
  seats: Seat[],
  chief = false,
): (Picked & { eid: string })[] => {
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
    ...machine(s, chief) ? { machine: true } : {},
  }))
}

/** The directory behind site search, without warming the listed apps or
 * asking their stores for the People page's role definitions. */
export let directoryResults = (
  env: Host,
  dir: Directory,
  person: string,
  seats: Seat[],
): ReturnType<typeof directoryLinks> =>
  directoryLinks(env, seats, {
    listing: async (seats) => {
      let listing = await dir.listingIn(seats, person)
      return { apps: listing.apps, people: ranked(listing) }
    },
    grants: () => dir.granted(person),
    friends: () => friendsOf(dir, person),
    visible: (apps, role) => shelf(apps, { person, role }).mine,
  })

/** The apps of `space` that `who` may open from the side, none of them in
 * the trash. */
export let appsFor = async (
  dir: Directory,
  space: Space,
  who: Who,
): Promise<App[]> => shelf(await dir.live(space), who).mine

/** What the side shows of each of `apps`. */
export let sideApps = (
  apps: App[],
): Pick<App, 'eid' | 'slug' | 'title' | 'source' | 'generatedIcon'>[] =>
  apps.map(({ eid, slug, title, source, generatedIcon }) => ({
    eid,
    slug,
    title,
    source,
    generatedIcon,
  }))

/** The passkeys `person` signs in with, read through `dir` so the read
 * travels with whatever else the moment asks (./manage-reads.ts `foresee`). */
export let passkeysIn = (
  dir: Directory,
  person: string,
): ReturnType<typeof passkeysOf> =>
  passkeysOf({ query: (q) => dir.read(q) }, person)

/** The addresses that sign `person` in, read through `dir` as `passkeysIn`
 * is. */
export let signsInFor = (
  dir: Directory,
  person: string,
): ReturnType<typeof addressesIn> => addressesIn((q) => dir.read(q), person)

let writableSeat = async (dir: Directory, person: string, eid: string) =>
  (await dir.seatedIn(person, [eid])).find((s) =>
    !s.space.trashed && writes(s.role)
  )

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

/** The reads of a person's pages, over what a host lends. */
export let personReads = <E extends Host & ViewsEnv>(
  host: PersonHost<E>,
): PersonReads<E> => {
  /** Read the owner's connections without opening the service catalog or
   * settling sign-ins. Only the card labels and links leave the directory. */
  let connectionResults = async (
    env: E,
    dir: Directory,
    person: string,
    { space, role }: Seat,
  ) => {
    if (role != 'owner' || space.trashed) return []
    let row = await host.connectionsRow(env, dir, { person, role }, space, '', {
      readOnly: true,
      catalog: false,
    })
    return connectionLinks(space, pageOf([row])!)
  }

  /** The rows `line` asks of the person: their account, browsers, linked chat
   * accounts (whose platforms `env`'s vault says), passkeys, friends, messages with them,
   * what others shared with them, their invite (which says the number `env`
   * texts from), what the directory holds for them in a space, or the side's;
   * none for a space they hold no seat in that lets them change it. */
  let personRows = async (
    dir: Directory,
    person: string,
    line: string,
    env: E,
    opening?: { inviteApp?: string; recall?: Recall },
  ): Promise<Bundle[]> => {
    if (line == ACCOUNT) {
      let [name, email, hidden, panes, picture] = await Promise.all([
        dir.nameAt(person),
        dir.emailAt(person),
        dir.presenceHidden(person),
        dir.panes(person),
        profilePicture(dir, person),
      ])
      return [accountRow(person, {
        name: name ?? '',
        email: email ?? '',
        hidden,
        skin: skin(panes.skin),
        ...picture ? { picture } : {},
      })]
    }
    if (line == SIGNED_IN) {
      return signedInRows(await dir.browserSessions(person))
    }
    if (line == PASSKEYS) return ownPasskeyRows(await passkeysIn(dir, person))
    if (line == SIGNS_IN) {
      return signsInRows(person, await signsInFor(dir, person))
    }
    if (line == CHAT_LINKS) {
      let rows = await dir.ownConnections(person)
      return chatLinkRows(person, await host.ownLinks(env, rows))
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
        by: routeOf(channel, texting, email, pushes)?.by as Channel ??
          'updates',
        browsers: pushes.length,
        subscriptions: pushes.map(targetEid),
        ...losses[0] ? { lastLoss: losses[0].at } : {},
      })]
    }
    if (line == TEXTING) return textingRows(person, await dir.texting(person))
    if (line == SHARED_APPS) {
      return sharedRows(person, await shared(dir, person))
    }
    if (line == INVITE_PAGE) {
      return [inviteRow(person, await host.invitation(env, dir, person))]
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
        host.provider,
        env,
        (eids) => host.pointings(env, dir, space, eids, opening?.recall),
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
  let visitsRows = async (
    env: E,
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
  let visitDay = async (
    env: E,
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
    gallery: host.gallery(a) || undefined,
    installed: !!a.installed || undefined,
    visits: a.meter?.visits || undefined,
  })

  /** The Dashboard's app tiles do not show who made or deployed each app. */
  let dashboardApps = (
    person: string,
    eid: string,
    apps: App[],
  ): Bundle[] => listedRows(person, eid, apps.map(appListing))

  /** The apps of `space` its Apps page lists for `who`, each with when it was
   * made and last deployed, and by whom, as the page draws them. */
  let listedApps = async (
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
        ...s.by && made.writers.has(s.by)
          ? { name: made.writers.get(s.by) }
          : {},
      }
    return all.map((a) => ({
      ...appListing(a),
      made: named(made.of.get(a.eid)?.made),
      deployed: named(made.of.get(a.eid)?.deployed),
    }))
  }

  // Who is in a space and the Operators let into it (People page,
  // @yaks/member/people-rows), by the walk to its address, which the page
  // asked ahead (./manage-reads.ts `rowsAhead`); none but to its owner.
  let peopleRows = async (
    dir: Directory,
    person: string,
    line: string,
    eid: string,
    env: E,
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
            let definitions = await host.appRoleRows(env, space, app)
            let reviewers = people.reviewers.get(app.eid)
            return definitions.flatMap((row) => {
              let name = (row.app_role as { name?: string } | undefined)?.name
              let doc = row.doc as { title?: string; body?: string } | undefined
              let assigned = name && reviewers?.get(name)
              let reviewer = 'The space owners'
              if (assigned == 'operator') reviewer = 'The space’s Operator'
              else if (assigned) {
                let held = people.held.filter((place) =>
                  place.person == assigned
                )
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
        name: r.space.operator,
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
    env: E,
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
    if (paid) return await host.paymentRows(env, dir, person, paid)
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
    if (listed) {
      return listedRows(person, eid, await listedApps(dir, space, who))
    }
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
        await offersIn(host.updatesDesk(env, dir), space, who),
      )
    }
    // Read again on every commit that may move it, so it starts none of them:
    // the page that draws the side does (./manage-door.ts `warmRoster`).
    return appRows(person, eid, sideApps(await appsFor(dir, space, who)))
  }

  return {
    personRows,
    connectionResults,
    visitsRows,
    visitDay,
    dashboardApps,
    listedApps,
  }
}
