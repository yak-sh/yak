// Chatters in another process. The one that holds the bots' credentials serves
// `handing(chatters)`, and the one that composes messages posts through
// `handed(door)`. Whether a message left is said by what a chatter throws, and a
// call between processes keeps only an error's words, so each answer is data.
import { AwaitingSender, type Chat, type Chatter } from '@yaks/host/senders'
import { type Refused, refusedBy, thrown } from '@yaks/mail/handed'

/** The platform's id for a message posted, or why it was not. */
export type Handed = { posted: { id?: string } } | { refused: Refused }

/** The call chatters answer from another process, by chat platform. */
export type Handing = { post: (via: string, chat: Chat) => Promise<Handed> }

/** `chatters`, for another process to call. One that cannot post yet, or that
 * nothing lends, is `AwaitingSender`: the message never left.
 *
 * ```ts
 * import { handed, handing } from '@yaks/chat/handed'
 * import { equal } from '@yaks/testing'
 *
 * let away = handed(handing({
 *   discord: { post: (chat) => Promise.resolve({ id: `in ${chat.room}` }) },
 * }))
 * equal(await away('discord').post({ room: '7', text: 'Hi' }), { id: 'in 7' })
 * let no = await away('slack').post({ room: '7', text: 'Hi' })
 *   .catch((error) => error.name)
 * equal(no, 'AwaitingSender')
 * ```
 */
export let handing = (
  chatters: Readonly<Record<string, Chatter>>,
): Handing => ({
  post: async (via, chat) => {
    try {
      let chatter = Object.hasOwn(chatters, via) ? chatters[via] : undefined
      let waiting = chatter
        ? chatter.waiting?.()
        : `waiting for a chatter: nothing lends ${via}`
      if (waiting) throw new AwaitingSender(waiting, 60_000)
      return { posted: await chatter!.post(chat) }
    } catch (error) {
      return { refused: refusedBy(error) }
    }
  },
})

/** The chatter for each platform behind `door`. A call cut off may have posted
 * its message, so its error is no `Unsent` and it is not posted again. */
export let handed = (door: Handing) => (via: string): Chatter => ({
  post: async (chat) => {
    let answer = await door.post(via, chat)
    if ('refused' in answer) throw thrown(answer.refused)
    return answer.posted
  },
})
