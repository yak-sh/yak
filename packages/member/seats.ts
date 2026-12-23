// Who a space or an app is for: the connector's member_add and member_remove,
// the space owner's guest list (T-32504). A seat on the space reaches every
// app in it; a grant on one app reaches that app and nothing else (T-37615).
// Anyone not already in is invited, and nothing is theirs until they accept
// (T-37880). Where the seats, grants and invitations are kept, how a letter is
// sent and what an Operator loses with a seat are the host's: it lends a
// `Seating`, so what is here is only the decisions and what they say.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { mint } from '@yaks/graph/mint'
import { refuse, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import { reaches } from './words.ts'

/** The seats a space gives, in the order a person is offered them. */
export let SEATS = ['owner', 'editor', 'viewer'] as const
export type Seat = typeof SEATS[number]

/** A space or an app of it. */
export type Named = { eid: string; slug: string }

/** A standing row: a seat, a grant or an invitation, by its eid. */
export type Row = { eid: string; role: string }

/** A seat as an argument names it, or a refusal naming the three. */
export let seat = (v: unknown): Seat => {
  let s = text(v, 'role')
  if (!(SEATS as readonly string[]).includes(s)) {
    throw refuse('arguments', `role: one of ${SEATS.join(', ')}`)
  }
  return s as Seat
}

/** The longest note an inviter's own words to an invitee may be. */
export let NOTE = 500

/** An inviter's note as it is put in the letter: control characters out,
 * trimmed, and refused past {@link NOTE}. */
export let noteOf = (v: unknown): string => {
  let said = text(v, 'note')
    // deno-lint-ignore no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim()
  if (said.length > NOTE) {
    throw refuse(
      'limit',
      `note: ${said.length} characters, and a note is at most ${NOTE} — ` +
        'a line or two saying what this is, not a newsletter',
    )
  }
  return said
}

/** The article a role takes: an editor, an owner, a viewer. */
export let an = (role: string): string => /^[aeiou]/i.test(role) ? 'an' : 'a'

/** Where an invitation is to: a space, or one app of it. */
export type Place<S extends Named = Named, A extends Named = Named> = {
  space: S
  app: A | null
}

/**
 * What member_add tells the inviter once the invitation stands. Asked again
 * for somebody who never accepted, that is the news when they say they cannot
 * get in, so the answer says so first.
 */
export let invitedWords = (o: {
  email: string
  role: string
  place: Place
  /** the invitation was already there, and another letter goes */
  standing: boolean
  note?: string
}): string => {
  let { space, app } = o.place
  return `${o.email} ${
    o.standing ? 'had not accepted yet, and stays' : 'is'
  } invited as ${an(o.role)} ${o.role} of ` +
    (app
      ? `${space.slug}/${app.slug} and nothing else in ${space.slug}`
      : space.slug) +
    ` — ${o.standing ? 'another letter' : 'the invitation'}${
      o.note ? ' and your note are' : ' is'
    } on its way to them. It is theirs once they accept it from ` +
    `the letter, whose link also signs them in; until then nothing ` +
    `of ${space.slug} is in their reach, and member_remove withdraws it`
}

/** What member_add tells the inviter about an invite link it made. */
export let linkWords = (o: {
  named: string
  roles: string
  place: Place
  url: string
}): string => {
  let { space, app } = o.place
  return `invite link for ${o.named} as ${an(o.roles)} ${o.roles} of ` +
    `${app ? `${space.slug}/${app.slug}` : space.slug}: ${o.url} — nothing ` +
    'was sent, so give them this link. The first person to open it and sign ' +
    'in joins, and it works once; member_remove(invite) withdraws it'
}

// What a member tool adds about the Operators a seat's change took out of
// the space.
let operatorsOut = (spaces: Named[]) =>
  spaces.length
    ? `; ${spaces.map((s) => `${s.slug}'s Operator`).join(' and ')} no longer ${
      spaces.length > 1 ? 'work' : 'works'
    } there`
    : ''

/** The person an address names: the platform's row for it (`eid`), whether
 * it was just made (`fresh`), and what writing it takes (`write`). */
export type Addressee = { eid: string; fresh?: boolean; write: Bundle[] }

/** What one call reaches in the space the caller owns. */
export type Seats<
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
> = {
  space: S
  /** the app the space holds by this slug, or a refusal saying so */
  app: (slug: string) => Promise<A>
  personAt: (email: string) => Promise<string | null>
  member: (person: string) => Promise<M | null>
  grants: (app: A, person: string) => Promise<G[]>
  invites: (to: string, person: string) => Promise<Row[]>
  /** the app's roles by these names, or a refusal naming the unknown */
  roles: (app: A, names: unknown) => Promise<string[]>
  /** the grants that make `person` hold exactly `names` on `app` */
  granting: (
    app: A,
    person: string,
    held: G[],
    names: string[],
  ) => Bundle[]
  /** write as the caller, each the way its store takes it */
  stamp: (bundles: Bundle[]) => Promise<void>
  apply: (bundles: Bundle[]) => Promise<void>
  /** write the platform's own rows (a person an invitation makes) */
  platform: (bundles: Bundle[]) => Promise<void>
  /** change or (null) end a seat */
  change: (had: M, role: Seat | null) => Promise<void>
  /** the spaces whose Operator no longer works here with the seat at `now` */
  leftWith: (person: string, now: Seat | null) => Promise<S[]>
  /** `person` reaches less of the space than before */
  left: (person: string) => Promise<void>
  /** the inviter's letter counted on their hour, or a refusal past it */
  room: () => Promise<Bundle>
  /** a link that lets whoever opens it first join `place` with `roles`: the
   * row to write, and its address */
  link: (o: {
    place: Place<S, A>
    roles: string[]
    name?: string
    phone?: string
  }) => { eid: string; named: string; url: string; write: Bundle }
  /** once that link is written */
  linked: (link: { eid: string; named: string; place: Place<S, A> }) => void
  /** the unused invite link by this id in this space, and whom it is for */
  linkAt: (eid: string) => Promise<{ eid: string; named: string } | null>
  /** send the invitation's letter after the answer */
  send: (letter: {
    invite: string
    place: Place<S, A>
    email: string
    role: string
    name?: string
    note: string
  }) => void
}

/** What a host lends the member tools for one call. */
export type Seating<
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
> = {
  /** the space the caller owns, as `args` names it */
  open: (args: Comp) => Promise<Seats<S, A, M, G>>
  /** an address in the one spelling the platform stores, or a refusal */
  address: (v: unknown) => string
  /** who member_add names: a friend or an address, and what to call them */
  addressee: (
    args: Comp,
  ) => Promise<{ email: string; name?: string; them: Addressee }>
  /** a named stage of the call's wait */
  time: <T>(stage: string, run: () => Promise<T>) => Promise<T>
}

// An invitation for someone with no address: a link its maker hands over. It
// is counted on the inviter's hour as a letter is.
let linking = async <
  S extends Named,
  A extends Named,
  M extends Row,
  G extends { eid: string },
>(host: Seating<S, A, M, G>, args: Comp) => {
  let p = await host.time('owns', () => host.open(args))
  let { space } = p
  let want = args.role == null ? 'editor' : seat(args.role)
  let app = args.app == null ? null : await p.app(text(args.app, 'app'))
  if (!app && args.roles != null) {
    throw refuse('arguments', 'Name an app to assign app roles')
  }
  let roles = app ? await p.roles(app, args.roles ?? [want]) : [want]
  if (!roles.length) throw refuse('arguments', 'Choose at least one role')
  let place = { space, app }
  let { eid, named, url, write } = p.link({
    place,
    roles,
    ...args.name == null ? {} : { name: text(args.name, 'name') },
    ...args.phone == null ? {} : { phone: text(args.phone, 'phone') },
  })
  let counted = await p.room()
  await host.time('invite', () => p.stamp([write, counted]))
  p.linked({ eid, named, place })
  return saying(linkWords({ named, roles: roles.join(', '), place, url }), {
    invited: true,
    link: url,
    invite: eid,
  })
}

/** member_add and member_remove, declared in ./space.vocab.json. */
export let seatRuns = <
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
>(host: Seating<S, A, M, G>): Runs => ({
  member_add: async (call) => {
    let args = argsOf(call)
    if (
      args.friend == null && args.email == null &&
      (args.name != null || args.phone != null)
    ) return await linking(host, args)
    // Who the address names is read beside the owner check, since neither
    // waits on the other (T-124082); a refusal of the caller still comes
    // first. The invitation is what makes a person the platform has never
    // seen, and their sign-in later finds the same row by the same address.
    let [owned, named] = await host.time('owns', () =>
      Promise.allSettled([
        host.open(args),
        host.addressee(args),
      ]))
    if (owned.status == 'rejected') throw owned.reason
    let p = owned.value
    let { space } = p
    if (named.status == 'rejected') throw named.reason
    let { email, name, them } = named.value
    let person = them.eid
    let want = args.role == null ? 'editor' : seat(args.role)
    // Read before anything is written: a note too long is a refusal, and a
    // refused invitation mails nothing at all (T-32963).
    let note = args.note == null ? '' : noteOf(args.note)
    // What they were invited to: the app, if one was named, else the
    // space. Accepting lands them on it.
    let app = args.app == null ? null : await p.app(text(args.app, 'app'))
    if (!app && args.roles != null) {
      throw refuse('arguments', 'Name an app to assign app roles')
    }
    let names = app ? await p.roles(app, args.roles ?? [want]) : [want]
    if (!names.length) throw refuse('arguments', 'Choose at least one role')
    let to = app ? app.eid : space.eid
    // Where they stand here, and whether one more letter may go, asked
    // together. Somebody the platform has never seen stands nowhere. The
    // letter's count is only read here and written below with the
    // invitation, so a refusal still writes and mails nothing.
    let [here, counting] = await host.time('read', () =>
      Promise.allSettled([
        them.fresh ? [] : Promise.all([
          p.member(person),
          app ? p.grants(app, person) : [],
          p.invites(to, person),
        ]),
        p.room(),
      ]))
    if (here.status == 'rejected') throw here.reason
    let [had, held = [], pending = []] = here.value
    let standing = pending[0]
    if (app && (held.length || had)) {
      let entities = [
        ...p.granting(app, person, held, names),
        ...pending.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
      ]
      await Promise.all([
        entities.length && p.stamp(entities),
        them.write.length && p.platform(them.write),
      ])
      return saying(
        `${email} holds ${names.join(', ')} on ${space.slug}/${app.slug}`,
        { invited: false },
      )
    }
    if (!app && had) {
      let role = want as Seat
      await Promise.all([
        p.change(had, role),
        them.write.length && p.platform(them.write),
      ])
      let unreached = !reaches(role, had.role as Seat)
        ? await p.leftWith(person, role)
        : []
      return saying(
        `${email} is now ${
          an(role)
        } ${role} of ${space.slug} (was ${had.role})` +
          operatorsOut(unreached),
        { invited: false, unreached: unreached.map((s) => s.slug) },
      )
    }
    // Somebody known by a number alone gets no letter: a link to text them.
    if (!email.includes('@')) {
      return await linking(host, { ...args, phone: email })
    }
    // Anyone else is invited. The letter is counted on the inviter's hour,
    // written in the one batch with the invitation and the person it names,
    // and never on the space's monthly emails (T-131892).
    if (counting.status == 'rejected') throw counting.reason
    let matched = new Map(pending.map((row) => [row.role, row]))
    let spare = pending.filter((row) => !names.includes(row.role))
    let rows = names.map((role) => ({
      entity: {
        eid: matched.get(role)?.eid ?? spare.shift()?.eid ?? mint(),
      },
      invite: { to, person, role },
    }))
    let eid = rows[0].entity.eid
    await host.time('invite', () =>
      p.stamp([
        ...them.write,
        ...rows,
        ...spare.map((row) => ({ entity: { eid: row.eid }, tombstone: {} })),
        counting.value,
      ]))
    // The letter goes after the answer (T-124082): posting it was a second
    // of the call, and the answer says nothing that depends on it.
    p.send({
      invite: eid,
      place: { space, app },
      email,
      role: names.join(', '),
      name,
      note,
    })
    return saying(
      invitedWords({
        email,
        role: names.join(', '),
        place: { space, app },
        standing: !!standing,
        note,
      }),
      { invited: true },
    )
  },
  member_remove: async (call) => {
    let args = argsOf(call)
    let p = await host.open(args)
    let { space } = p
    if (args.invite != null) {
      let link = await p.linkAt(text(args.invite, 'invite'))
      if (link) {
        await p.stamp([{ entity: { eid: link.eid }, tombstone: {} }])
      }
      return saying(
        link
          ? `the invite link for ${link.named} to ${space.slug} is withdrawn`
          : `no unused invite link of ${space.slug} has that id; nothing ` +
            'to withdraw',
      )
    }
    let email = host.address(args.email)
    let person = await p.personAt(email)
    // The other rung, taken back (T-37615): a guest of one app holds a
    // grant and no seat, so asking the roster about them answers nobody.
    let app = args.app == null ? null : await p.app(text(args.app, 'app'))
    // An invitation not yet accepted is withdrawn the same way: the row
    // goes, and the letter's link opens onto nothing.
    let pending = person
      ? await p.invites(app ? app.eid : space.eid, person)
      : []
    if (pending.length) {
      await p.apply(
        pending.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
      )
      return saying(
        `the invitation for ${email} to ${space.slug}` +
          (app ? `/${app.slug}` : '') + ' is withdrawn',
      )
    }
    let held = app && person ? await p.grants(app, person) : []
    // Removing someone already gone is done: the answer says so, so a
    // retry stops here (T-5749).
    if (app) {
      if (!held.length) {
        return saying(
          `${email} is not a guest of ${space.slug}/${app.slug}; ` +
            'nothing to remove',
        )
      }
      await p.apply(
        held.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
      )
      return saying(`${email} no longer holds ${space.slug}/${app.slug}`)
    }
    let had = person && await p.member(person)
    if (!had) {
      return saying(
        `${email} is not a member of ${space.slug}; nothing to remove`,
      )
    }
    await p.change(had, null)
    // Nor do the Operators their seat let in (T-708).
    let unreached = await p.leftWith(person!, null)
    // Every view the space's apps declared is out of their reach.
    await p.left(person!)
    return saying(
      `${email} is no longer a member of ${space.slug}` +
        operatorsOut(unreached),
      { unreached: unreached.map((s) => s.slug) },
    )
  },
})
