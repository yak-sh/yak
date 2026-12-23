// Test-space eligibility, from directory evidence of use. Lifecycle stamps
// and monthly bills describe platform work too; neither is a use clock.
// Creation gives a new record its grace period, and used survives bookkeeping.
import { type Line, line, sub } from '@yaks/query'
import { isTestAddress } from './bots.ts'
import { platformSpace } from './names.ts'

// `checks` is the agents' own space for live checks, its Operator included
// (checks@bot.yak.sh): a check runs there, never in a person's space. `shep`
// (shep@bot.yak.sh) is the Task Graph operator's own account, seated in the
// spaces we run so it can use their apps.
export let PROTECTED: Set<string> = new Set([
  'checks',
  'shep',
  'admin',
  'yourname',
  'claude-review',
  'claude-review-2',
  'grok-review',
  'grok-review-2',
  'chata',
  'chatb',
])
export let protectedSpace = (
  space: { slug: string; store?: unknown },
): boolean => platformSpace(space) || PROTECTED.has(space.slug)

export let IDLE: number = 7 * 86_400_000

type Ref = string | { eid: string }
export type Row = {
  entity: { eid: string }
  space?: { slug: string; store?: string | null }
  app?: { space: Ref }
  member?: { space: Ref; person: Ref; role?: string }
  grant?: { app: Ref; person: Ref }
  invite?: { to: Ref }
  hostname?: { serves: Ref }
  person?: object
  email?: { address: string }
  published?: unknown
  created?: { at?: string; by?: Ref | null; via?: string | null }
  used?: { at?: string }
  written?: { at?: string | null; by?: Ref | null }
  signed_in?: { at?: string }
  trashed?: unknown
}
let id = (ref: Ref) => typeof ref == 'string' ? ref : ref.eid
let quiet = (row: Row, cutoff: number) => {
  let at = row.written?.at ?? row.created?.at ?? ''
  if (!(Date.parse(at) <= cutoff)) return false
  return !row.used || Date.parse(row.used.at ?? '') <= cutoff
}

export let inactive = (rows: Row[], now = Date.now()): boolean =>
  rows.every((row) => quiet(row, now - IDLE))

// This selection is shared by the scheduled sweep and its read-only preview.
// A space already in the trash is where the sweep would put it, so it is not
// selected again.
export let idleSpaces = (rows: Row[], now = Date.now()): string[] => {
  let emails = new Map(
    rows.filter((r) => r.email).map((r) => [
      r.entity.eid,
      r.email!.address,
    ]),
  )
  let test = (person: Ref) => isTestAddress(emails.get(id(person)) ?? '')
  return rows.filter((space) => {
    if (!space.space || space.trashed || protectedSpace(space.space)) {
      return false
    }
    let eid = space.entity.eid
    let apps = rows.filter((r) => r.app && id(r.app.space) == eid)
    if (apps.some((r) => r.published != null)) return false
    let appIds = new Set(apps.map((r) => r.entity.eid))
    // A space nobody is seated in is nobody's: no person can reach it.
    let members = rows.filter((r) => r.member && id(r.member.space) == eid)
    if (!members.every((r) => test(r.member!.person))) return false
    let related = rows.filter((r) =>
      (r.grant && appIds.has(id(r.grant.app))) ||
      (r.invite && (id(r.invite.to) == eid || appIds.has(id(r.invite.to)))) ||
      (r.hostname && appIds.has(id(r.hostname.serves)))
    )
    if (related.some((r) => r.grant && !test(r.grant.person))) return false
    return inactive([space, ...apps, ...members, ...related], now)
  }).map((r) => r.entity.eid)
}

// A test account that may go: the reviewers' fixtures keep theirs, each named
// for the space it holds. A new reviewer account goes in PROTECTED before its
// link is handed over: a directory may not look for months.
export let expendable = (address: string): boolean =>
  isTestAddress(address) && !PROTECTED.has(address.split('@')[0])

// Idle test accounts, once the sweep has had their spaces. A space of only test
// accounts that still stands (in use, published) keeps everyone seated in it;
// a seat in anyone else's space goes with the account.
export let idleAccounts = (rows: Row[], now = Date.now()): string[] => {
  let emails = new Map(
    rows.filter((r) => r.email).map((r) => [r.entity.eid, r.email!.address]),
  )
  let test = (person: Ref) => isTestAddress(emails.get(id(person)) ?? '')
  let seats = rows.filter((r) => r.member)
  let kept = new Set(
    rows.filter((r) => r.space && !protectedSpace(r.space)).map((r) =>
      r.entity.eid
    ).filter((eid) => {
      let seated = seats.filter((r) => id(r.member!.space) == eid)
      return seated.every((r) => test(r.member!.person))
    }),
  )
  // A person, not the address a platform letter was for (mail-config.ts
  // `toPlatform`), which wears `email` alone.
  return rows.filter((r) =>
    r.person && r.email && expendable(r.email.address) &&
    quiet(r, now - IDLE) &&
    !(Date.parse(r.signed_in?.at ?? '') > now - IDLE) &&
    !seats.some((s) =>
      id(s.member!.person) == r.entity.eid && kept.has(id(s.member!.space))
    )
  ).map((r) => r.entity.eid)
}

let STAMPS = line`?person ?created ?used ?published ?signed_in ?trashed`

export let CENSUS: Line =
  line`(.space | .app | .member | .grant | .invite | .hostname | .email) ${
    sub(STAMPS)
  }`

/** The census rows one space's selection reads: the space, its apps, seats
 * and invitations, the grants, invitations and hostnames on its apps, then
 * the address of everyone those name. Over them `idleSpaces` says of the
 * space what it says over the whole census, in two reads of what the space
 * holds rather than one of everything there is. */
export let censusOf = async (
  read: (q: Line) => Promise<Row[]>,
  space: string,
): Promise<Row[]> => {
  let apps = line`.app.space=${space}`
  let rows = await read(
    line`(.entity.eid=${space}&.space | ${
      sub(apps)
    } | .member.space=${space} | .invite.to=${space} | .grant.app${
      sub(apps)
    } | .invite.to${sub(apps)} | .hostname.serves${sub(apps)}) ${sub(STAMPS)}`,
  )
  let people = [
    ...new Set(
      rows.flatMap((r) => [r.member?.person, r.grant?.person])
        .flatMap((p) => p ? [id(p)] : []),
    ),
  ]
  return people.length
    ? [...rows, ...await read(line`.entity.eid=${people}&.email`)]
    : rows
}
