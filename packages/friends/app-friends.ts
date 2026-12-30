import type { Bundle } from '@yaks/graph'
export { appFriendsWords } from '@yaks/platform/app-vocab'
import {
  APP_FRIEND,
  APP_FRIENDS,
  type FriendInvite,
  type Presence,
} from '@yaks/store/friends-at'
import { monogram } from '@yaks/dashboard/monogram'
export {
  appPermissionsWords,
  friendPermission,
  friendPermissionPatch,
  friendPermissions,
  FRIENDS_ACCESS,
  friendsAccessEid,
} from '@yaks/member/app-friend-permissions'
import { friendsAccessEid } from '@yaks/member/app-friend-permissions'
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
  { person, name, picture }: { person: string; name: string; picture?: string },
  presence: Presence,
): Bundle => ({
  entity: { eid: person },
  app_friend: {
    name,
    avatar: picture ??
      `data:image/svg+xml,${encodeURIComponent(monogram(name, person))}`,
    presence,
  },
})
