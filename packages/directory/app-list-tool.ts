import { part, type Progress } from '@yaks/effects/progress'
import type { Comp } from '@yaks/graph'
import type { Plans } from '@yaks/host/payments'
import { mode } from '@yaks/member'
import { an } from '@yaks/member/seats'
import { count } from '@yaks/text/money'
import { size } from '@yaks/fp'
import type { Measure } from '@yaks/cloudflare/app-resources'
import { flag, refuse, text } from '@yaks/tools/arguments'
import { type CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import { type Binding, boundOf } from './app-bindings.ts'
import type { Answer } from '@yaks/platform/app-answer'
import { bindingLines } from '@yaks/store/app-worker-config'
import { billedTo } from '@yaks/billing/billing'
import type { Directory, Listing } from '@yaks/platform/directory-client'
import { daysLeft, goesOn } from '@yaks/store/trash-expiry'
import { mailbox } from './directory.ts'
import type { Seat } from '@yaks/platform/directory-decisions'
import type { Access, App, Role, Space } from '@yaks/platform/directory-types'
import { spaceRestoreHint } from './erase.ts'
import { rate } from '@yaks/selling/fee'
import { appUrl, type Host, spaceHost, subdomainBox } from '@yaks/platform/host'
import { monthOf, requestUnits } from '@yaks/billing/meter'
import { fileAppMatches } from '@yaks/platform/names'
import { perUnit } from '@yaks/text/money'
import { addressOf } from '@yaks/store/query-line'
import { selling } from '@yaks/selling/sell'
import { holding } from '@yaks/billing/space-held'
import {
  aloud,
  peopleOwned,
  shown,
  type Someone,
} from '@yaks/member/space-people'
import {
  billing,
  gauged,
  type Held,
  heldAloud,
  standingOf,
} from '@yaks/billing/standing'
import type { Reach } from '@yaks/platform/tool-reach'
import { sampleProgress } from '@yaks/visits/visits'

/** What a host lends the listing of a caller's spaces. */
export type Listings = {
  /** the caller's standing in the space `slug` names, out of the `seats`
   * already read where it is there, refused where they have none */
  seats: (
    slug: string,
    seats: Seat[],
  ) => Promise<(Pick<Seat, 'space' | 'role'> & { administrative?: true })[]>
  /** the space a call naming only an app means, among those `holding` it */
  holding: (app: string, holding: Space[]) => Promise<Space>
  /** the refusal of an app the space does not have */
  missing: (space: Space, slug: string, apps: App[]) => Promise<CallError>
  /** how many breaks each app of a space has open, by the app's eid */
  broken: (space: Space, role: Role) => Promise<Map<string, number>>
  /** which agents are on an app, as lines and as data */
  working?: (
    space: Space,
    app: App,
    role: Role,
    administrative: boolean,
  ) => Promise<{ lines: string[]; rows: object[] }>
  /** what answers {@link broken}, none on a host that keeps no errors */
  tracker?: object
  /** count what one of an app's own resources holds, none on a host with no
   * account to ask */
  measured?: (binding: Binding) => Promise<Measure>
  plans: () => Promise<Plans>
  /** what the platform keeps of a sale, in basis points */
  fee: () => Promise<number>
}

/** What a binding's resource holds, as a person reads it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { measuredAloud } from './app-list-tool.ts'
 * assertEquals(measuredAloud({ objects: 0, bytes: 0 }), '0 objects, 0 B')
 * assertEquals(measuredAloud({ objects: 1, bytes: 1536 }), '1 object, 1.5 KB')
 * assertEquals(
 *   measuredAloud({ objects: 10_000, bytes: 1024, more: true }),
 *   'more than 10,000 objects, more than 1 KB',
 * )
 * assertEquals(measuredAloud({ vectors: 3 }), '3 vectors')
 * assertEquals(measuredAloud(null), 'we couldn’t count what it holds just now')
 * ```
 */
export let measuredAloud = (m: Measure | null): string =>
  m
    ? (['objects', 'tables', 'vectors'] as const).flatMap((what) =>
      m[what] == null ? [] : [
        `${m.more ? 'more than ' : ''}${count(m[what])} ${
          m[what] == 1 ? what.slice(0, -1) : what
        }`,
      ]
    ).concat(
      m.bytes == null ? [] : `${m.more ? 'more than ' : ''}${size(m.bytes)}`,
    ).join(', ')
    : 'we couldn’t count what it holds just now'

type ListWork = {
  person: string
  site: Host
  directory: Pick<Directory, 'listing' | 'listingIn' | 'own' | 'sampleRuns'>
  listings: Listings
}

// The caller's spaces holding a live app at `app`, out of their listing.
let holdingIn = (listing: Listing, app: string) =>
  listing.seats.map((s) => s.space).filter((space) =>
    !space.trashed &&
    listing.apps.some((a) =>
      a.space == space.eid && a.slug == app && !a.trashed
    )
  )

// The spaces a person's last listing read the trackers of, with the living
// apps it listed in each, kept by this isolate beside the tracker that
// answered. A tracker is asked by the space's eid, which only the directory's
// answer tells, so the next listing asks these again beside its directory
// read (`trackAhead`), and each space it still lists is answered from that
// reading (hops.ts `recall`). One it no longer lists, or no longer seats the
// person in, is read and never said.
type Tracked = { space: Space; role: Role; apps: string[] }
let trackers = new WeakMap<object, Map<string, Tracked[]>>()

let tracking = (work: ListWork, listing: Listing) => {
  let tracker = work.listings.tracker
  if (!tracker) return
  let by = trackers.get(tracker) ?? new Map<string, Tracked[]>()
  trackers.set(tracker, by)
  if (by.size > 1000) by.clear()
  by.set(
    work.person,
    listing.seats.flatMap(({ space, role }) => {
      let apps = listing.apps.filter((a) => a.space == space.eid && !a.trashed)
      return apps.length && !space.trashed
        ? [{ space, role, apps: apps.map((a) => a.slug) }]
        : []
    }),
  )
}

// Begin the tracker reads this listing is likely to make: of the space named,
// of the spaces holding the app named, or of every space last listed.
let trackAhead = (work: ListWork, space: string | null, app: string | null) => {
  let last = work.listings.tracker &&
    trackers.get(work.listings.tracker)?.get(work.person)
  for (let at of last ?? []) {
    let likely = space != null
      ? at.space.slug == space
      : app == null || at.apps.includes(app)
    if (!likely) continue
    void work.listings.broken(at.space, at.role)
      .catch(() => {})
  }
}

/** Whether a space takes payments, as its Selling page says (sell.ts), and
 * what yaks.app keeps of a sale (`cut`). */
let sells = (space: Space, cut: string) => {
  let state = selling(space)
  let kept = space.seller?.house
    ? 'on yaks.app’s own account, with no fee'
    : `yaks.app keeps ${perUnit(cut, 'sale')}`
  return state == 'ready'
    ? `It takes payments, ${kept}.`
    : state == 'setup'
    ? `Selling waits on an owner completing setup at Stripe (space_sell gives the link again); then ${kept}.`
    : `It takes no payments yet (space_sell sets that up on the Plus plan; ${kept}).`
}

/** An app's place among published apps: what it offers others, or what it
 * was installed from. */
let sharing = (app: App) =>
  app.published
    ? `published as ${app.published.name} (version ${app.published.version})`
    : app.installed
    ? `installed from a published app at its version ${app.installed.version}${
      app.installed.sandboxed ? ', walled off' : ''
    }`
    : ''

/** One space as app_list answers it as data, `value.spaces`: everything the
 * listing knows, where its words say only what a person needs. `members`,
 * `invited`, `guests` are there only in a space the caller owns. */
export type Listed = {
  // What a client names the space by to the space's Operator store.
  eid: string
  slug: string
  title: string
  url: string
  role: Role
  /** days until it is erased, null where it is kept */
  trashed: { days: number | null } | null
  apps: {
    slug: string
    title: string
    url: string
    mailbox: string
    version: number
    access: Access
    chat?: App['chat']
    errors: number
    sample?: Progress
    home: boolean
    first?: string[]
    drafts?: string[]
    // The agents at work on it, where it is the app asked about.
    working?: object[]
    usage: { requests: number; bytes: number } | null
    // Its share of what the space holds against `standing.limits.bytes` and
    // `.files`: its data and its photos and files (space-held.ts).
    held: Held
    // Its own buckets, databases and indexes, which `held` leaves out. Each
    // says what it holds where it is the app asked about, null where that
    // couldn't be read.
    bindings: {
      name: string
      type: string
      resource: string
      pending: boolean
      holds?: Measure | null
    }[]
    guests?: Someone[]
    invited?: Someone[]
  }[]
  trash: {
    eid: string
    slug: string
    title: string
    /** days until it is erased, null where it is kept */
    days: number | null
    /** the date it is erased, null where it is kept */
    goes: string | null
    held: Held
    drafts?: string[]
  }[]
  members?: Someone[]
  invited?: Someone[]
  standing: ReturnType<typeof standingOf>
  // The caller's own machine answers their Operator turns here: the space's
  // tunnel reaches it and they are the admin who owns it
  // (@yaks/operator/operator-machine `machineFor`), so a client can offer the
  // agent standing there.
  machine?: true
}

/** List the caller's spaces and apps, or one of them in full. */
// A tunnel an owner holds, so their machine may answer the space's apps.
let tunneled = (s: Pick<Seat, 'space' | 'role'>) =>
  s.role == 'owner' && !!s.space.tunnel && !s.space.tunnelTrashed

/** Whether a listing says the person's own machine answers this space: only
 * to the platform admin, about a space they hold a seat in. */
export let machine = (
  seat: Pick<Seat, 'space' | 'role'> & { administrative?: true },
  admin: boolean,
): boolean => admin && !('administrative' in seat) && tunneled(seat)

export let list = async (
  reach: Pick<Reach, 'admin'>,
  work: ListWork,
  args: Comp,
): Promise<Answer> => {
  // One app asked about is listed alone, in full and with its people
  // named; naming the app names its space, as every other tool reads it.
  let at = addressOf(args.space, args.app)
  if (at) Object.assign(args, at)
  let named = args.app == null ? null : text(args.app, 'app')
  let namedSpace = args.space == null ? null : text(args.space, 'space')
  let reading = work.directory.listing(work.person)
  trackAhead(work, namedSpace, named)
  let listing = await reading
  // An account with no space gains its own. A narrowed credential's
  // `own` names its scope instead, so standing still comes from a seat.
  // Naming an app finds its space as every tool does (tool.ts
  // `ownSpace`), which gains it the same way.
  if (!listing.seats.length && namedSpace == null && named == null) {
    await work.directory.own(work.person)
    listing = await work.directory.listing(work.person)
  }
  tracking(work, listing)
  // A space's slug given as the app, where no app of theirs answers to
  // it, is the space they meant: listing it is what they asked for.
  if (
    named != null && namedSpace == null &&
    listing.seats.some((s) => s.space.slug == named) &&
    !listing.apps.some((a) => a.slug == named) &&
    !fileAppMatches(listing.apps, named).length
  ) [namedSpace, named] = [named, null]
  let seats = namedSpace != null
    ? await work.listings.seats(namedSpace, listing.seats)
    : named != null
    ? await work.listings.seats(
      (await work.listings.holding(named, holdingIn(listing, named))).slug,
      listing.seats,
    )
    : listing.seats
  // A space named without a seat in the listing (the admin's standing)
  // has its apps and people read for it.
  let seated = new Set(listing.seats.map((s) => s.space.eid))
  if (seats.some((s) => !seated.has(s.space.eid))) {
    listing = await work.directory.listingIn(
      seats.map((s) => ({ seat: '', own: false, ...s })),
      work.person,
    )
  }
  let held = new Set(seats.map((s) => s.space.eid))
  let whole = listing.apps.filter((a) => held.has(a.space))
  let exact = named == null ? whole : whole.filter((a) => a.slug == named)
  let every = exact.length || named == null
    ? exact
    : fileAppMatches(whole, named)
  if (!exact.length && every.length > 1) {
    throw refuse(
      'arguments',
      refusalWords(
        'Several apps match. Retry ',
        commandRef('app_list'),
        ' with one of these app slugs: ',
        every.map((a) => a.slug).sort().join(', '),
      ),
    )
  }
  if (named != null && !every.length) {
    throw await work.listings.missing(seats[0]!.space, named, listing.apps)
  }
  let naming = named != null ||
    (args.people != null && flag(args.people, 'people'))
  // Two lists, because they are two different things to say: what the
  // person has, and what they threw away and can still have back
  // (erase.ts, T-34430).
  let living = every.filter((a) => !a.trashed)
  let alive = new Set(living.map((a) => a.eid))
  let preparing = living.filter((a) => a.preparingSample).map((a) => a.eid)
  let samples = preparing.length
    ? await part(
      () => work.directory.sampleRuns(preparing),
      (e) => caught(e, { tool: 'app_list', request: 'samples' }),
    )
    : null
  // Who is in each space the caller owns and in each of its apps, and who
  // has yet to accept (space-people.ts): the owner's to read, as on their
  // dashboard's People page.
  let gathered = peopleOwned(listing, seats, living)
  let bound = boundOf(listing.bound).filter((b) => alive.has(b.app))
  // What the app asked about keeps in resources of its own, counted now.
  let measures = new Map<string, Measure | null>()
  let { measured } = work.listings
  let measuring = named != null && measured
    ? Promise.all(
      bound.filter((b) => b.id).map(async (b) => {
        let read = await part(
          () => measured(b),
          (e) =>
            caught(e, { tool: 'app_list', request: 'measure', app: named }),
        )
        measures.set(b.eid, read.ok ? read.value : null)
      }),
    )
    : null
  // What is broken in each app, as each space's tracker holds it: one read
  // a space, all at once, and no app's store woken to list it (T-123502),
  // each begun already where the last listing tracked it (`trackAhead`).
  // A space with no app to list has nothing broken to say.
  let tracked = seats.filter(({ space }) =>
    living.some((a) => a.space == space.eid)
  )
  let broken = new Map(
    (await Promise.all(tracked.map(async ({ space, role }) => [
      ...await work.listings.broken(space, role),
    ]))).flat(),
  )
  await measuring
  let now = new Date()
  // What the Billing and Selling pages show beside the month: whom the
  // provider bills, asked only of the one space its owner names, as the
  // Billing page asks it; and the platform's cut of a sale.
  let [payer, cut] = work.site.commerceRestricted
    ? [null, 0] as const
    : await Promise.all([
      namedSpace != null && seats.length == 1 &&
        seats[0]!.role == 'owner' && seats[0]!.space.plan?.customer
        ? work.listings.plans().then((lent) => billedTo(lent, seats[0]!.space))
          .catch((e) => {
            caught(e, { request: 'app_list payer', space: namedSpace })
            return null
          })
        : null,
      seats.some((s) => s.role == 'owner')
        ? listing.fee ?? work.listings.fee()
        : 0,
    ])
  let draftList = (app: App) => {
    let ids = listing.drafts.get(app.eid)
    return ids?.length ? { drafts: ids } : {}
  }
  // Two readers, two forms (M-37853), and each carries every fact: Claude
  // on the web documents the words as what its model reads, Claude Code
  // hands its model the value in their place, and ChatGPT both (sources
  // on T-123946). The words are what an assistant passes on to a person
  // as they are: a space's month in a line, an app a line, and what
  // somebody has to act on besides; the app asked about in full.
  let lines: string[] = []
  let spaces: Listed[] = []
  let chief = seats.some(tunneled) && await reach.admin()
  for (let { space, role, ...seat } of seats) {
    // The admin reading a space they hold no seat in (tool.ts `seatIn`).
    let borrowed = 'administrative' in seat
    let mine = every.filter((a) => a.space == space.eid)
    let them = gathered.get(space.eid)
    let apps = mine.filter((a) => !a.trashed)
    // Everything in the space counts against it, whichever app was asked
    // about: every app it has against the app ceiling, and what they all
    // hold, those in the trash too, against the stored ones (space-held.ts).
    let theirs = whole.filter((a) => a.space == space.eid)
    let alive = theirs.filter((a) => !a.trashed).length
    let hold = holding(space, theirs)
    let at = `https://${spaceHost(work.site, space.slug)}/`
    // Which agents are on the app asked about.
    let working = named != null && apps.length == 1
      ? await work.listings.working?.(space, apps[0], role, borrowed)
      : undefined
    let listed = apps.map((app) => {
      let here = them?.apps.find((a) => a.app.eid == app.eid)
      // What this app spent this month, as the hourly sweep last read it
      // (usage.ts); null before its first reading.
      let its = app.meter?.month == monthOf(now) ? app.meter : null
      return {
        slug: app.slug,
        title: app.title,
        url: appUrl(space, app, work.site),
        // Where its letters leave from and where a reader writes back
        // (directory.ts `mailbox`).
        mailbox: [
          mailbox(space, app, work.site),
          subdomainBox(work.site, space, app),
        ]
          .filter(Boolean).join(', '),
        version: app.version ?? 0,
        ...draftList(app),
        ...working?.rows.length ? { working: working.rows } : {},
        access: mode(app.access),
        chat: app.chat ?? 'off',
        errors: broken.get(app.eid) ?? 0,
        ...app.preparingSample && samples
          ? {
            sample: samples.ok
              ? sampleProgress(samples.value.get(app.eid) ?? {})
              : {
                state: 'waiting' as const,
                message: 'We couldn’t check the sample. Check app_list again.',
              },
          }
          : {},
        // The one the space's bare address opens (T-32947).
        home: app.home,
        // The front page's `first` globs, so an owner adding a route
        // reads what app_set(first) would replace.
        ...app.home ? { first: app.first } : {},
        usage: its ? { requests: requestUnits(its), bytes: its.bytes } : null,
        held: hold.apps.get(app.eid)!,
        bindings: bound.filter((b) => b.app == app.eid).map((b) => ({
          name: b.name,
          type: b.type,
          resource: b.resource,
          pending: !b.id,
          ...measures.has(b.eid) ? { holds: measures.get(b.eid)! } : {},
        })),
        ...here
          ? {
            guests: here.guests.map((p) => shown(p, work.site)),
            invited: here.invited.map((p) => shown(p, work.site)),
          }
          : {},
      }
    })
    // What was thrown away and can still be had back (erase.ts, T-34430).
    let trash = mine.filter((a) => a.trashed).map((a) => ({
      eid: a.eid,
      slug: a.slug,
      title: a.title,
      days: daysLeft(a.trashed),
      goes: goesOn(a.trashed),
      held: hold.apps.get(a.eid)!,
      ...draftList(a),
    }))
    spaces.push({
      eid: space.eid,
      slug: space.slug,
      title: space.title,
      url: at,
      // What the caller is here — the directory's `member` row, which this
      // listing already read to answer at all. A client that asked an
      // app's `/who` for it instead would wake a Durable Object per space
      // to learn what this one answer already knows (T-35384).
      role,
      // The space itself may be in the trash (erase.ts, T-34431), and then
      // nothing under it answers, however true the rest still is.
      trashed: space.trashed ? { days: daysLeft(space.trashed) } : null,
      apps: listed,
      trash,
      ...them
        ? {
          members: them.members.map((p) => shown(p, work.site)),
          invited: them.invited.map((p) => shown(p, work.site)),
        }
        : {},
      standing: standingOf(
        space,
        alive,
        now,
        work.site,
        hold,
        listing.unsure.get(space.eid),
      ),
      ...machine({ space, role, ...seat }, chief) ? { machine: true } : {},
    })
    let home = apps.find((a) => a.home)
    lines.push(
      `${space.slug} — ${at}${home ? ` opens ${home.title}` : ''} — you ` +
        `${
          borrowed
            ? 'are the platform admin, with no seat in it'
            : `are ${an(role)} ${role}`
        }${
          space.trashed
            ? ` — in the trash: ${
              goesOn(space.trashed)
                ? `erased for good on ${goesOn(space.trashed)}, and until then `
                : ''
            }${spaceRestoreHint(space.slug, role == 'owner')}`
            : ''
        }`,
      // Its plan and whom it bills, and whether it takes payments, as
      // its Billing and Selling pages say them.
      ...work.site.commerceRestricted ? [] : [
        billing(space, now, payer) +
        (role == 'owner' ? ` ${sells(space, rate(space.fee ?? cut))}` : ''),
      ],
      // Where the space stands this month (T-32758), so the agent knows
      // before it makes the sixth app, not when the door says no.
      ...alive
        ? [
          gauged(
            { ...space, freeMonthly: listing.freeMonthly },
            alive,
            now,
            work.site,
            hold,
            listing.unsure.get(space.eid),
          ),
        ]
        : [],
      ...listed.flatMap((a, i) => [
        `- ${a.title}: ${a.url} — ${
          [
            a.access,
            a.first?.length
              ? `answers ${a.first.join(', ')} first (app_set first ` +
                'replaces this whole list)'
              : '',
            a.chat != 'off' || named != null ? `Operator chat: ${a.chat}` : '',
            // Its address serves nothing yet (T-135905).
            a.version ? '' : 'not deployed: no link to give yet',
            a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
            a.errors
              ? `${a.errors} open ${a.errors == 1 ? 'error' : 'errors'}`
              : '',
            heldAloud(a.held),
            sharing(apps[i]!),
            a.sample?.message,
          ].filter(Boolean).join(', ')
        }`,
        ...named == null ? [] : [
          `  email ${a.mailbox} · version ${a.version} · this month ${
            a.usage
              ? `${count(a.usage.requests)} request units`
              : 'not read yet'
          }`,
          ...bound.filter((b) => b.app == apps[i]!.eid).flatMap((b) =>
            bindingLines([b]).map((line) =>
              `  ${line}${
                measures.has(b.eid)
                  ? `; ${measuredAloud(measures.get(b.eid)!)}`
                  : ''
              }`
            )
          ),
          ...a.bindings.length
            ? [
              '  Its photos and files are its pages, uploads and kept ' +
              'versions; what its bindings hold is not in that figure',
            ]
            : [],
          ...(working?.lines ?? []).map((line) => `  ${line}`),
        ],
      ]),
      ...listed.length ? [] : ['- no apps yet'],
      ...trash.length
        ? [
          `In the trash: ${
            trash.map((a) =>
              [
                `${a.title} (${a.slug})`,
                a.goes
                  ? `erased for good on ${a.goes}`
                  : 'kept until restored or erased',
                a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
                heldAloud(a.held),
              ].filter(Boolean).join(', ')
            ).join('; ')
          } — app_restore brings one back`,
        ]
        : [],
      // Who else is here (space-people.ts): an invitation somebody may be
      // waiting on, and everyone else as a count and where to see them,
      // or by name when asked.
      ...them ? aloud(them, work.person, work.site, naming) : [],
    )
  }
  return {
    text: lines.join('\n'),
    value: { spaces },
    // Only one space in hand has an unseen channel to append to, and only
    // a member's: the admin reading it takes none of its news.
    space: seats.length == 1 && !('administrative' in seats[0]!)
      ? seats[0]!.space
      : undefined,
  }
}
