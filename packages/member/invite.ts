// An invitation (T-37880): a seat in a space, or a grant on one app, offered
// by letter and taken with one click. Until it is taken it is an `invite` row
// and nothing else (vocab.ts), so the space is not in the invited person's
// reach: no listing, no bare app slug, no instructions carry a word of it. An
// invitation used to be the seat itself, which let anybody put their space
// into a stranger's agent by naming the stranger's address.
//
// The letter carries a link sealed under the session secret (@yaks/platform/seal)
// naming the invitation. The seal keeps the link out of the inviter's hands,
// since only the letter ever holds it, so a page of theirs cannot accept on
// the invitee's behalf. And only the invited address receives the letter, so
// following its link proves that address the way a sign-in letter's link does
// (link.ts, T-162634): while the invitation stands, the link signs its holder
// in as the person it names, creating their account if they are new, and
// accepts. A browser already signed in as them accepts on opening it; anybody
// else is shown one button, and the press does both (workers/yak identity.ts `POST
// /invite`), so a mail scanner fetching every link accepts nothing. A browser
// signed in as somebody else is asked which account, never switched on
// opening. Accepting takes the invitation away, so the link signs in once;
// after that it sends whoever holds the seat there, and asks anyone signed
// out to sign in first. Neither the invitation nor its link expires.
//
// Accepting credits whoever sent it with the person (referral.ts `credit`),
// however they signed up, so their first app gives the inviter the month
// (referral-reward.ts).
//
// Owner, 2026-09-22: "oh yes, one-click to accept invite is good".
// Owner, 2026-12-04, on the link that signed in for seven days: "uh... why
// would any link expire?"
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { builtIn, mode, reaches, reads } from './mod.ts'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { Stale } from '@yaks/graph/errors'
import { type AppGrant, roleGrants } from './app-roles.ts'
import { opened, seal } from '@yaks/platform/seal'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import {
  appUrl,
  type Host,
  spaceHost,
  url as hostUrl,
} from '@yaks/platform/host'
import { invitation } from '@yaks/mail/letters'
import { INVITE } from '@yaks/platform/names'
import { sentence } from '@yaks/dashboard/page-parts'
import * as news from '@yaks/mail/owner-news'
import { remembered } from './referral-link.ts'
import { credit, joinLink, mintJoin, numberOf } from './referral.ts'
import { cookieValue } from '@yaks/platform/cookie'
import { suppliedName } from './person-naming.ts'
import type { Happened } from '@yaks/platform/directory-types'
import type { InviteLink } from '@yaks/platform/directory-types'

type Held = { eid: string; role: Role }
type Invitation = {
  eid: string
  role: string
  to: string
  person: string
  by: string | null
}
type Mutation = { entities: Bundle[] }

/** Directory reads and writes used by invitations. */
export type Directory =
  & Omit<
    Parameters<typeof credit>[0],
    'at' | 'appAt' | 'invitation' | 'inviteLink' | 'stamp'
  >
  & {
    at: (eid: string) => Promise<Space | null>
    appAt: (eid: string) => Promise<{ space: Space; app: App } | null>
    apps: (space: Space) => Promise<App[]>
    inviting: (
      person: string,
    ) => Promise<{ hour?: string | null; sent?: number | null } | null>
    invitation: (eid: string) => Promise<Invitation | null>
    inviteLink: (
      by: { eid: string } | { code: string },
    ) => Promise<InviteLink | null>
    appInvites: (
      to: string,
      person: string,
    ) => Promise<{ eid: string; role: string }[]>
    appGrants: (app: App, person: string) => Promise<AppGrant[]>
    grant: (app: App, person: string) => Promise<unknown>
    member: (space: Space, person: string) => Promise<Held | null>
    /** who an email address signs in */
    personAt: (email: string) => Promise<string | null>
    /** the email addresses a person took off their account */
    removedAddresses: (person: string) => Promise<string[]>
    emailAt: (person: string) => Promise<string | null>
    phoneAt: (person: string) => Promise<string | null>
    nameAt: (person: string) => Promise<string | null>
    newcomer: (person: string) => Promise<unknown>
    apply: (
      mutation: Mutation,
      headers: Record<string, string>,
    ) => Promise<unknown>
    stamp: (
      mutation: Mutation,
      headers?: Record<string, string>,
    ) => Promise<unknown>
  }

type Offered = {
  email: string
  t: string
  as: string | null
  by: string | null
  see: boolean
  space: { slug: string; title: string }
  app: { eid: string; slug: string; title: string; open: boolean } | null
}
type Join = { title: string; lead: string }
type Joined = Join & {
  as: string | null
  action: string
  headers: Record<string, string>
}
type Tell<E> = (env: E, space: Space, event: Happened) => Promise<void>

/** Delivery and rendering supplied by the host that serves invitations. */
export type Inviting<E extends Host> = {
  secret: (env: E) => string | undefined
  stamp: (env: E, mutation: Mutation) => Promise<unknown>
  owe: (env: E, space: Space, letter: {
    to: string
    person: string
    subject: string
    body: string
    invite: { invite: string; place: string; role: string }
  }) => Promise<unknown>
  hear: (
    env: E,
    people: string[],
    of: (rows: Map<string, news.Row>) => news.News,
    options?: { whom?: string },
  ) => Promise<void>
  reachChanged: (env: E, person: string) => Promise<unknown>
  tell: Tell<E>
  keepName: (env: E, person: string, name: string) => Promise<unknown>
  closed: (env: E) => Response
  lost: (env: E) => Response
  invited: (offer: Offered, env: E) => Response
  joinPage: (join: Joined, env: E) => Response
}

/** Invitations one person may send in an hour. Enough to bring a whole team
 * or a class in at once, few enough that a loop aimed at strangers stops
 * within the hour. It is the only bound: an invitation never spends the
 * space's monthly emails, because the people an app is for are never metered
 * (D-131886, T-131892). */
export let CAP: number = 50

/** The subject every invitation goes out under: fixed words, since a subject
 * is what a stranger reads before deciding anything, and a name or a title in
 * it would be the inviter's words in the platform's voice. */
export let SUBJECT: string = 'You have an invitation on yaks.app'

/// hourOf(new Date('2026-09-22T15:04:05Z')) -> '2026-09-22T15'
export let hourOf = (at: Date): string => at.toISOString().slice(0, 13)

/**
 * The inviter's count with this invitation on it, or the refusal at the cap.
 * A new hour starts from nothing.
 */
export let paced = (
  held: { hour?: string | null; sent?: number | null } | null,
  now: Date = new Date(),
): { hour: string; sent: number } => {
  let hour = hourOf(now)
  let sent = held?.hour == hour ? held.sent ?? 0 : 0
  if (sent >= CAP) {
    throw refuse(
      'limit',
      `you have sent ${CAP} invitations this hour, which is the most an ` +
        'hour allows; the next can go out at the top of the hour',
    )
  }
  return { hour, sent: sent + 1 }
}

/**
 * What stops one more invitation going out from this person: their hour. It
 * is read and nothing is written: the answer is the inviter's hour with this
 * invitation counted on it, for the caller to write beside the invitation, so
 * a refused invitation writes and mails nothing at all (T-32963).
 */
export let room = async (dir: Directory, person: string): Promise<Bundle> => ({
  entity: { eid: person },
  inviting: paced(await dir.inviting(person)),
})

/** What the link seals: the invitation, where it is to, and the address its
 * letter went to, which the link proves (`proves`). A letter sealed before
 * T-11736 names no address, and one sealed
 * while links lapsed carries an `exp` too, which nothing reads. */
type Sealed = { invite: string; to: string; email?: string }

/** The letter's one click. `to` rides in the seal beside the invitation, so
 * a second click after accepting still knows where to send them. */
export let acceptLink = async (
  secret: string | undefined,
  sealed: Sealed,
  env: Host,
): Promise<string> => {
  if (!secret) throw new Error('SESSION_SECRET is not set')
  return hostUrl(env, INVITE) + '?t=' +
    encodeURIComponent(await seal('invite', { sealed }, secret))
}

/** What a letter's link says, or null for anything but one sealed under this
 * secret. */
export let unsealed = async (
  t: string,
  secret: string,
): Promise<Sealed | null> => {
  let v = t
    ? await opened<{ sealed?: Partial<Sealed> }>(
      'invite',
      t,
      secret,
    )
    : null
  let s = v?.sealed
  return typeof s?.invite == 'string' && typeof s.to == 'string'
    ? {
      invite: s.invite,
      to: s.to,
      ...typeof s.email == 'string' ? { email: s.email } : {},
    }
    : null
}

/** Whether the letter a link came in still proves its reader is `person`: the
 * address it went to signs them in. One the person has since taken off their
 * account proves nothing, so its link signs nobody in. A link that names no
 * address is good while they have taken none off. */
let proves = async (dir: Directory, person: string, email?: string) =>
  email
    ? await dir.personAt(email) == person
    : !(await dir.removedAddresses(person)).length

/** What an invitation is to: one app of a space, or the space. */
export type Place = { space: Space; app: App | null }

export let placeOf = async (
  dir: Directory,
  to: string,
): Promise<Place | null> => {
  let at = await dir.appAt(to)
  if (at) return at
  let space = await dir.at(to)
  return space ? { space, app: null } : null
}

/** Where accepting lands them: the app, or the space's own address. */
export let linkOf = (place: Place, env: Host): string =>
  place.app
    ? appUrl(place.space, place.app, env)
    : `https://${spaceHost(env, place.space.slug)}/`

/**
 * The seat or grant `person` holds at `role` in `place`, as the bundle that
 * writes it: one already held (taken some other way since) is re-roled rather
 * than doubled. Accepting an invitation writes it, and so does joining an app
 * that lists the person (join.ts).
 */
export let holding = async (
  dir: Directory,
  place: Place,
  person: string,
  role: Role,
): Promise<Bundle> => {
  let held = place.app
    ? (await dir.appGrants(place.app, person)).find((grant) =>
      grant.access == role
    )
    : await dir.member(place.space, person)
  return place.app
    ? held ? { entity: { eid: held.eid }, grant: { access: role } } : {
      entity: { eid: crypto.randomUUID() },
      grant: { app: place.app.eid, person, access: role },
    }
    : held
    ? { entity: { eid: held.eid }, member: { role } }
    : {
      entity: { eid: crypto.randomUUID() },
      member: { space: place.space.eid, person, role },
    }
}

/**
 * Taking it: the invitation goes and the seat or grant it offered is written,
 * in one batch.
 */
export let accept = async (
  dir: Directory,
  invite: { eid: string; person: string; role: string },
  place: Place,
): Promise<void> => {
  let { person, role } = invite
  let app = place.app
  if (app) {
    let [waiting, held] = await Promise.all([
      dir.appInvites(app.eid, person),
      dir.appGrants(app, person),
    ])
    if (!waiting.some((row) => row.eid == invite.eid)) return
    let names = [
      ...new Set([
        ...held.map((g) => g.access),
        ...waiting.map((row) => row.role),
      ]),
    ]
    await dir.apply({
      entities: [
        ...waiting.map((row) => ({ entity: { eid: row.eid }, tombstone: {} })),
        ...roleGrants(app.eid, person, held, names),
      ],
    }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
    return
  }
  if (role != 'owner' && role != 'editor' && role != 'viewer') {
    throw refuse('arguments', 'The invitation has no space role')
  }
  await dir.apply({
    entities: [
      { entity: { eid: invite.eid }, tombstone: {} },
      await holding(dir, place, person, role),
    ],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
}

// The address a signed-in person goes by, to say whom the browser is signed
// in as; nothing for a newcomer, who has none and is nobody else.
let addressOf = async (dir: Directory, person: string) =>
  await dir.emailAt(person) ?? await dir.phoneAt(person)

/** An invite link into `place`: the row to write, whom it is for, and its
 * address. */
export let inviteLinkFor = (
  env: Host,
  o: {
    place: Place
    roles: string[]
    name?: string
    phone?: string
    by: string
  },
): { eid: string; named: string; url: string; write: Bundle } => {
  let name = o.name == null ? null : suppliedName(o.name)
  if (o.name != null && !name) {
    throw refuse('arguments', 'name: what to call them, without an @')
  }
  let phone = o.phone == null ? null : numberOf(o.phone)
  if (o.phone != null && !phone) {
    throw refuse('arguments', 'phone: a number like 269-555-0142')
  }
  let eid = crypto.randomUUID(), code = mintJoin()
  let { space, app } = o.place
  return {
    eid,
    named: name ?? phone!,
    url: joinLink(env, code),
    write: {
      entity: { eid },
      invite_link: {
        code,
        to: app ? app.eid : space.eid,
        roles: o.roles,
        ...name ? { name } : {},
        ...phone ? { phone } : {},
        by: o.by,
      },
    } as Bundle,
  }
}

let titleOf = ({ space, app }: Place) =>
  app ? app.title || app.slug : space.title || space.slug

// Whether `person` already has what the link offers, so opening it spends
// nothing: its maker trying it, or somebody in the space already.
let has = async (
  dir: Directory,
  link: InviteLink,
  { space, app }: Place,
  person: string,
) => {
  let seat = await dir.member(space, person)
  let level = (role: string) =>
    !!seat && builtIn(role) && reaches(seat.role, role)
  if (!app) return link.roles.every(level)
  if (seat?.role == 'owner') return true
  let held = (await dir.appGrants(app, person)).map((g) => g.access)
  return link.roles.every((role) =>
    held.length ? held.includes(role) : level(role)
  )
}

// Taking it: the link marked used and the seat or grants written in one
// batch, only while it is unused and not withdrawn, so two people opening it
// at once cannot both join. False when it was taken or withdrawn first.
let used = async (
  dir: Directory,
  link: InviteLink,
  place: Place,
  person: string,
) => {
  let { space, app } = place
  let waiting = await dir.appInvites(link.to, person)
  let seats: Bundle[]
  if (app) {
    let held = await dir.appGrants(app, person)
    seats = roleGrants(app.eid, person, held, [
      ...new Set([
        ...held.map((g) => g.access),
        ...waiting.map((row) => row.role),
        ...link.roles,
      ]),
    ])
  } else {
    seats = [await holding(dir, { space, app }, person, link.roles[0] as Role)]
  }
  try {
    await dir.stamp({
      entities: [
        {
          entity: { eid: link.eid },
          invite_used: { person, at: new Date().toISOString() },
          $was: {
            tombstone: { '': null },
            invite_link: { code: token(link.code) },
            invite_used: { person: null },
          },
        },
        ...waiting.map((row) => ({ entity: { eid: row.eid }, tombstone: {} })),
        ...seats,
      ],
    }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
    return true
  } catch (e) {
    if (e instanceof Stale) return false
    throw e
  }
}

// Which link's sign-in card this browser was shown, so coming back signed in
// joins without another press. Host-only, so no space's page can set it.
let JOINING = '__Host-yak_join'
let joiningCookie = (code: string, age: number) =>
  `${JOINING}=${code}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Lax`

// The address carries the code, which admits whoever holds it.
let PRIVATE = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
}

type Sending = {
  invite: string
  place: Place
  email: string
  role: string
  /** who is inviting them, by person */
  by: string
  /** what to call them, where the inviter said */
  name?: string
  note?: string
}

/** Invitation operations with host capabilities bound. */
export type Invitations<E extends Host> = {
  allowed: (env: E, dir: Directory, person: string) => Promise<void>
  send: (env: E, dir: Directory, invitation: Sending) => Promise<boolean>
  again: (
    env: E,
    dir: Directory,
    space: Space,
    who: { person: string },
    eid: string,
  ) => Promise<{ say: string; no: boolean } | null>
  door: (
    t: string,
    env: E,
    dir: Directory,
    person: string | null,
    key: string,
    notify?: Tell<E>,
  ) => Promise<Response>
  taken: (
    t: string,
    env: E,
    dir: Directory,
    key: string,
    notify?: Tell<E>,
  ) => Promise<{ person: string; link: string; by: string | null } | null>
  linkMade: (
    env: E,
    invitation: { eid: string; named: string; place: Place; by: string },
  ) => void
  joining: (
    req: Request,
    code: string | undefined,
    env: E,
    dir: Directory,
    person: string | null,
    card: (at: { back: string; join: Join }) => Promise<Response>,
    notify?: Tell<E>,
  ) => Promise<Response>
}

/** Bind mail, news, and page rendering to the host that serves invitations. */
export let invitations = <E extends Host>({
  secret,
  stamp,
  owe,
  hear,
  reachChanged,
  tell,
  keepName,
  closed,
  lost,
  invited,
  joinPage,
}: Inviting<E>): Invitations<E> => {
  /** {@link room}, and the invitation counted on the inviter's hour. */
  let allowed = async (env: E, dir: Directory, person: string) => {
    await stamp(env, { entities: [await room(dir, person)] })
  }

  /**
   * The letter for an invitation standing: the first, or another for somebody
   * who has not accepted yet. The space's Operator writes it (mail-host.ts `owe`),
   * uncounted, under a fixed subject; what the inviter chose (their name, the
   * app's title, their note) is in the body, marked as theirs. A reply from the
   * invited reaches the Operator, which answers them in their own conversation
   * and tells the inviter.
   * It names what it opens with the address it opens at, and who invited them
   * by name, since an address is what a letter is sent to and never what a
   * person is called (T-32654). Once it is written, for the directory's pool to
   * send, it counts on the space's month and stamps the invitation `sent`,
   * which is what its inviter reads back (people.ts), and `by`, which is who
   * its link says invited them (`door`). True when it was written; a failure to
   * write it is reported and answered as false, for the caller to say.
   */
  let send = async (
    env: E,
    dir: Directory,
    o: Sending,
  ): Promise<boolean> => {
    let { space, app } = o.place
    let host = spaceHost(env, space.slug)
    let what = app
      ? `${app.title} (${host}/${app.slug})`
      : `${space.title} (${host})`
    let by = await dir.nameAt(o.by)
    let accept = await acceptLink(secret(env), {
      invite: o.invite,
      to: app ? app.eid : space.eid,
      email: o.email,
    }, env)
    let sent = await owe(env, space, {
      to: o.email,
      person: o.by,
      invite: { invite: o.invite, place: what, role: o.role },
      subject: SUBJECT,
      body: invitation({
        space,
        by,
        name: o.name,
        note: o.note,
        verb: o.role == 'viewer' ? 'see' : 'use',
        what,
        accept,
        email: o.email,
      }),
    }).then(() => true).catch((e) => {
      caught(e, { invite: o.invite, space: space.slug })
      return false
    })
    if (!sent) return false
    // On the invitation still standing: one withdrawn or accepted while its
    // letter went stays gone, rather than coming back as a row that names
    // nobody and nothing (`$was`, @yaks/graph guard.ts).
    await stamp(env, {
      entities: [{
        entity: { eid: o.invite },
        invite: { sent: new Date().toISOString(), by: o.by },
        $was: { invite: { to: token(app ? app.eid : space.eid) } },
      }],
    })
    background(apart(() =>
      hear(env, [o.by], (rows) =>
        news.invited(
          o.invite,
          news.namedOf(rows.get(o.by)!),
          o.email,
          `to ${
            app ? app.title || app.slug : space.title || space.slug
          } by letter`,
        ), { whom: o.email })
    ))
    return true
  }

  // Another letter for an invitation to this space or one of its apps, from the
  // owner pressing the button: nothing when it went, else what to say. An
  // invitation that is gone (accepted or withdrawn since the page was drawn)
  // or is somebody else's space's says so and sends nothing.
  let again = async (
    env: E,
    dir: Directory,
    space: Space,
    who: { person: string },
    eid: string,
  ): Promise<{ say: string; no: boolean } | null> => {
    let invite = await dir.invitation(eid)
    let place = invite && await placeOf(dir, invite.to)
    if (!invite || place?.space.eid != space.eid) {
      return { say: 'That invitation is no longer waiting.', no: true }
    }
    let email = await dir.emailAt(invite.person)
    if (!email) {
      return { say: 'That invitation is no longer waiting.', no: true }
    }
    try {
      await allowed(env, dir, who.person)
    } catch (e) {
      if (e instanceof CallError) return { say: sentence(e.message), no: true }
      throw e
    }
    let sent = await send(env, dir, {
      invite: invite.eid,
      place: place!,
      email,
      role: place!.app
        ? (await dir.appInvites(invite.to, invite.person)).map((row) =>
          row.role
        )
          .join(', ')
        : invite.role,
      by: who.person,
    })
    return sent ? null : {
      say: "The letter couldn't be sent just now. Try again in a minute.",
      no: true,
    }
  }

  // An accepted invitation tells the space who joined and refreshes the
  // joiner's live resource list. Their new access is already in the directory.
  let announce = async (
    env: E,
    dir: Directory,
    invite: { eid: string; person: string; role: string },
    place: Place,
    notify: Tell<E>,
  ) => {
    let { person } = invite
    let { space, app } = place
    // A seat is a deploy from where they stand: every view the space's apps
    // declare just came into their reach (declared.ts, T-33004). A grant is a
    // page they open, not a store their agent lists.
    let resources = async () => {
      if (!app && (await dir.apps(space)).length) {
        await reachChanged(env, person)
      }
    }
    await Promise.all([
      dir.nameAt(person).then((name) =>
        notify(env, space, {
          to: space.eid,
          words: `${name ?? 'Someone'} joined ${
            app ? app.title || app.slug : space.title || space.slug
          }.`,
          about: app?.eid ?? space.eid,
          by: person,
          id: invite.eid,
        })
      ).catch((error) =>
        caught(error, {
          request: 'tell invitation accepted',
          space: space.slug,
        })
      ),
      resources().catch((error) =>
        caught(error, {
          request: 'refresh invitation resources',
          space: space.slug,
        })
      ),
    ])
  }

  // Accepting, and crediting whoever sent it with the person, however they
  // signed up (referral.ts `credit` writes nothing where a referral already
  // brought them in or they built an app before). A failure to credit is
  // reported, and the seat stands.
  let seated = async (
    env: E,
    dir: Directory,
    invite: Parameters<typeof accept>[1] & { by: string | null },
    place: Place,
    notify: Tell<E>,
  ) => {
    await accept(dir, invite, place)
    await welcome(env, dir, invite, place, notify)
  }

  // Whoever sent the invitation credited with the person, and everyone told.
  let welcome = async (
    env: E,
    dir: Directory,
    invite: Parameters<typeof accept>[1] & { by: string | null },
    place: Place,
    notify: Tell<E>,
  ) => {
    if (invite.by) {
      await credit(dir, invite.person, { inviter: invite.by }).catch((e) =>
        caught(e, { request: 'invitation credit', space: place.space.slug })
      )
    }
    background(apart(() => announce(env, dir, invite, place, notify)))
    let by = invite.by
    if (by) {
      let { space, app } = place
      background(
        apart(() =>
          hear(env, [invite.person, by], (rows) =>
            news.accepted(
              invite.eid,
              news.namedOf(rows.get(invite.person)!),
              news.namedOf(rows.get(by)!),
              `to ${app ? app.title || app.slug : space.title || space.slug}`,
            ))
        ),
      )
    }
  }

  /**
   * The click (`GET /invite?t=`), for whoever is signed in on this browser, or
   * nobody. A browser signed in as the invited person accepts and goes there.
   * Anybody else is shown what the letter said and nothing more, since only
   * the letter carries the link and whoever holds it has read the letter, or a
   * forward of it: who invited them, by name, to see or use which app (or
   * space) at which address, and the address it went to. The note stays in the
   * letter, and nothing inside the app or the space (its own icon when it is
   * private, its other apps, who else is in it) reaches anyone before they are
   * in. With it comes the one button that signs in as that address and
   * accepts (`taken`).
   * A mail scanner that fetches every link in a letter has no session, so it
   * is shown that page and accepts nothing.
   */
  let door = async (
    t: string,
    env: E,
    dir: Directory,
    person: string | null,
    key: string,
    notify = tell,
  ): Promise<Response> => {
    let sealed = await unsealed(t, key)
    if (!sealed) return lost(env)
    let [invite, place] = await Promise.all([
      dir.invitation(sealed.invite),
      placeOf(dir, sealed.to),
    ])
    if (!place || (invite && invite.to != sealed.to)) return closed(env)
    let link = linkOf(place, env)
    let there = () => Response.redirect(link, 303)
    let signInFirst = () =>
      Response.redirect(
        `${hostUrl(env, '/login')}?return=${
          encodeURIComponent(
            `${hostUrl(env, INVITE)}?t=${encodeURIComponent(t)}`,
          )
        }`,
        303,
      )
    if (!invite) {
      // Accepted already, or withdrawn. Whoever holds it now is sent there, so
      // the letter's link keeps working after its first click; somebody signed
      // out signs in first and comes back here.
      if (!person) return signInFirst()
      let holds = place.app
        ? await dir.grant(place.app, person)
        : await dir.member(place.space, person)
      return holds ? there() : closed(env)
    }
    if (person == invite.person) {
      await seated(env, dir, invite, place, notify)
      return there()
    }
    if (!await proves(dir, invite.person, sealed.email)) {
      return person ? closed(env) : signInFirst()
    }
    let [email, by, as] = await Promise.all([
      sealed.email ?? dir.emailAt(invite.person),
      invite.by ? dir.nameAt(invite.by) : null,
      person ? addressOf(dir, person) : null,
    ])
    if (!email) return closed(env)
    let { space, app } = place
    // The browser keeps the invitation as the referral link it followed last,
    // so signing up on it later, by any door, credits whoever sent it
    // (referral.ts `credit`).
    let page = invited({
      email,
      t,
      as,
      by,
      see: invite.role == 'viewer',
      space: { slug: space.slug, title: space.title },
      app: app && {
        eid: app.eid,
        slug: app.slug,
        title: app.title,
        // Its own picture only where a visitor may already see it: the page
        // is for somebody not yet in.
        open: reads(mode(app.access), null),
      },
    }, env)
    page.headers.append('set-cookie', remembered({ invitation: invite.eid }))
    return page
  }

  /**
   * The press (`POST /invite`): the invitation accepted for the person it
   * names, who the letter's link proved, and that person and where to land
   * them, for the sign-in door to sign them in and send them there
   * (workers/yak identity.ts). Null for an invitation accepted or withdrawn since, which
   * is what makes it work once.
   */
  let taken = async (
    t: string,
    env: E,
    dir: Directory,
    key: string,
    notify = tell,
  ): Promise<{ person: string; link: string; by: string | null } | null> => {
    let sealed = await unsealed(t, key)
    if (!sealed) return null
    let [invite, place] = await Promise.all([
      dir.invitation(sealed.invite),
      placeOf(dir, sealed.to),
    ])
    if (!invite || !place || invite.to != sealed.to) return null
    if (!await proves(dir, invite.person, sealed.email)) return null
    await seated(env, dir, invite, place, notify)
    return { person: invite.person, link: linkOf(place, env), by: invite.by }
  }

  // An invite link (T-8115): an invitation for somebody known only by a name or
  // a number, handed over by its maker rather than mailed. It names nobody, so
  // whoever opens it and signs in first joins, once, and its maker may withdraw
  // it until then. Opening it joins nobody by itself: a signed-out browser is
  // shown the sign-in card, which says what signing in there joins, and one
  // signed in already is asked with a press, so no page elsewhere can put its
  // space in a visitor's reach by sending them to a link.

  /** yaks.app's owners told of an invite link made, as of a letter sent. */
  let linkMade = (
    env: E,
    o: { eid: string; named: string; place: Place; by: string },
  ) =>
    background(apart(() =>
      hear(env, [o.by], (rows) =>
        news.invited(
          o.eid,
          news.namedOf(rows.get(o.by)!),
          o.named,
          `to ${titleOf(o.place)} by link`,
        ))
    ))

  /** An invite link opened (`GET /invite/<code>`) or its Join pressed (`POST`),
   * by whoever is signed in on this browser. `card` draws the sign-in card. */
  let joining = async (
    req: Request,
    code: string | undefined,
    env: E,
    dir: Directory,
    person: string | null,
    card: (at: {
      back: string
      join: { title: string; lead: string }
    }) => Promise<Response>,
    notify = tell,
  ): Promise<Response> => {
    let link = code ? await dir.inviteLink({ code }) : null
    let place = link && await placeOf(dir, link.to)
    if (!link || !place || place.space.trashed || place.app?.trashed) {
      return closed(env)
    }
    // Someone building without an account yet has no address to be found by.
    let who = person && !await dir.newcomer(person) ? person : null
    let there = () =>
      new Response(null, {
        status: 303,
        headers: {
          ...PRIVATE,
          location: linkOf(place, env),
          'set-cookie': joiningCookie('', 0),
        },
      })
    if (who && await has(dir, link, place, who)) return there()
    if (who && link.used) return closed(env)
    let what = titleOf(place)
    let carded = async (join: { title: string; lead: string }) => {
      let res = await card({ back: joinLink(env, link.code), join })
      for (let [k, v] of Object.entries(PRIVATE)) res.headers.set(k, v)
      return res
    }
    if (link.used) {
      return await carded({
        title: 'This invite link has been used',
        lead: `If you joined with it, sign in to open ${what}.`,
      })
    }
    let by = link.by ? await dir.nameAt(link.by) : null
    let verb = link.roles.every((r) => r == 'viewer') ? 'see' : 'use'
    let title = `${by || 'Someone'} invited you to ${what}`
    if (!who) {
      let res = await carded({
        title,
        lead: `Sign in or sign up to ${verb} ${what}.`,
      })
      res.headers.append('set-cookie', joiningCookie(link.code, 86400))
      // Signing up by it credits its maker (referral.ts `credit`).
      res.headers.append('set-cookie', remembered({ invitation: link.eid }))
      return res
    }
    let agreed = req.method == 'POST' || req.method == 'GET' &&
        cookieValue(req.headers.get('cookie'), JOINING) == link.code
    if (!agreed) {
      return joinPage({
        title,
        lead: `Join to ${verb} ${what}.`,
        as: await addressOf(dir, who),
        action: joinLink(env, link.code),
        headers: PRIVATE,
      }, env)
    }
    if (!await used(dir, link, place, who)) return closed(env)
    // What their inviter calls them, where nobody has said better.
    if (link.name) {
      await keepName(env, who, link.name).catch((e) =>
        caught(e, { request: 'invite link name' })
      )
    }
    await welcome(
      env,
      dir,
      {
        eid: link.eid,
        person: who,
        role: link.roles.join(', '),
        by: link.by,
      },
      place,
      notify,
    )
    return there()
  }

  return { allowed, send, again, door, taken, linkMade, joining }
}
