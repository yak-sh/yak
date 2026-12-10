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
import { toolsOf } from './declaration.ts'
import { appRoleFor, type Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

export type Source = { space: Space; app: App }

/** A service customer uses a private source app under a seat or an app
 * grant, or as a customer its worker vouched for (`customer` on the
 * authority). */
export let serviceRole = async (
  env: Env,
  dir: Pick<Directory, 'role' | 'appGrants'>,
  source: Source,
  person: string,
) => (await appRoleFor(env, dir, source.space, source.app, person)).role

// A tree is printed as the line it parses back from.
export let serviceRead = (env: Env): Read => (said) => {
  let q = said as Taken
  return meta(env).query(
    typeof q == 'string' ? q : whole(stringify(q)),
  ) as Promise<Bundle[]>
}

/** Recheck after a queue delay as well as at the initial dispatch. */
export let verifyService = async (
  env: Env,
  dir: Directory,
  a: ServiceAuthority,
) => {
  if (!await serviceAuthority(serviceRead(env), a)) return false
  let source = await dir.appAt(a.app)
  if (
    !source || source.app.trashed || source.space.trashed ||
    source.space.eid != a.space
  ) return false
  let access = mode(source.app.access)
  if (
    !reads(access, null) && !a.customer &&
    !await serviceRole(env, dir, source, a.person)
  ) {
    return false
  }
  let target = await dir.appAt(a.service)
  if (!target || target.app.trashed || target.space.trashed) return false
  let tool = (await toolsOf(env, target.space, target.app))[a.operation]
  return !!tool?.service && !!tool.worker &&
    mayCall(tool.floor, a.person, null)
}
