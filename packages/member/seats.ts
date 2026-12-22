// Who a space or an app is for: the connector's member_add and member_remove,
// the space owner's guest list (T-32504). A seat on the space reaches every
// app in it; a grant on one app reaches that app and nothing else (T-37615).
// Anyone not already in is invited, and nothing is theirs until they accept
// (T-37880). Where the seats, grants and invitations are kept, how a letter is
// sent and what an Operator loses with a seat are the host's: it fills `Seats`
// for one call (yaks.app in workers/yak tools.ts), so these rows hold only
// the decisions and what they say.
//
// A tool's words (its title and description) are the host's; a row here is
// the rest of it.
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { reaches } from './words.ts'

/** The seats a space gives, in the order a person is offered them. */
export let SEATS = ['owner', 'editor', 'viewer'] as const
export type Seat = typeof SEATS[number]

/** A space or an app of it. */
export type Named = { eid: string; slug: string }

/** A standing row: a seat, a grant or an invitation, by its eid. */
export type Row = { eid: string; role: string }

let refuse = (code: string, message: string) => new CallError(code, message)

let text = (v: unknown, what: string) => {
  if (typeof v != 'string' || !v) {
    throw refuse('arguments', `${what} is required`)
  }
  return v
}

let str = (description: string) => ({ type: 'string', description })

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

type Args = Record<string, unknown>

/** What the host lends the tools. */
export type Host<
  C,
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
> = {
  space: unknown
  friend: unknown
  /** the space the caller owns, as `args` names it */
  open: (ctx: C, args: Args) => Promise<Seats<S, A, M, G>>
  /** an address in the one spelling the platform stores, or a refusal */
  address: (v: unknown) => string
  /** who member_add names: a friend or an address, and what to call them */
  addressee: (
    ctx: C,
    args: Args,
  ) => Promise<{ email: string; name?: string; them: Addressee }>
  /** a fresh eid */
  mint: () => string
  /** a named stage of the call's wait */
  time: <T>(ctx: C, stage: string, run: () => Promise<T>) => Promise<T>
}

/** One of the tools, without its words. */
export type SeatTool<C, S> = {
  name: string
  role: 'owner'
  destructive: boolean
  idempotent?: boolean
  openWorld?: boolean
  input: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
  }
  run: (
    ctx: C,
    args: Args,
  ) => Promise<{ text: string; space: S; value?: Record<string, unknown> }>
}

// An invitation for someone with no address: a link its maker hands over. It
// is counted on the inviter's hour as a letter is.
let linking = async <
  C,
  S extends Named,
  A extends Named,
  M extends Row,
  G extends { eid: string },
>(host: Host<C, S, A, M, G>, ctx: C, args: Args) => {
  let p = await host.time(ctx, 'owns', () => host.open(ctx, args))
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
  await host.time(ctx, 'invite', () => p.stamp([write, counted]))
  p.linked({ eid, named, place })
  return {
    text: linkWords({ named, roles: roles.join(', '), place, url }),
    space,
    value: { invited: true, link: url, invite: eid },
  }
}

/** The connector's member_add and member_remove over `host`. */
export let memberTools = <
  C,
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
>(
  host: Host<C, S, A, M, G>,
): SeatTool<C, S>[] => [
  {
    name: 'member_add',
    role: 'owner',
    // The seat is additive and member_remove takes it back; the letter is
    // what leaves, and asking twice mails twice, so not idempotent either.
    destructive: false,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: host.space,
        friend: host.friend,
        email: str('their email address, when they are not a friend'),
        phone: str(
          'their phone number, when that is all the person has: answers an ' +
            'invite link to text them. Nothing is sent',
        ),
        app: str(
          'the app slug they are being invited to, and the only app they get: ' +
            'they have access to this app and nothing else in the space. ' +
            'Leave it out to add them to the space, which reaches every app ' +
            'in it',
        ),
        name: str(
          'what to call them: the name their apps show beside what they ' +
            'write. Leave it out and they go by the front of their address ' +
            'until they change it in their own settings. A name with no ' +
            'friend, email or phone answers an invite link to give them',
        ),
        note: str(
          "the person's own message to them, placed at the top of the " +
            'invitation email as written and quoted as theirs; a line or ' +
            'two, at most 500 characters. Leave it out and the email is the ' +
            'invitation alone',
        ),
        roles: {
          type: 'array',
          description: 'Role names for one app. Use app_roles to list them.',
          items: { type: 'string' },
        },
        role: {
          type: 'string',
          enum: [...SEATS],
          description:
            'editor (the default) reads and writes, viewer only reads, and ' +
            'owner manages the space when no app is named',
        },
      },
    },
    run: async (ctx, args) => {
      if (
        args.friend == null && args.email == null &&
        (args.name != null || args.phone != null)
      ) return await linking(host, ctx, args)
      // Who the address names is read beside the owner check, since neither
      // waits on the other (T-124082); a refusal of the caller still comes
      // first. The invitation is what makes a person the platform has never
      // seen, and their sign-in later finds the same row by the same address.
      let [owned, named] = await host.time(
        ctx,
        'owns',
        () =>
          Promise.allSettled([
            host.open(ctx, args),
            host.addressee(ctx, args),
          ]),
      )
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
      let [here, counting] = await host.time(
        ctx,
        'read',
        () =>
          Promise.allSettled([
            them.fresh ? [] : Promise.all([
              p.member(person),
              app ? p.grants(app, person) : [],
              p.invites(to, person),
            ]),
            p.room(),
          ]),
      )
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
        return {
          text: `${email} holds ${
            names.join(', ')
          } on ${space.slug}/${app.slug}`,
          space,
          value: { invited: false },
        }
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
        return {
          text:
            `${email} is now ${
              an(role)
            } ${role} of ${space.slug} (was ${had.role})` +
            operatorsOut(unreached),
          space,
          value: { invited: false, unreached: unreached.map((s) => s.slug) },
        }
      }
      // Somebody known by a number alone gets no letter: a link to text them.
      if (!email.includes('@')) {
        return await linking(host, ctx, { ...args, phone: email })
      }
      // Anyone else is invited. The letter is counted on the inviter's hour,
      // written in the one batch with the invitation and the person it names,
      // and never on the space's monthly emails (T-131892).
      if (counting.status == 'rejected') throw counting.reason
      let matched = new Map(pending.map((row) => [row.role, row]))
      let spare = pending.filter((row) => !names.includes(row.role))
      let rows = names.map((role) => ({
        entity: {
          eid: matched.get(role)?.eid ?? spare.shift()?.eid ?? host.mint(),
        },
        invite: { to, person, role },
      }))
      let eid = rows[0].entity.eid
      await host.time(ctx, 'invite', () =>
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
      return {
        text: invitedWords({
          email,
          role: names.join(', '),
          place: { space, app },
          standing: !!standing,
          note,
        }),
        space,
        value: { invited: true },
      }
    },
  },
  {
    name: 'member_remove',
    role: 'owner',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: host.space,
        email: str('their email address'),
        invite: str(
          'an unused invite link to withdraw, by the id app_list gives it, ' +
            'in place of an email',
        ),
        app: str(
          'the app slug they were invited to: revokes that app invitation ' +
            'and leaves the rest. Omit to revoke space-wide membership; ' +
            'independent app invitations remain',
        ),
      },
    },
    run: async (ctx, args) => {
      let p = await host.open(ctx, args)
      let { space } = p
      if (args.invite != null) {
        let link = await p.linkAt(text(args.invite, 'invite'))
        if (link) {
          await p.stamp([{ entity: { eid: link.eid }, tombstone: {} }])
        }
        return {
          text: link
            ? `the invite link for ${link.named} to ${space.slug} is withdrawn`
            : `no unused invite link of ${space.slug} has that id; nothing ` +
              'to withdraw',
          space,
        }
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
        return {
          text: `the invitation for ${email} to ${space.slug}` +
            (app ? `/${app.slug}` : '') + ' is withdrawn',
          space,
        }
      }
      let held = app && person ? await p.grants(app, person) : []
      // Removing someone already gone is done: the answer says so, so a
      // retry stops here (T-5749).
      if (app) {
        if (!held.length) {
          return {
            text: `${email} is not a guest of ${space.slug}/${app.slug}; ` +
              'nothing to remove',
            space,
          }
        }
        await p.apply(
          held.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
        )
        return {
          text: `${email} no longer holds ${space.slug}/${app.slug}`,
          space,
        }
      }
      let had = person && await p.member(person)
      if (!had) {
        return {
          text: `${email} is not a member of ${space.slug}; nothing to remove`,
          space,
        }
      }
      await p.change(had, null)
      // Nor do the Operators their seat let in (T-708).
      let unreached = await p.leftWith(person!, null)
      // Every view the space's apps declared is out of their reach.
      await p.left(person!)
      return {
        text: `${email} is no longer a member of ${space.slug}` +
          operatorsOut(unreached),
        space,
        value: { unreached: unreached.map((s) => s.slug) },
      }
    },
  },
]
