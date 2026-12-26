// What the person writes to their own pages through the tab's page graph
// (@yaks/dashboard/account-rows), done here as the person: their account's
// name, skin, whether friends see when they are online and the space `/manage`
// opens first, a browser signed out, a message to a friend or one read, a
// friend asked by their sign-in email, answered with the friends now
// listed, the one asked among them, and a friend removed, answered with the
// friends left. The page shows each at once and this
// answers what it came to, or refuses it, which takes it back off the page. A
// message is sent as the one the page names (friends.ts `sendFriend`), the
// way the assistant's friend_message sends it, and an ask is the tool the
// assistant calls, called as them, as a removal is, so the page and the
// assistant do each one way.
import type { Bundle } from '@yaks/graph'
import {
  ACCOUNT,
  accountEid,
  type AccountWrite,
  FRIENDS,
} from '@yaks/dashboard/account-rows'
import { suppliedName } from '@yaks/directory/named'
import type { BrowserSessions } from '@yaks/identity/browser-sessions'
import { skin } from '@yaks/identity/skins'
import type { Directory } from '@yaks/platform/directory-client'
import { CallError } from '@yaks/tools/errors'
import { hidePresence, readFriend, sendFriend } from './friend-acts.ts'

let WRITES = [
  'account',
  'signOut',
  'friendMessage',
  'friendAsk',
  'friendRemove',
]

/** Whether `bundles` are the person's writes to their own pages. */
export let accountWrites = (
  bundles: unknown,
): bundles is Bundle[] =>
  Array.isArray(bundles) && bundles.length > 0 &&
  bundles.every((b) => b && typeof b == 'object' && WRITES.some((w) => w in b))

// The space `/manage` opens first is the one the person's seat marks theirs
// (`member.own`): the mark moves to another space they own, and stays where
// it is for one they do not.
let openFirst = async (dir: Directory, person: string, slug: string) => {
  let seats = await dir.seats(person, 'owner')
  let to = seats.find((s) => s.space.slug == slug && !s.space.trashed)
  if (!to || to.own) return
  await dir.apply({
    entities: seats.filter((s) => s.own || s == to).map((s) => ({
      entity: { eid: s.seat },
      member: { own: s == to },
    })),
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
}

/** What a host lends a person's writes to their own pages. */
export type AccountHost<E> = {
  /** keeps the name a person gave themselves */
  keepName: (
    env: E,
    person: string,
    name: ReturnType<typeof suppliedName>,
  ) => Promise<unknown>
  sessions: Pick<BrowserSessions<E>, 'browsers' | 'end' | 'endAll'>
  /** the rows a page reads by `line`, as they now stand */
  rows: (
    dir: Directory,
    person: string,
    line: string,
    env: E,
  ) => Promise<Bundle[]>
  /** runs the tool their assistant calls, as them */
  tool: (
    ctx: { env: E; dir: Directory; person: string },
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>
}

/** A person's writes to their own pages, done in order. */
export type AccountApply<E> = (
  bundles: Bundle[],
  env: E,
  dir: Directory,
  person: string,
) => Promise<Bundle[]>

/** A person's writes to their own pages, over what a host lends. */
export let accountApplyOf = <E>(host: AccountHost<E>): AccountApply<E> => {
  /** Do the person's writes, in order, and answer the rows they came to. */
  let accountApply = async (
    bundles: Bundle[],
    env: E,
    dir: Directory,
    person: string,
  ): Promise<Bundle[]> => {
    let tool = (name: string, args: Record<string, unknown>) =>
      host.tool({ env, dir, person }, name, args)
    let answered: Bundle[] = []
    for (let b of bundles) {
      if (b.account) {
        if (b.entity.eid != accountEid(person)) {
          throw new CallError('access', 'The account belongs to someone else.')
        }
        let said = b.account as AccountWrite
        // A blank name is a field that was empty, never a name: the saved one
        // stays.
        if (said.name?.trim()) {
          await host.keepName(env, person, suppliedName(said.name))
        }
        if (said.hidden !== undefined) {
          await hidePresence(
            dir,
            { person, role: 'owner' },
            person,
            said.hidden,
          )
        }
        if (said.skin !== undefined) {
          await dir.apply({
            entities: [{
              entity: { eid: person },
              desk_skin: { name: skin(said.skin) },
            }],
          }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
        }
        if (said.first) await openFirst(dir, person, said.first)
        answered.push(...await host.rows(dir, person, ACCOUNT, env))
      } else if (b.signOut) {
        let { session } = b.signOut as { session: string }
        if (session == 'all') await host.sessions.endAll(env, person)
        for (let s of await host.sessions.browsers(env, person)) {
          if (s.eid == session) await host.sessions.end(env, s)
        }
        answered.push(b)
      } else if (b.friendMessage) {
        let m = b.friendMessage as {
          to?: string
          words?: string
          read?: boolean
        }
        let as = { person, role: null }
        if (m.words !== undefined) {
          await sendFriend(dir, as, {
            eid: b.entity.eid,
            to: String(m.to ?? ''),
            words: m.words,
          })
        } else if (m.read) await readFriend(dir, as, [b.entity.eid])
        answered.push(b)
      } else if (b.friendAsk) {
        await tool('friend_add', {
          email: (b.friendAsk as { email: string }).email,
        })
        answered.push(b, ...await host.rows(dir, person, FRIENDS, env))
      } else if (b.friendRemove) {
        await tool('friend_remove', {
          person: (b.friendRemove as { person: string }).person,
        })
        answered.push(b, ...await host.rows(dir, person, FRIENDS, env))
      }
    }
    return answered
  }

  return accountApply
}
