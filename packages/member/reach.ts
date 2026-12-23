// Directory reads and standing from accepted memberships and grants. The host
// supplies the rest of the space and app projections, including visibility.
import type { Bundle } from '@yaks/graph'
import { type Built, line, sub } from '@yaks/query'
import { builtIn, roleLevel } from './roles.ts'
import type { Level } from './words.ts'

/** Select the person's seats and the apps in those spaces, plus individually
 * granted apps and their spaces when requested. Pending invites do not count. */
export let reachLine = (
  person: string,
  { withGrants, space, app }: {
    withGrants?: boolean
    space: Built
    app: Built
  },
): Built => {
  let mine = line`.members_space.member.person=${person}`
  let granted = line`.grants_app.grant.person=${person}`
  let spaces = withGrants ? line`(${sub(mine)})|(.apps${sub(granted)})` : mine
  let appsOfSeats = line`.app.space${sub(mine)}`
  let apps = withGrants
    ? line`(${sub(appsOfSeats)})|(${sub(granted)})`
    : appsOfSeats
  let grants = withGrants ? line`|(.grant.person=${person})` : line``
  let spaceRows = line`(.space&(${sub(spaces)})&${sub(space)})`
  let appRows = line`(.app&(${sub(apps)})&${sub(app)})`
  return line`(.member.person=${person})${sub(grants)}|${sub(spaceRows)}|${
    sub(appRows)
  }`
}

/** A graph reference as a query returns it. */
export type Ref = string | { eid: string }

/** Group one person's app grants by app without discarding named roles. */
export let grantNames = (
  rows: readonly { grant?: { app: Ref; access: string } }[],
): Map<string, string[]> => {
  let names = new Map<string, string[]>()
  for (let { grant } of rows) {
    if (!grant) continue
    let app = typeof grant.app == 'string' ? grant.app : grant.app.eid
    let roles = names.get(app) ?? []
    roles.push(grant.access)
    names.set(app, roles)
  }
  return names
}

/** The standing a space seat or an app grant gives on this app. */
export let appStanding = (
  seat: Level | null | undefined,
  grants: string | readonly string[] | null | undefined,
  definitions?: Bundle[],
): { role: Level | null; roles?: string[]; guest?: true } => {
  if (seat == 'owner') return { role: seat }
  let names = typeof grants == 'string' ? [grants] : [...grants ?? []]
  if (!names.length) return { role: seat ?? null }
  let custom = names.some((name) => !builtIn(name))
  let role = roleLevel(names, definitions) ??
    (custom && !definitions ? 'viewer' : null)
  return {
    role,
    ...custom || names.length > 1 ? { roles: names } : {},
    ...seat ? {} : { guest: true },
  }
}
