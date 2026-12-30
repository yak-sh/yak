// Who is in a space and its apps, and who has yet to accept: what the space's
// owner reads on the dashboard's People page (pages.ts `people`) and what
// app_list tells their assistant (tools.ts), from this one read, so "my
// friend can't get in" has the same first step on both (T-123886). It is the
// owner's alone: an invitation names an address the owner typed, and that is
// nobody else's to read.
import {
  type Directory,
  type Held,
  type Listing,
} from '@yaks/platform/directory-client'
import { seenBy } from '@yaks/platform/bots'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Bundle } from '@yaks/graph'
import { conjoin, line, whole } from '@yaks/query'
import { manageAt } from '@yaks/platform/routes'
import { joinLink } from './referral.ts'

/** One person here: where they stand, what to call them, and where
 * their letters go. */
export type Person = Held & {
  picture?: string
  name: string
  email: string | null
  phone?: string
}

/** A space's people: its members and the invitations to it, then each app's
 * guests and the invitations to that app. */
export type People = {
  space: Space
  members: Person[]
  invited: Person[]
  apps: { app: App; guests: Person[]; invited: Person[] }[]
}

// Owners first, then whoever writes, then whoever reads.
let RANK = ['owner', 'editor', 'viewer']

// The number to know somebody by who has no address here.
let phoned = (h: Held, persons: Listing['persons']) => {
  let known = persons.get(h.person)
  let phone = h.link ? h.link.phone : known?.email ? null : known?.phone
  return phone ? { phone } : {}
}

/** Every place held or offered, each with what to call its person, in the
 * order the People page lists them: owners first, then whoever writes, then
 * whoever reads, each by name. */
export let ranked = (
  { held, persons }: Pick<Listing, 'held' | 'persons'>,
): Person[] =>
  held.map((h): Person => ({
    ...h,
    name: h.link
      ? h.link.name ?? h.link.phone ?? ''
      : persons.get(h.person)?.name ?? '',
    email: persons.get(h.person)?.email || null,
    ...phoned(h, persons),
    ...!h.link && persons.get(h.person)?.picture
      ? { picture: persons.get(h.person)?.picture }
      : {},
  })).sort((a, b) =>
    RANK.indexOf(a.role) - RANK.indexOf(b.role) ||
    a.name.localeCompare(b.name)
  )

/** Who is in these spaces and in their apps among `apps`, out of every place
 * held or offered there and what to call each person (directory.ts
 * `Listing`). */
export let peopleOf = (
  { held, persons }: Pick<Listing, 'held' | 'persons'>,
  spaces: Space[],
  apps: App[],
): People[] => {
  let people = ranked({ held, persons })
  let at = (on: string, held: Held['held']) =>
    people.filter((p) => p.on == on && p.held == held)
  return spaces.map((space) => ({
    space,
    members: at(space.eid, 'seat'),
    invited: [...at(space.eid, 'invite'), ...at(space.eid, 'link')],
    apps: apps.filter((a) => a.space == space.eid).map((app) => ({
      app,
      guests: at(app.eid, 'grant'),
      invited: [...at(app.eid, 'invite'), ...at(app.eid, 'link')],
    })),
  }))
}

/** Who is in each space among `seats` its holder owns, by space eid, with
 * those spaces' apps among `apps`. A space they are only a member of has no
 * entry: who else is in it, and who the owner invited, is the owner's alone
 * to read. */
export let peopleOwned = (
  listing: Pick<Listing, 'held' | 'persons'>,
  seats: { space: Space; role: Role }[],
  apps: App[],
): Map<string, People> => {
  let owned = seats.filter((s) => s.role == 'owner').map((s) => s.space)
  let all = peopleOf(
    listing,
    owned,
    apps.filter((a) => owned.some((s) => s.eid == a.space)),
  )
  return new Map(all.map((r) => [r.space.eid, r]))
}

// What to call someone in a sentence: their address, which is what member_add
// and member_remove take, and the name beside it only where it says more.
let who = (p: Person) =>
  !p.email
    ? p.name
    : !p.name || p.name == p.email.split('@')[0]
    ? p.email
    : `${p.name} <${p.email}>`

/** Someone in a space or an app, as a listing answers them. */
export type Someone = {
  name: string
  email: string | null
  role: string
  phone?: string
  sent?: string | null
  invite?: string
  link?: string
}

/** One person as data: what to call them, where their letters go, where they
 * stand, and for an invitation the day its latest letter went. */
export let shown = (p: Person, env: Host = {}): Someone => ({
  name: p.name,
  email: p.email,
  role: p.role,
  ...p.phone ? { phone: p.phone } : {},
  ...p.held == 'invite' ? { sent: p.sent } : {},
  ...p.link ? { invite: p.eid, link: joinLink(env, p.link.code) } : {},
})

/**
 * Who is here, as an assistant passes it on: every invitation not accepted
 * yet, since somebody may be waiting on it, and everyone else as a count and
 * the page that lists them, or by name when `named` (the person asked who is
 * in, or about one app). Nothing when nobody else is here and nobody asked.
 */
export let aloud = (
  p: People,
  me: string,
  env: Host = {},
  named = false,
): string[] => {
  let but = (held: Person[]) => held.filter((x) => x.person != me)
  let said = (held: Person[]) =>
    but(held).map((x) => `${who(x)} (${x.role})`).join(', ')
  let waiting = [
    ...p.invited.map((x) => [x, 'the whole space'] as const),
    ...p.apps.flatMap((a) => a.invited.map((x) => [x, a.app.title] as const)),
  ].map(([x, of]) =>
    `${who(x)} (${x.role} of ${of}${
      x.link
        ? ', by invite link'
        : x.sent
        ? `, letter sent ${x.sent.slice(0, 10)}`
        : ''
    })`
  )
  let others = new Set(
    but([...p.members, ...p.apps.flatMap((a) => a.guests)])
      .map((x) => x.person),
  ).size
  return [
    ...waiting.length
      ? [
        `Not accepted yet: ${waiting.join('; ')} — member_add sends another ` +
        'letter, member_remove withdraws one (an invite link by its id)',
      ]
      : [],
    ...named
      ? [
        ...but(p.members).length
          ? [`Members of ${p.space.slug}: ${said(p.members)}`]
          : [],
        ...p.apps.filter((a) => but(a.guests).length).map((a) =>
          `Guests of ${a.app.title}: ${said(a.guests)}`
        ),
        ...others ? [] : [`Nobody else is in ${p.space.slug}`],
      ]
      : others
      ? [
        `${others} other ${
          others == 1 ? 'person is' : 'people are'
        } in ${p.space.slug} — the People page lists them: ${
          manageAt(p.space.slug, 'people', env)
        }`,
      ]
      : [],
  ]
}

/**
 * The space's seats as `person` reads them, narrowed by `narrow` (a line over
 * `member` rows): every seat for an owner, and anyone else's own alone, as
 * the People page shows the space's people to its owner only. Each seat's
 * person is named `{eid, name}`, as a store's door names a person for the
 * people who read it, a bot's seat only to another bot (@yaks/platform/bots
 * `seenBy`). What the Operator's member_list answers, and what a
 * subscription to it watches (operator.ts `watching`).
 */
export let seatsAs = async (
  dir: Pick<Directory, 'read' | 'persons'>,
  space: Pick<Space, 'eid'>,
  person: string,
  role: Role | null,
  narrow = '',
): Promise<Bundle[]> => {
  if (!role) return []
  let rows = await dir.read(whole(conjoin(
    narrow,
    line`.member.space=${space.eid}`,
    role == 'owner' ? '' : line`.member.person=${person}`,
  )))
  let seats = rows.filter((r) => r.member)
  let seat = (r: Bundle) => r.member as { person: string; role: Role }
  let names = await dir.persons([
    ...new Set([person, ...seats.map((r) => seat(r).person)]),
  ])
  let seen = seenBy(
    new Set([...names].flatMap(([eid, p]) => p.bot ? [eid] : [])),
    person,
  )
  return seats.filter((r) => seen(seat(r).person)).map((r) => ({
    entity: { eid: r.entity.eid },
    member: {
      space: space.eid,
      person: {
        eid: seat(r).person,
        name: names.get(seat(r).person)?.name ?? '',
      },
      role: seat(r).role,
    },
  }))
}
