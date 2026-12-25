// What sends an app store's letters and texts, in another process than the one
// that composes them: the first holds the keys, the space's meter and the seal
// of a notice's links, and serves `handing`; the second is lent `handed` for the
// store that rang it (@yaks/platform/app-letters `AppAbout`).
import { handed as mailed, handing as mailing } from '@yaks/mail/handed'
import type { Handed, Handing as Mail } from '@yaks/mail/handed'
import { handed as texted, handing as texting } from '@yaks/phone/handed'
import type { Handing as Texts } from '@yaks/phone/handed'
import { handed as chatted, handing as chatting } from '@yaks/chat/handed'
import type { Handing as Chats } from '@yaks/chat/handed'
import type { Options as Forms } from '@yaks/forms/graph'
import { signed } from '@yaks/graph'
import type { Chat, Chatter, Message, Sender, Texter } from '@yaks/host/senders'
import { emailOf } from '@yaks/people/row'
import type { Lent } from '@yaks/host/hired'
import { type AppAbout, copied, siteOf } from '@yaks/platform/app-letters'
import type { Posting, Subscription } from '@yaks/mail/notice-post'

type Text = Parameters<Texts['send']>[0]

/** The calls answered for each app store, named by what it says of itself. */
export type Handing = {
  send: (of: AppAbout, message: Message) => Promise<Handed>
  once: (of: AppAbout, message: Message) => ReturnType<Mail['once']>
  text: (of: AppAbout, text: Text) => ReturnType<Texts['send']>
  went: (of: AppAbout, text: Text, since: string) => ReturnType<Texts['went']>
  post: (of: AppAbout, via: string, chat: Chat) => ReturnType<Chats['post']>
  unsubscribes: (of: AppAbout, rows: Subscription[]) => Promise<string[]>
}

/** Each app store's own sender, texter and chatters, for another process to
 * call. */
export let handing = (
  { sender, texter, chatters, unsubscribes }: {
    sender: (of: AppAbout) => Sender
    texter: (of: AppAbout) => Texter
    chatters: (of: AppAbout) => Readonly<Record<string, Chatter>>
    unsubscribes: Handing['unsubscribes']
  },
): Handing => ({
  send: (of, message) => mailing(sender(of)).send(message),
  once: (of, message) => mailing(sender(of)).once(message),
  text: (of, text) => texting(texter(of)).send(text),
  went: (of, text, since) => texting(texter(of)).went(text, since),
  post: (of, via, chat) => chatting(chatters(of)).post(via, chat),
  unsubscribes,
})

/** What the worker is lent for the app store `of`, whose calls go through
 * `door`; `domain` is the platform's own. */
export let handed = (
  door: Handing,
  of: AppAbout,
  domain?: string,
): Required<Pick<Lent, 'host' | 'options'>> => {
  let notices: Posting = {
    app: of.app,
    unsubscribes: (rows) => door.unsubscribes(of, rows),
  }
  // A sign-up's letters are the app's own.
  let forms: Forms = {
    post: (rows, write) =>
      of.app ? write?.(signed(rows, { by: of.app })) : undefined,
    site: () => siteOf(of.mail),
    addressOf: emailOf,
  }
  let own: Record<string, object> = {
    '@yaks/forms': forms,
    '@yaks/mail': { domain, bcc: copied(of.bcc) },
    '@yaks/platform': { notices },
  }
  return {
    host: {
      senders: {
        worker: mailed({
          send: (message) => door.send(of, message),
          once: (message) => door.once(of, message),
        }),
      },
      texters: {
        worker: texted({
          send: (text) => door.text(of, text),
          went: (text, since) => door.went(of, text, since),
        }),
      },
      chatter: chatted({ post: (via, chat) => door.post(of, via, chat) }),
    },
    options: (plugin, said) => ({ ...said, ...own[plugin] }),
  }
}
