// A person's friends at an app's own doors: their rows, read by the app's page
// on its query door, and an invitation it sends for them on its write door.
import { type Bundle, type Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { presence } from '@yaks/notify/whereabouts'
import {
  APP_FRIEND,
  APP_FRIENDS,
  appFriendRow,
  type FriendInvite,
  friendPermission,
  friendsStatus,
} from './app-friends.ts'
import { appLink } from '@yaks/dashboard/app-link'
import type { Directory } from '@yaks/platform/directory-client'
import { appUrl, type Host, url as apexUrl } from '@yaks/platform/host'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { EID, refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'

let friendsAllowed = async (dir: Directory, app: App, person: string | null) =>
  !!person && (await dir.read(friendPermission(app.eid, person))).length > 0

/** Read the current person's friend rows on the ordinary app query door. */
export let queryFriends = async (
  dir: Directory,
  app: App,
  person: string | null,
  line: string,
  env?: Host,
): Promise<Response | undefined> => {
  if (line != APP_FRIEND && line != APP_FRIENDS) return
  let allowed = await friendsAllowed(dir, app, person)
  let rows: Bundle[] = []
  if (line == APP_FRIENDS) rows = [friendsStatus(app.eid, person, allowed)]
  else if (person && allowed) {
    let { friendsOf, friendWhereabouts } = await import('./friend-reads.ts')
    let friends = (await friendsOf(dir, person)).filter((f) =>
      f.standing == 'friend'
    )
    let visible = await friendWhereabouts(
      dir,
      person,
      friends.map((f) => f.person),
    )
    rows = friends.map((f) => {
      let seen = visible.get(f.person)
      return appFriendRow(
        f.picture ? { ...f, picture: apexUrl(env, f.picture) } : f,
        seen ? presence(seen)?.state ?? 'away' : 'unknown',
      )
    })
  }
  return Response.json(rows, {
    headers: { 'cache-control': 'private, no-store' },
  })
}

/** Send an invitation on behalf of the signed-in person using this app. */
export let inviteFriend = async (
  env: Host,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  bundles: Bundle[],
  check: boolean,
): Promise<Bundle[] | undefined> => {
  if (!bundles.some((b) => b && typeof b == 'object' && 'friend_invite' in b)) {
    return
  }
  let [b] = bundles
  let sent = b?.friend_invite as Comp | undefined
  if (
    bundles.length != 1 ||
    Object.keys(b).some((k) => k != 'entity' && k != 'friend_invite') ||
    !EID.test(b.entity?.eid) || !sent || typeof sent.to != 'string' ||
    (sent.path !== undefined && typeof sent.path != 'string') ||
    Object.keys(sent).some((k) => k != 'to' && k != 'path')
  ) {
    throw refuse(
      'arguments',
      refusalWords(
        'Send one ',
        commandRef('friend_invite'),
        ' with a UUID, a friend and an optional path.',
      ),
    )
  }
  let { to, path } = sent as FriendInvite
  let person = who.person
  if (!person || !await friendsAllowed(dir, app, person)) {
    throw refuse(
      'access',
      'Allow this app to see your friends before inviting one.',
    )
  }
  let link = appLink(appUrl(space, { ...app, home: false }, env), path ?? '')
  if (!link) throw refuse('arguments', 'Choose a play link inside this app.')
  let { sendFriend } = await import('./friend-acts.ts')
  await sendFriend(dir, { ...who, person }, {
    eid: derivedEid(`play invite ${app.eid} ${person} ${b.entity.eid}`),
    to,
    words: `You’re invited to play ${app.title || app.slug}.`,
    invite: link,
    app: app.eid,
  }, check)
  return [b]
}
