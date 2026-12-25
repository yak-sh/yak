/**
 * What a space's People page (./people-view.ts) is drawn from, as the tab's
 * page graph holds it (D-475 step 5), and what it writes there:
 *
 * - `holder{space, place, held, on, person, name, email, role, sent, rank}`:
 *   one place somebody holds or is offered in the space or one of its apps
 *   (a seat, a grant, an invitation not yet accepted), with what to call
 *   them, in the page's order. `place` is the row holding it.
 * - `operatorAdmission{space, operator, slug, title, role}`: the Operator of another
 *   space let in to work here, and what it may do.
 * - `invitable{space, person, name, email, rank}`: each of the person's confirmed friends,
 *   whom an invitation may name by picking them, by name.
 *
 * The directory answers each as a read of the person, the first two only for
 * a space they own (yaks.app's side.ts `personRows`): who is in a space, and
 * whom the owner invited, is the owner's alone. The page also draws from the
 * side's rows (./side-rows.ts): the space's apps, and the spaces whose
 * Operators may be let in.
 *
 * The owner changes them through the page graph, each row an act the door
 * does as them with the tool their assistant calls (yaks.app's
 * people-writes.ts), answered with what it came to in `said`:
 * `memberAdd{space, friend, email, phone, name, app, role, note}` invites
 * someone, answering the `link` to give whoever has no address,
 * `memberRoles{space, email, app, roles}` changes their roles on an app, or
 * without one their role in the space, `memberRemove{space, email, app}` takes them off or withdraws an
 * invitation, `inviteAgain{space, invite}` sends its letter again,
 * `linkRemove{space, invite}` withdraws an invite link, and
 * `operatorAdmit{space, operator, role}` and `operatorOut{space, operator}`
 * let another space's Operator in and take it back out.
 *
 * @module
 */
import { type Bundle, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { numberOf } from './referral.ts'
import type { VocabDoc } from '@yaks/vocab'
import peopleJson from './vocab/people.vocab.json' with { type: 'json' }

/** What one may do in a space or an app. */
export type Role = 'owner' | 'editor' | 'viewer'

/** One person holding or offered a place in a space or one of its apps:
 * a seat in the space, a grant on an app, or an invitation to either, and
 * for an invitation when its latest letter went. */
export type Holder = {
  place: string
  held: 'seat' | 'grant' | 'invite' | 'link'
  on: string
  person: string
  name: string
  email: string | null
  role: string
  sent: string | null
  /** the number of somebody with no address */
  phone?: string
  /** an invite link's address; `person` is then the link itself */
  link?: string
}

/** The People page draws all of a guest's app roles in one row. */
export let memberId = (p: Pick<Holder, 'on' | 'person' | 'held'>): string =>
  `member-${p.on}-${p.held}-${p.person}`

/** A person an invitation may name. An email names someone from a roster. */
export type Invitable = {
  person: string
  name: string
  handle?: string
  email?: string
}

let words = (text: string) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(
    /[\p{L}\p{N}]+/gu,
  ) ?? []

/** Rank word-prefix name matches before handle and email matches. */
export let matchInvitable = (
  all: readonly Invitable[],
  query: string,
): Invitable[] => {
  let wanted = words(query)
  if (!wanted.length) return []
  let prefix = query.toLowerCase().trim().replace(/^@/, '')
  return all.flatMap((person) => {
    let name = words(person.name)
    let rank = !query.startsWith('@') && wanted.every((part) =>
        name.some((word) =>
          word.startsWith(part)
        )
      )
      ? 0
      : person.handle?.toLowerCase().startsWith(prefix)
      ? 1
      : person.email?.toLowerCase().startsWith(prefix)
      ? 2
      : -1
    return rank < 0 ? [] : [{ person, rank }]
  }).sort((a, b) => a.rank - b.rank).map(({ person }) => person)
}

/** Whom an invitation to the space `space`, or to its app `app`, may still
 * name: nobody already holding or offered a place there. A place in the
 * space reaches every app in it, so it counts for an app's too. */
export let invitableTo = (
  all: readonly Invitable[],
  held: readonly Pick<Holder, 'person' | 'on'>[],
  space: string,
  app?: string,
): Invitable[] => {
  let there = new Set(
    held.filter((h) => h.on == space || (app && h.on == app))
      .map((h) => h.person),
  )
  return all.filter((p) => !there.has(p.person))
}

/** Another space's Operator let in to work here. */
export type Admitted = {
  operator: string
  slug: string
  title: string
  role: Role
}

let HOLDERS = '.holder.space='
let ADMITTED = '.operatorAdmission.space='

/** The line of who holds or is offered a place in the space `eid`. */
export let holders = (eid: string): string => HOLDERS + eid

/** The line of the other spaces' Operators let into the space `eid`. */
export let admitted = (eid: string): string => ADMITTED + eid

/** The space a {@link holders} line asks about, or undefined. */
export let holdersSpace = (line: string): string | undefined =>
  line.startsWith(HOLDERS) ? line.slice(HOLDERS.length) : undefined

/** The space an {@link admitted} line asks about, or undefined. */
export let admittedSpace = (line: string): string | undefined =>
  line.startsWith(ADMITTED) ? line.slice(ADMITTED.length) : undefined

/** The people an invitation may name. */
export let INVITABLE = '.invitable'
let INVITABLE_SPACE = `${INVITABLE}.space=`

/** The invitation choices when inviting to this space. */
export let invitable = (space: string): string => INVITABLE_SPACE + space

/** The destination of an invitation choices query. */
export let invitableSpace = (line: string): string | undefined =>
  line.startsWith(INVITABLE_SPACE)
    ? line.slice(INVITABLE_SPACE.length)
    : undefined

/** Whether the directory answers `line` as a read of the person. */
export let peopleLine = (line: string): boolean =>
  line == INVITABLE || invitableSpace(line) != undefined ||
  holdersSpace(line) != undefined ||
  admittedSpace(line) != undefined

export let peopleWords: VocabDoc = peopleJson as VocabDoc

/** The acts the People page writes. */
export let PEOPLE_ACTS = [
  'memberAdd',
  'memberRoles',
  'memberRemove',
  'inviteAgain',
  'linkRemove',
  'operatorAdmit',
  'operatorOut',
] as const

/** One of {@link PEOPLE_ACTS}. */
export type PeopleAct = typeof PEOPLE_ACTS[number]

/** The fields of a People form. */
export type PeopleFields = Record<string, string>

/** The People act named by a plain form's fields. */
export let peopleAct = (form: Pick<FormData, 'has'>): PeopleAct | undefined =>
  PEOPLE_ACTS.find((act) => form.has(FIELDS[act][0]))

let FIELDS: Record<PeopleAct, [string, string, ...string[]]> = {
  memberAdd: [
    'invite',
    'email',
    'app',
    'role',
    'roles',
    'note',
    'name',
    'phone',
  ],
  memberRoles: ['member-roles', 'email', 'app', 'roles'],
  memberRemove: ['remove', 'email', 'app'],
  inviteAgain: ['again', 'invite'],
  linkRemove: ['unlink', 'invite'],
  operatorAdmit: ['operator', 'operator', 'role'],
  operatorOut: ['unreach', 'operator'],
}

/**
 * Whom the words typed as a recipient name: an address, a number, or else
 * somebody by name, who gets an invite link.
 *
 * ```ts
 * import { recipient } from '@yaks/platform/people-rows'
 * import { equal } from '@yaks/testing'
 * equal(recipient('bo@example.com'), { email: 'bo@example.com' })
 * equal(recipient('(269) 555-0142'), { phone: '2695550142' })
 * equal(recipient('Bo Peterson'), { name: 'Bo Peterson' })
 * ```
 */
export let recipient = (typed: string): PeopleFields => {
  let phone = numberOf(typed)
  return phone
    ? { phone }
    : !typed || typed.includes('@')
    ? { email: typed }
    : { name: typed }
}

/** The fields a People form writes, read from the browser or a plain POST. */
export let peopleFields = (
  act: PeopleAct,
  get: (name: string) => string,
): PeopleFields => {
  let [field, target, ...optional] = FIELDS[act]
  let friend = act == 'memberAdd' ? get('friend') : ''
  let fields: PeopleFields = friend
    ? { friend }
    : act == 'memberAdd'
    ? recipient(get(field))
    : { [target]: get(field) }
  for (let name of optional) {
    let value = get(name)
    if (value || name == 'roles' && get('app-roles')) fields[name] = value
  }
  return fields
}

/** The write and its fresh identity, whether the graph or a plain form sent it. */
export let peopleWrite = (
  act: PeopleAct,
  space: string,
  fields: PeopleFields,
): Bundle => ({ entity: { eid: mint() }, [act]: { ...fields, space } })

/** Whether `bundles` are the People page's acts. */
export let peopleWrites = (bundles: Bundle[]): boolean =>
  bundles.length > 0 &&
  bundles.every((b) => PEOPLE_ACTS.some((a) => a in b))

/** Who holds or is offered a place in the space `space`, as `person`'s rows,
 * `all` in the page's order. */
export let holderRows = (
  person: string,
  space: string,
  all: Holder[],
): Bundle[] =>
  all.map((h, rank) => ({
    entity: { eid: derivedEid(`holder|${person}|${h.place}`) },
    holder: { space, ...h, rank },
  }))

/** The other spaces' Operators let into the space `space`, as `person`'s
 * rows. */
export let admittedRows = (
  person: string,
  space: string,
  all: Admitted[],
): Bundle[] =>
  all.map((a) => ({
    entity: { eid: derivedEid(`admitted|${person}|${space}|${a.operator}`) },
    operatorAdmission: { space, ...a },
  }))

/** `person`'s invitation choices as rows, `all` by name. */
export let invitableRows = (
  person: string,
  all: Invitable[],
  space?: string,
): Bundle[] =>
  all.map((f, rank) => ({
    entity: {
      eid: derivedEid(`invitable|${person}|${space ?? ''}|${f.person}`),
    },
    invitable: { ...f, ...space && { space }, rank },
  }))

/** The invitation choices `rows` hold, by name. */
export let invitableOf = (rows: Bundle[]): Invitable[] =>
  rows.flatMap((r) =>
    r.invitable
      ? [r.invitable as Invitable & { rank: number; space?: string }]
      : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, space: __, ...choice }) => choice)

/** The holders `rows` hold, in the page's order. */
export let holdersOf = (rows: Bundle[]): Holder[] =>
  rows.flatMap((r) =>
    r.holder ? [r.holder as Holder & { space: string; rank: number }] : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ space: _, rank: __, ...h }) => h)

/** The Operators `rows` hold, by name. */
export let admittedOf = (rows: Bundle[]): Admitted[] =>
  rows.flatMap((r) =>
    r.operatorAdmission
      ? [r.operatorAdmission as Admitted & { space: string }]
      : []
  )
    .map(({ space: _, ...a }) => a)
    .sort((a, b) => (a.title || a.slug).localeCompare(b.title || b.slug))

/** A role the People page can assign. */
export type AppRole = {
  app: string
  name: string
  title: string
  body?: string
  reviewer?: string
}

/** Role definitions needed to draw the initial member lists and an invitation
 * returned by a plain form. The live query fills in the other apps' choices. */
export let initialRoleApps = <T extends { eid: string; slug: string }>(
  apps: T[],
  held: Pick<Holder, 'on'>[],
  inviting?: string,
): T[] => {
  let listed = new Set(held.map((row) => row.on))
  return apps.filter((app) => listed.has(app.eid) || app.slug == inviting)
}

export let appRoleRow = (role: AppRole): Bundle => ({
  entity: { eid: derivedEid(JSON.stringify(['appRole', role.app, role.name])) },
  appRole: role,
})

export let appRolesOf = (rows: Bundle[]): AppRole[] =>
  rows.flatMap((row) => row.appRole ? [row.appRole as AppRole] : [])
