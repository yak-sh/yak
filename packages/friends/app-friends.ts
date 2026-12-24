import type { Bundle } from '@yaks/graph'
export { appFriendsWords } from '@yaks/platform/app-vocab'
import {
  APP_FRIEND,
  APP_FRIENDS,
  type FriendInvite,
  type Presence,
} from '@yaks/platform/friends-at'
import { monogram } from '@yaks/platform/monogram'
export {
  appPermissionsWords,
  friendPermission,
  friendPermissionPatch,
  friendPermissions,
  FRIENDS_ACCESS,
  friendsAccessEid,
} from '@yaks/platform/app-friend-permissions'
import { friendsAccessEid } from '@yaks/platform/app-friend-permissions'
export { APP_FRIEND, APP_FRIENDS }
export type { FriendInvite, Presence }

export let friendsStatus = (
  app: string,
  person: string | null,
  allowed: boolean,
): Bundle => ({
  entity: { eid: friendsAccessEid(app, person ?? '') },
  app_friends: { signed_in: !!person, allowed },
})

export let appFriendRow = (
  { person, name }: { person: string; name: string },
  presence: Presence,
): Bundle => ({
  entity: { eid: person },
  app_friend: {
    name,
    avatar: `data:image/svg+xml,${encodeURIComponent(monogram(name, person))}`,
    presence,
  },
})
