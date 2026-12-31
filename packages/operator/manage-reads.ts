/**
 * What the dashboard reads of a person and their space: the reads a page asks
 * ahead so they travel in one trip, and what its side holds.
 *
 * @module
 */
import { monthOf } from '@yaks/billing/meter'
import { invoiceProgress, rewardsOf } from '@yaks/billing/plan-reads'
import { chatRows } from '@yaks/connections/connections-rows'
import { waitingCounts } from '@yaks/dashboard/update-waiting'
import { type Desk, waitingRows } from '@yaks/dashboard/updates-across'
import { seatsOfPerson } from '@yaks/directory/directory'
import { within } from '@yaks/fp'
import {
  friendsOf as standingWith,
  reachableSpaces,
} from '@yaks/friends/friend-reads'
import type { Payments } from '@yaks/host/payments'
import { admin } from '@yaks/identity/admission'
import type { AgentRows } from '@yaks/identity/agent-rows'
import { codeAhead } from '@yaks/member/referral'
import { pictureVersion } from '@yaks/identity/profile-picture'
import { pictureAt } from '@yaks/platform/profile-picture'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Seat } from '@yaks/platform/directory-decisions'
import type { App, Space } from '@yaks/platform/directory-types'
import { SLUG } from '@yaks/platform/names'
import { type Walk, walkTo } from '@yaks/platform/platform-helpers'
import type { ManageView } from '@yaks/platform/routes'
import type { Support } from '@yaks/selling/support-contract-door'
import { shelf } from '@yaks/serving/app-serving'
import type { Warming } from '@yaks/serving/app-warm'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { reachOf } from './operator-beyond.ts'
import type { Ways } from './operator-ways.ts'
import {
  appsFor,
  passkeysIn,
  pickable,
  sideApps,
  signsInFor,
} from './person-rows.ts'
import type { Beside } from './talk-side.ts'

/** A signed-in person, as a page of theirs asks. */
export type Owner = Who & { person: string }

/** The space a page of one is at, while the read that learns it is in flight,
 * and whether the page is drawn on the dashboard, not the chat app. */
export type Ahead<E> = {
  env: E
  slug: string
  space: Promise<Space | null>
  search: URLSearchParams
  drawn: boolean
}

/** The side's reads that need only the signed-in person, before a space is
 * picked. The request remembers the same directory reads for `beside`. */
export let sideReads = (
  dir: Directory,
  { person, administrative }: Pick<Owner, 'person' | 'administrative'>,
): SideReads =>
  [
    pickable(dir, person),
    dir.nameAt(person),
    dir.panes(person),
    administrative ?? admin({ dir, person }),
    profilePicture(dir, person),
  ] as const

/** The apps that side may list, read before the person's seats say which space
 * it holds, so they travel in the page's first trip: the chosen space's, or
 * where none is chosen those of every space they sit in. */
export let sideShelf = (
  dir: Directory,
  person: string,
  chosen?: string | null,
): Promise<App[]> =>
  dir.live(
    chosen && SLUG.test(chosen) ? walkTo(chosen, '') : seatsOfPerson(person),
  )

/** How long a page waits on the person's Updates counts beyond its other
 * reads before it is drawn with its badges hidden, for the page graph to
 * say them (@yaks/dashboard/side-browser). */
export let WAITING_WAIT: number = 500

/** The side's reads, each under way. */
export type SideReads = readonly [
  ReturnType<typeof pickable>,
  ReturnType<Directory['nameAt']>,
  ReturnType<Directory['panes']>,
  boolean | Promise<boolean>,
  Promise<string | undefined>,
]

/** The optional picture never holds up the rest of the dashboard if unavailable. */
export let profilePicture = async (
  dir: Directory,
  person: string,
): Promise<string | undefined> => {
  try {
    return pictureAt(person, await pictureVersion(dir, person))
  } catch (error) {
    caught(error, { request: 'profile picture lookup' })
  }
}

/** The space the side holds on a page of the person's own. */
export type SideHeld = {
  eid: string
  slug: string
  owner: boolean
  support: boolean
  apps: ReturnType<typeof sideApps>
}

/** What a host lends the dashboard's reads. */
export type ManageReadsHost<E> =
  & Pick<AgentRows<E>, 'agentsIn'>
  & Pick<Warming<E>, 'warmApps'>
  & {
    /** starts the vault's read of which chat platforms offer a bot */
    keptAhead: (env: E) => Promise<void>
    /** the outside services holding a grant from the person */
    services: (env: E, person: string, dir: Directory) => Promise<unknown>
    supportFor: (
      env: E,
      space: Walk,
      dir: Directory,
    ) => Promise<Support | null>
    /** starts the Connections page's reads */
    connectionsAsked: (
      env: E,
      space: Promise<Space>,
      person: string,
      asked: {
        dir: Directory
        by: Walk['path']
        own: Promise<boolean>
        add?: string
        servers: boolean
      },
    ) => Promise<unknown>
    updatesDesk: (env: E, dir: Directory) => Desk<Who>
    payments: (env: E) => Promise<Payments>
    /** how a space's Operator is reached */
    waysOf: (
      env: E,
      space: Space,
      owner: boolean,
      rows: Awaited<ReturnType<typeof chatRows>>,
    ) => Promise<Ways>
  }

/** The dashboard's reads that need a host's part. */
export type ManageReads<E> = {
  foresee: (
    dir: Directory,
    person: string,
    view: ManageView,
    here?: Ahead<E>,
    chat?: boolean,
  ) => void
  beside: (
    env: E,
    dir: Directory,
    space: Space,
    who: Owner,
    roster?: Promise<ReturnType<typeof sideApps>>,
    contact?: boolean,
    counted?: boolean,
  ) => Promise<Beside>
  sideIn: (
    env: E,
    dir: Directory,
    person: string,
    picks: ReturnType<typeof pickable>,
    chosen?: string | null,
  ) => Promise<SideHeld | null>
}

/** The dashboard's reads, over what a host lends. */
export let manageReads = <E>(host: ManageReadsHost<E>): ManageReads<E> => {
  // What a dashboard page will ask the directory, asked at once so it travels
  // with whatever else this moment asks (directory-copy.ts `gathered`): each is
  // answered again from this reading when the page comes to it (hops.ts
  // `recall`), and a failure is the page's to meet when it does. A seat names its
  // space, so the side's selector comes with the person's seats; a page with
  // the chat app's side (`beside`) asks the space's chat connections, which
  // its Reach section lists.
  let foresee = (
    dir: Directory,
    person: string,
    view: ManageView,
    here?: Ahead<E>,
    chat = false,
  ): void => {
    let seats = dir.seated(person)
    // Every page holding the Operator's view draws its pane with the ways to
    // reach it from the first paint: the chat, and the Dashboard and Updates,
    // which hold the chat as a view of theirs.
    let sided = view == 'matches' || view == 'dashboard' || view == 'updates' ||
      view == 'operator' && chat
    // The invite's code, minted while the person is anywhere on the dashboard,
    // so Invite only reads it.
    background(
      codeAhead(dir, person, apart).catch((e) =>
        caught(e, { request: 'invite code' })
      ),
    )
    void Promise.allSettled([
      dir.nameAt(person),
      seats,
      // Whether the side offers Admin.
      admin({ dir, person }),
      ...view == 'shared' ? [dir.granted(person)] : [],
      // Agents lists the person's grants (grant-rows.ts `listing`), read after
      // identity.ts loads: asked here, they travel in the page's first trip.
      ...view == 'agents' ? [dir.grants(person)] : [],
      // Profile's linked chat accounts (@yaks/operator/person-rows
      // `personRows`, CHAT_LINKS), and the passkeys and
      // addresses they sign in with (PASSKEYS, SIGNS_IN).
      ...view == 'profile'
        ? [
          dir.ownConnections(person),
          passkeysIn(dir, person),
          signsInFor(dir, person),
        ]
        : [],
      // The chat draws the lists their servers offer (operator-lists.ts), once
      // it knows the conversation is their landing.
      ...view == 'operator' && chat ? [dir.listings(person)] : [],
      ...here?.drawn
        ? [
          // The side counts the trash, numbers and domains among it (`desk`).
          ...view == 'dashboard' ? [] : [
            dir.lines(walkTo(here.slug, here.space.then((s) => s?.eid ?? ''))),
            dir.hosts(walkTo(here.slug, here.space.then((s) => s?.eid ?? ''))),
          ],
          ...rowsAhead(dir, person, view, seats, here),
        ]
        : [],
      ...here && sided
        ? [
          chatRows(
            dir,
            walkTo(here.slug, here.space.then((s) => s?.eid ?? '')),
          ),
        ]
        : [],
    ])
    // The side's ways to reach the Operator (operator-ways.ts `waysOf`) say
    // where it can be added, which the vault says of the platform as a whole.
    if (here && sided) {
      void host.keptAhead(here.env).catch(() => {})
    }
  }

  // The rows a page of a space shows of its own (`desk`), asked by the walk to
  // its address as the page asks them once it knows the space, so they travel
  // beside the read that learns it (`page`). What the page may show is decided
  // only once that read answers.
  let rowsAhead = (
    dir: Directory,
    person: string,
    view: ManageView,
    seats: Promise<Seat[]>,
    at: Ahead<E>,
  ): Promise<unknown>[] => {
    let walk = walkTo(at.slug, at.space.then((s) => s?.eid ?? ''))
    // The person's own agents, which the page shows only if they are in hand
    // by the time it is drawn (`desk`), and who made and last deployed each app.
    if (view == 'apps') {
      return [host.agentsIn(at.env, dir, person), dir.provenance(walk)]
    }
    if (view == 'new') return [host.agentsIn(at.env, dir, person)]
    if (view == 'billing') {
      return [
        dir.domainOrders(walk),
        dir.freeBudget(),
        dir.unmeasured(walk, monthOf(new Date())),
        invoiceProgress(dir, { slug: at.slug }),
        rewardsOf(dir, { slug: at.slug }),
        host.supportFor(at.env, walk, dir),
      ]
    }
    if (view == 'people') {
      return [
        dir.people(walk, person),
        dir.admits(walk),
        standingWith(dir, person),
        dir.inviteRoster(person, walk.eid),
      ]
    }
    if (view == 'domains') {
      return [
        dir.domainOrders(walk),
        dir.zoned(walk),
        reachableSpaces(dir, person),
      ]
    }
    if (view == 'operator') {
      return [
        host.supportFor(at.env, walk, dir),
        reachOf(dir, walk, person),
        chatRows(dir, walk),
        dir.texting(person),
        dir.alerts(person),
        dir.emailAt(person),
        dir.pushes(person),
        dir.pushLosses(person, 1),
      ]
    }
    if (view != 'connections') return []
    return [
      dir.appCount(walk),
      // The outside services holding a grant from the person, shown only on
      // their own space, asked before the page knows whether it is.
      host.services(at.env, person, dir),
      host.connectionsAsked(
        at.env,
        at.space.then((s) => s ?? Promise.reject(new Error('no space here'))),
        person,
        {
          dir,
          by: walk.path,
          own: seats.then((all) =>
            all.some((s) => s.own && s.space.slug == at.slug)
          ),
          add: at.search.get('detail') ?? undefined,
          servers: true,
        },
      ),
    ]
  }

  // The person's Updates counts by space, as the page graph says them
  // (@yaks/dashboard/updates-across `waitingRows`), or none when they are not in within
  // `WAITING_WAIT`.
  let waitingIn = async (
    env: E,
    dir: Directory,
    who: Owner,
  ) => {
    try {
      let rows = await within(
        waitingRows(host.updatesDesk(env, dir), who),
        WAITING_WAIT,
      )
      return rows ? waitingCounts(rows) : undefined
    } catch (e) {
      caught(e, { request: 'Updates count' })
    }
  }

  // What the chat app's side holds (@yaks/operator/talk-side `Beside`), asked at once:
  // the spaces its selector offers, the apps here this person may open, what
  // they are called, whether they are the platform's admin, every way to
  // reach its Operator, and, for a document's load (`counted`), how many of
  // their Updates wait on them in each space. All Updates reads seats across
  // spaces without the page read that normally answers `administrative`.
  let beside = async (
    env: E,
    dir: Directory,
    space: Space,
    who: Owner,
    roster = appsFor(dir, space, who).then((mine) => (
      host.warmApps(env, space, mine), sideApps(mine)
    )),
    contact = true,
    counted = false,
  ): Promise<Beside> => {
    let [
      [spaces, name, panes, platformAdmin, picture],
      apps,
      ways,
      waiting,
      provider,
      support,
    ] = await Promise
      .all([
        Promise.all(sideReads(dir, who)),
        roster,
        // As the page asked it ahead (`foresee`), so it is answered from there.
        contact
          ? chatRows(dir, walkTo(space.slug, space.eid)).then((rows) =>
            host.waysOf(
              env,
              space,
              who.role == 'owner',
              rows,
            )
          )
          : undefined,
        counted ? waitingIn(env, dir, who) : undefined,
        host.payments(env),
        who.role == 'owner'
          ? undefined
          : host.supportFor(env, walkTo(space.slug, space.eid), dir),
      ])
    return {
      spaces,
      apps,
      name,
      picture,
      admin: platformAdmin,
      panes,
      ways,
      waiting,
      shops: provider.shops.on(),
      support: !!support,
    }
  }

  // The space the side holds on a page of the person's own: the one `chosen`
  // among those they work in, else the one `/manage` opens, with its apps they
  // may open. None where the person has no space (`opens`).
  let sideIn = async (
    env: E,
    dir: Directory,
    person: string,
    picks: ReturnType<typeof pickable>,
    chosen?: string | null,
  ): Promise<SideHeld | null> => {
    let [seated, read] = await Promise.all([
      picks,
      sideShelf(dir, person, chosen),
    ])
    let found = seated.find((s) => s.slug == chosen)
    let own = found ? undefined : await dir.owned(person)
    let held = found ?? (own ? { ...own, owner: true } : seated[0])
    if (!held) return null
    let { eid, slug, owner } = held
    let [apps, support] = await Promise.all([
      // A space chosen that is not theirs leaves their own to be read.
      found || !chosen
        ? read.filter((app) => app.space == eid)
        : dir.live({ eid }),
      owner ? null : host.supportFor(env, walkTo(slug, eid), dir),
    ])
    let who: Who = { person, role: owner ? 'owner' : 'editor' }
    return {
      eid,
      slug,
      owner,
      support: !!support,
      apps: sideApps(shelf(apps, who).mine),
    }
  }

  return { foresee, beside, sideIn }
}
