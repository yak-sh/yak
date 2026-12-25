// What sends the letters and chat messages of a space's Operator, in another
// process than the one that composes them: the first holds the keys and the
// space's meter and serves `handing`; the second is lent `handed` for the space
// that rang it.
import { handed as mailed, handing as mailing } from '@yaks/mail/handed'
import type { Handing as Mail } from '@yaks/mail/handed'
import { handed as chatted, handing as chatting } from '@yaks/chat/handed'
import type { Handing as Chats } from '@yaks/chat/handed'
import type { Chat, Chatter, Message, Sender } from '@yaks/host/senders'
import type { Lent } from '@yaks/host/hired'

/** The calls answered for each space, named by its eid. */
export type Handing = {
  send: (space: string, message: Message) => ReturnType<Mail['send']>
  once: (space: string, message: Message) => ReturnType<Mail['once']>
  post: (space: string, via: string, chat: Chat) => ReturnType<Chats['post']>
}

/** Each space's own sender, and the chatters, for another process to call. */
export let handing = (
  { sender, chatters }: {
    sender: (space: string) => Sender
    chatters: (space: string) => Readonly<Record<string, Chatter>>
  },
): Handing => ({
  send: (space, message) => mailing(sender(space)).send(message),
  once: (space, message) => mailing(sender(space)).once(message),
  post: (space, via, chat) => chatting(chatters(space)).post(via, chat),
})

/** What the worker is lent for `space`, whose calls go through `door`. */
export let handed = (
  door: Handing,
  space: string,
): Required<Pick<Lent, 'host'>> => ({
  host: {
    senders: {
      operator: mailed({
        send: (message) => door.send(space, message),
        once: (message) => door.once(space, message),
      }),
    },
    chatter: chatted({ post: (via, chat) => door.post(space, via, chat) }),
  },
})
