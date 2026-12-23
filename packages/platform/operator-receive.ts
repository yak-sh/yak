// Words given to a space's Operator, kept as an item before its conversation
// takes them in, so none are lost to a restart.
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { attachmentRows } from '@yaks/blob/attachment'
import type { Withholds } from '@yaks/model'
import { refuse } from '@yaks/tools/arguments'
import type { ReplyReference } from './entry-actions.ts'
import { arrivalOf, askedOf } from './operator-arrival.ts'
import { attachedOf, type File } from './operator-files.ts'
import { spacedAt, type Store } from './operator-root.ts'
import { replyMark } from './operator-source.ts'

/** A step of a home-page demo somebody stepped into (identity.ts
 * `steppedIn`): the demo app's published name, the step's title, the copy
 * of the app in their space, the tools the demo called that reach outside
 * the app, and whether their conversation began with the demo's lines
 * (./operator-listening.ts `begunWith`) or is one they already had. */
export type Stepped = {
  demo: string
  step: string
  app: string
  outside?: string[]
  begun: boolean
}

/** Words for the Operator: whose they are, how they came and from where. */
export type Request = {
  space: string
  person: string
  channel: string
  resume?: string
  retry?: string
  address?: string
  reply_to?: string
  via?: string
  // The task a request carried on, before every person's words went to
  // their one conversation (`rootOf`); kept on old rows. On the `fixed`
  // channel, the task whose conversation a fixed bug had stopped.
  task?: string
  files?: File[]
  administrative?: boolean
  // The app whose break started the request, on the `error` channel; the
  // app open beside the chat, or the one whose page the person's note was
  // written on, on the `chat` channel; the app whose worker told it, on the
  // `app` channel (app-operator.ts); the app whose page's code sent the
  // words, on the `page` channel.
  app?: string
  threaded?: boolean
  // The address of the page the words were written on, on the `chat`
  // channel: of yaks.app, or of the app's page for its corner's note; of
  // the app's page whose code sent them, on the `page` channel.
  page?: string
  // The tab of the app beside the chat in front of the person, on the
  // `chat` channel (operator-view.ts `paneOf`).
  pane?: string
  // The time zone of the browser the words were written in, on the `chat`
  // channel: the person's clock for the turn that answers them, before the
  // directory has kept it (located.ts `connected`).
  zone?: string
  // What the app's page said beside the words, on the `chat` channel for
  // its corner's note and on the `page` channel: the passage, the release.
  context?: Record<string, unknown>
  // On the `page` channel, what the person who last put the app live is
  // called: whose code chose the words.
  author?: string
  // Asked for on the New app screen, on the `chat` channel: its words are a
  // request for a new app (operator-view.ts `NEW_APP`).
  new_app?: boolean
  // Begun from a box given the web address of a site, on the `chat`
  // channel: its words carry what to do with it (newcomer.ts `REBUILDING`).
  rebuild?: boolean
  // From a step of a home-page demo, on the `chat` channel: the conversation
  // holds the demo's lines through it where it began with them (`begun`),
  // and either way the space a copy of its app (walkthrough.ts `STEPPING`).
  stepped?: Stepped
  // In a group text, everyone else in it besides its sender (`address`) and
  // the number it reached (`reply_to`), who all read the answer; `person`
  // is the guest who stands for the group, whose one conversation is the
  // group's (operator-texts.ts `textedOperator`).
  group?: string[]
  // In a group text, those in `group` the number it reached may not text:
  // they have not agreed to its texts or replied STOP to it (operator-signup.ts
  // `unagreed`). While any are, the answer goes to its sender alone.
  withheld?: string[]
  // In a group text or a shared chat or voice room, the speaker whose words
  // these are. `person` holds the conversation and routes the answer.
  writer?: string
  // In a group text, whether the words named the Operator (@yaks/session/turn
  // `named`).
  addressed?: boolean
  // Sent to sign up (inbox.ts `signingUp`, operator-texts.ts `arrived`): their
  // first words to yaks.app, unless they had signed up before.
  signup?: boolean
  // The model that answers it, where not the Operator's own (a call's,
  // speech.ts `setupOf`).
  model?: string
  provider?: string
  // What in their Updates the words answer, on the `update` channel
  // (@yaks/platform/operator-updates); the wake-up that fired, on the `wake` channel;
  // the letter or text of the Operator's that they reply to, on the `letter`
  // and `texted` channels; that reply, on the `escalated` channel; the eid
  // on their machine of what it told of, on the `machine` channel; the
  // conversation a fixed bug had stopped, on the `fixed` channel; the
  // conversation the note wakes, on the `thread` channel; the line where the
  // call began, on the `notes` channel.
  about?: string
  // The conversation whose words they are, on the `escalated` channel: the
  // one with the reply's writer, which raised them (operator-escalate.ts);
  // on the `thread` channel, the session that sent the note.
  from?: string
  // On the `thread` channel, the role in the space of the person whose
  // thread sent the note; absent for one who is not a member.
  role?: string
  // On the `escalated` channel, the escalation these words are one copy of,
  // raised with each person who may answer it (operator-escalate.ts), and
  // what the person answered it with in their Updates, in their own words.
  raised?: string
  answer?: string
  from_space?: string
  // The call whose talking model asked, in its words for the caller rather
  // than the caller's own (operator-calls.ts `talking`).
  call?: string
  // On the `voice` channel, that the carriers vouched the caller holds the
  // number they called from (operator-calls.ts `Ticket`).
  attested?: boolean
  // On a chat platform, that the writer's account there is linked to a
  // person here (chat.ts `linked`), not a guest's (`guestOf`).
  linked?: boolean
}

/** Save words as an item for the `operator_arrive` effect to give to their
 * conversation (./operator-arrival.ts). The same `id` again saves
 * nothing. */
export let receive = async (
  store: Store,
  request: Request,
  text: string,
  options: {
    id?: string
    replyTo?: ReplyReference
    mail?: Comp
    title?: string
    also?: Bundle[]
    // Rows born with the request, left alone when the request is sent again.
    first?: Bundle[]
    // Words that may be someone else's, as a wake's set in a steered turn
    // (operator-schedules.ts): they steer the turn they start.
    heard?: boolean
    // The outputs whoever asked for the work withholds, kept on the request.
    withholds?: Withholds
  } = {},
): Promise<string> => {
  let id = options.id ?? crypto.randomUUID()
  let [existing] = await store.g.get([id])
  if (askedOf(existing)) {
    if (options.also?.length) await store.g.apply(options.also)
    return id
  }
  if (!text.trim() && !request.files?.length) {
    throw refuse('arguments', 'Say what you want done or attach a document.')
  }
  spacedAt(store, request.space)
  try {
    await store.g.apply([
      {
        entity: { eid: id },
        ...arrivalOf(request),
        ...replyMark(options.replyTo),
        doc: {
          title: options.title ?? text.split('\n')[0].slice(0, 160),
          body: text,
        },
        ...(options.mail ? { mail: options.mail } : {}),
        ...options.heard ? { heard: {} } : {},
        ...options.withholds ? { withholds: options.withholds } : {},
        ...options.first
          ? { $was: { operator_arrival: { channel: null } } }
          : {},
      },
      ...attachmentRows(id, (request.files ?? []).map(attachedOf)),
      ...options.also ?? [],
      ...options.first ?? [],
    ], { trusted: true })
  } catch (error) {
    if (
      !(options.first && error instanceof Stale && error.eid == id &&
        error.comp == 'operator_arrival')
    ) throw error
  }
  return id
}
