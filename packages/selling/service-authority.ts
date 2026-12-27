// The directory and Store standing a delegated service operation depends on.
import { stringify, whole } from '@yaks/query'
import type { Bundle, Taken } from '@yaks/graph'
import {
  type Read,
  type ServiceAuthority,
  serviceAuthority,
} from '@yaks/connections'
import { mode, reads } from '@yaks/member'
import { mayCall } from '@yaks/tools/declared'
import type { Directory } from '@yaks/platform/directory-client'
import type { Role } from '@yaks/platform/directory-types'
import type { ServiceHost, Source } from './service-host.ts'

/** A service customer uses a private source app under a seat or an app
 * grant, or as a customer its worker vouched for (`customer` on the
 * authority). */
export let serviceRole = (
  host: Pick<ServiceHost, 'role'>,
  dir: Pick<Directory, 'role' | 'appGrants'>,
  source: Source,
  person: string,
): Promise<Role | null> => host.role(dir, source, person)

// A tree is printed as the line it parses back from.
export let serviceRead = (host: Pick<ServiceHost, 'graph'>): Read => (said) => {
  let q = said as Taken
  return host.graph().query(
    typeof q == 'string' ? q : whole(stringify(q)),
  ) as Promise<Bundle[]>
}

/** Recheck after a queue delay as well as at the initial dispatch. */
export let verifyService = async (
  host: Pick<ServiceHost, 'graph' | 'role' | 'tools'>,
  dir: Directory,
  a: ServiceAuthority,
): Promise<boolean> => {
  if (!await serviceAuthority(serviceRead(host), a)) return false
  let source = await dir.appAt(a.app)
  if (
    !source || source.app.trashed || source.space.trashed ||
    source.space.eid != a.space
  ) return false
  let access = mode(source.app.access)
  if (
    !reads(access, null) && !a.customer &&
    !await serviceRole(host, dir, source, a.person)
  ) {
    return false
  }
  let target = await dir.appAt(a.service)
  if (!target || target.app.trashed || target.space.trashed) return false
  let tool = (await host.tools(target.space, target.app))[a.operation]
  return !!tool?.service && !!tool.worker &&
    mayCall(tool.floor, a.person, null)
}
