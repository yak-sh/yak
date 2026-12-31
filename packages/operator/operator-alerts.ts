// The Operator's `notification_send`: words for the person it works for, in
// their Updates and told to them the way they chose (@yaks/notify/alerts
// `delivered`), and its `updates_dismiss`, which archives Updates for them. Keeping the notification and saying how it reaches them is
// the host's (`Notifying`), so nothing here names a store.
import { mentions, parse } from '@yaks/markdown/structural'
import { appLink } from '@yaks/dashboard/app-link'
import type { Tool } from '@yaks/session'
import { SEEN } from './operator-sent.ts'
import { CallError } from '@yaks/tools/errors'

/** What a notification says: its words, its subject line, what it is
 * about, and the session and call it was written in. */
export type Notice = {
  words: string
  subject?: string
  about?: string
  via?: string
  from?: string
  /** what the notice is for: the same key is the same notice */
  key?: string
  /** the mark of the history its writer read (@yaks/mail/sent) */
  seen?: string
}

/** How a host keeps a notification for the person its Operator works for:
 * the notification's eid, and how it reaches them (a way, `updates` alone,
 * or that it waits on a contact's confirmation). Words alone are what the
 * person was already sent, for the writer to read first: nothing was kept. */
export type Notifying = (
  notice: Notice,
) => Promise<
  string | { notification: string; reaches: string; already?: true }
>

/** What a turn's `notification_send` is for, when not the person the Operator
 * works for: an app being repaired, which the notice is about, or whoever is
 * talking in an app's own chat, member of the space or not. */
export type NotifyingFor = { repair: string } | 'chat'

let APP_CHAT =
  'Tell the person you are talking with in this chat that their answer is ready. Your reply stays in the chat and alerts nobody, so use this when they ask to be told or notified, or may have left before you finish. They need no role in the space to get it. One line in your own voice saying what happened. It reaches them the way they chose to be alerted, and leads back to this app and chat; while they are still looking at the chat, nothing is sent.'

/** The `notification_send` tool, kept by `notify`. */
export let notificationSend = (
  notify: Notifying,
  only?: NotifyingFor,
): Tool => ({
  name: 'notification_send',
  title: 'Notify them',
  step: {
    doing: 'Sending you a notification…',
    done: 'Sent you a notification',
    icon: 'send',
  },
  description:
    (only == 'chat'
      ? APP_CHAT
      : only
      ? 'Use once only if you need the person to act to finish the repair. Ask for that action in one plain sentence. Leave code, diagnostics and progress reports in your private work. This reaches their Updates and their chosen alert channel.'
      : 'Tell the person you work for something when they are not in this conversation: when work they are waiting on finishes, or when they asked to be told. Nothing else you do outside a conversation with them reaches them; your last words in a run stay in its chat. A notice is shown alone on their Updates page, read later by someone who has not seen this conversation and may not be a programmer: one line saying what happened, with a link to the thing itself (the page, the app, the preview), never a report of your work, which stays in this chat it links to. No file names, tool names, ids or error messages. An ask is never a notice: a choice between things, or something only they can give or settle, is a decision_new of its own, one per ask. Write as yourself, in the first person (“I finished your [recipe page](…)”). It reaches them the way they chose to be alerted on the Operator page: a notification on the browsers they allowed, a text, an email, or Updates alone; a reply to a text or an email reaches you here. Answers with how it reaches them. A text is paid from the space’s budget, an email counts against its mail.') +
    ' Start with the news or the action they need. Leave the greeting and the recipient’s name out of both the subject and the message.',
  parameters: {
    type: 'object',
    properties: {
      subject: {
        type: 'string',
        description: only && only != 'chat'
          ? 'Name the app that needs their help.'
          : 'One line naming the app and what happened, in plain words, as "Recipe box: the print button works again".',
      },
      text: {
        type: 'string',
        description: only && only != 'chat'
          ? 'What they need to do, in one sentence.'
          : 'One plain line to them in your own voice, standing on its own, with a Markdown link to the thing it tells of: "Your [recipe page](…) prints again."',
      },
      seen: SEEN,
      ...only ? {} : {
        key: {
          type: 'string',
          description:
            'Name what this notice is for, such as the eid of the feedback row it tells of. A second notice with the same key is not sent again; the answer says it was already sent. Give one whenever a watch or schedule may reach the same thing twice.',
        },
        about: {
          type: 'string',
          description: 'The eid of the app or task it is about, if one.',
        },
      },
    },
    required: ['subject', 'text'],
  },
  run: async (args, context) => {
    let words = String(args.text ?? '').trim()
    let subject = String(args.subject ?? '').trim()
    let about = only && only != 'chat' ? only.repair : args.about
    let key = String(args.key ?? '').trim()
    if (!words) throw new CallError('arguments', 'Say what to tell them.')
    let kept = await notify({
      words,
      ...subject ? { subject } : {},
      ...about ? { about: String(about) } : {},
      ...key ? { key } : {},
      ...context?.session ? { via: context.session } : {},
      ...context?.call ? { from: context.call.entity.eid } : {},
      ...args.seen ? { seen: String(args.seen) } : {},
    })
    return typeof kept == 'string' ? kept : JSON.stringify(kept)
  },
})

/** How a host dismisses Updates of the person its Operator works for: the
 * ones it archived for them, and the ones it left with why. */
export type Dismissing = (
  eids: string[],
) => Promise<{ dismissed: string[]; left: { update: string; why: string }[] }>

/** The `updates_dismiss` tool, kept by `dismiss`. */
export let updatesDismiss = (dismiss: Dismissing): Tool => ({
  name: 'updates_dismiss',
  title: 'Dismiss their Updates',
  step: {
    doing: 'Tidying your Updates…',
    done: 'Tidied your Updates',
    icon: 'edit',
  },
  description:
    'Dismiss Updates of the person you work for, by the ids updates_list gives: what is stale, what they have already seen in chat, and what does not matter to them. A dismissed Update leaves their Updates and stays in their archive and in search, where they can still read it. A question that waits on them is left: it leaves when they answer it. Answers with what was dismissed and what was left.',
  parameters: {
    type: 'object',
    properties: {
      updates: {
        type: 'array',
        items: { type: 'string' },
        description: 'The ids of the Updates to dismiss.',
      },
    },
    required: ['updates'],
  },
  run: async (args) => {
    let eids = Array.isArray(args.updates)
      ? args.updates.filter((e): e is string => typeof e == 'string')
      : []
    if (!eids.length) {
      throw new CallError('arguments', 'Name the Updates to dismiss.')
    }
    return JSON.stringify(await dismiss([...new Set(eids)]))
  },
})

/** A customer outside the space answers on the page the question links
 * to. Only the asking app's own pages can be alert destinations. */
export let answerPage = (
  root: string,
  question: string,
): string | undefined => {
  for (let ref of mentions(parse(question))) {
    if (ref.kind != 'link' || !ref.href.startsWith(root)) continue
    let page = appLink(root, ref.href.slice(root.length))
    if (page) return page
  }
}
