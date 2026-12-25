// The friend tools: each the person's own act, on what ./friend-acts.ts does.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { flag, refuse, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import { caught } from '@yaks/workerd/defects'
import type { Invitation } from '@yaks/dashboard/account-rows'
import type { Who } from '@yaks/platform/caller'
import {
  answer,
  type Friendly,
  hidePresence,
  messagesOf,
  otherOf,
  presencesOf,
  sent,
} from './friend-acts.ts'
import { friendsOf } from './friend-reads.ts'
import type { Verdict } from '@yaks/directory/friend-relationship'
import { codeIn } from '@yaks/member/referral'

/** What a host lends these tools, as their `reach` option. */
export type Befriending = {
  friends: Friendly & {
    who: Who & { person: string }
    /** the person's own invite to the platform */
    invitation: () => Promise<Invitation>
  }
}

type Friends = Befriending['friends']

let answered = async (friends: Friends, args: Comp, verdict: Verdict) => {
  let { directory: dir, who } = friends
  let other = await otherOf(dir, args)
  if (other == who.person) {
    throw refuse('arguments', 'Choose someone other than yourself.')
  }
  await answer(friends, who, { person: who.person, other, verdict })
  let name = await dir.nameAt(other) ?? 'They'
  let now = (await friendsOf(dir, who.person)).find((f) => f.person == other)
  return { other, name, standing: now?.standing ?? null }
}

let listed = async ({ directory: dir, who, invitation }: Friends) => {
  // The person's own invite, as Manage > Account > Invite shows it. A failure
  // to read it is reported and the friends still answer.
  let invite = invitation().then(
    ({ link, said, share, joined, built, through }) => ({
      link,
      code: codeIn(said),
      said,
      share,
      joined,
      built,
      through,
    }),
    (error) => {
      caught(error, { request: 'friend_list invite' })
      return undefined
    },
  )
  let all = await friendsOf(dir, who.person)
  let seen = await presencesOf(
    dir,
    who.person,
    all.filter((f) => f.standing == 'friend').map((f) => f.person),
  )
  let friends = all.map((f) => {
    let presence = seen.get(f.person)
    return presence && (presence.state != 'away' || presence.last)
      ? { ...f, presence }
      : f
  })
  let held = await invite
  return { friends, ...held ? { invite: held } : {} }
}

/** The person's friend tools. */
export let runs = (
  _host: unknown,
  { reach: { friends } }: { reach: Befriending },
): Runs => ({
  friend_list: async () => saying('', await listed(friends)),
  friend_add: async (call) => {
    let { other, name, standing } = await answered(
      friends,
      argsOf(call),
      'approved',
    )
    return saying(
      standing == 'friend'
        ? `You and ${name} are friends.`
        : `${name} will see your friend request in their Updates.`,
      { person: other, standing },
    )
  },
  friend_remove: async (call) => {
    let { other, name } = await answered(friends, argsOf(call), 'declined')
    return saying(`${name} is off your friend list. They are not told.`, {
      person: other,
      standing: null,
    })
  },
  friend_presence: async (call) => {
    let hidden = flag(argsOf(call).hidden, 'hidden')
    let { directory, who } = friends
    await hidePresence(directory, who, who.person, hidden)
    return saying(
      hidden
        ? 'Your friends no longer see when you are on yaks.app.'
        : 'Your friends see when you are on yaks.app again.',
      { hidden },
    )
  },
  friend_message: async (call) => {
    let args = argsOf(call)
    let { directory, who } = friends
    let { name } = await sent(directory, who, {
      from: who.person,
      to: text(args.friend, 'friend'),
      words: text(args.words, 'words'),
    })
    return saying(`Sent to ${name}. It is in their Updates.`, {})
  },
  friend_messages: async () =>
    saying('', {
      messages: await messagesOf(friends.directory, friends.who.person),
    }),
})
