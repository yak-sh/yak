import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line, sub } from '@yaks/query'
import type { VocabDoc } from '@yaks/vocab'
import appPermissionsJson from './vocab/app-permissions.vocab.json' with {
  type: 'json',
}

export let FRIENDS_ACCESS = 'friends'
export let appPermissionsWords: VocabDoc = appPermissionsJson as VocabDoc

export let friendsAccessEid = (app: string, person: string) =>
  derivedEid(`app permission ${FRIENDS_ACCESS} ${app} ${person}`)

export let friendPermissions = (person: string) =>
  line`.app_permission.person=${person}&.app_permission.scope=${FRIENDS_ACCESS}`

export let friendPermission = (app: string, person: string) =>
  line`${sub(friendPermissions(person))}&.app_permission.app=${app}`

export let friendPermissionPatch = (
  app: string,
  person: string,
  allowed: boolean,
): Bundle => ({
  entity: { eid: friendsAccessEid(app, person) },
  app_permission: allowed ? { app, person, scope: FRIENDS_ACCESS } : null,
})
