// Before the Operator writes to someone, it reads what they were sent: the
// rows of its store @yaks/mail/sent reads, letters and texts, from people,
// agents and the Operator's own notices alike, with their replies. A send tool's
// first call answers with that history and its draft and sends nothing; the
// call that hands back the history's `seen` mark sends. A turn answering
// someone by text or email reads it before their words.

import type { Bundle } from '@yaks/graph'
import { short } from '@yaks/id'
import { line as q } from '@yaks/query'
import {
  type History,
  review,
  seen,
  sentTo,
  type Source,
  told,
} from '@yaks/mail/sent'
import type { OperatorStore } from './operator-store.ts'

let id = (b: Bundle) => short(b.entity.eid)

/** What a send tool's `seen` parameter says (@yaks/mail/sent). */
export let SEEN = {
  type: 'string',
  description:
    'Leave it out at first: the first call returns everything this person was sent in the last week (or their last 10 messages), on every channel, with their replies, and sends nothing. Read it, change or drop your message if it repeats something or crowds them, then call again with the seen mark it gave.',
}

/** Everything the Operator's store holds that the person `handles` name was
 * sent, and their replies, oldest first (@yaks/mail/sent). */
export let heardBy = (
  store: OperatorStore,
  handles: string[],
): Promise<History> => sentTo(store.g, handles)

/** Before a send tool sends: the person's history and the draft, unless the
 * call hands back that history's `seen` mark (or there is none). */
export let unread = async (
  store: OperatorStore,
  handles: string[],
  said: unknown,
  draft: string,
): Promise<string | undefined> => {
  let history = await heardBy(store, handles)
  return seen(history, said) ? undefined : review(history, draft, id)
}

// A turn answering someone by text or email reads first what they were sent
// and said back, so its answer is written knowing it.
export let heardFirst = async (store: OperatorStore, handles: string[]) => {
  let history = await heardBy(store, handles)
  return history.rows.length
    ? `Before you answer: everything this person was sent in the last week (or their last 10 messages), with their replies, oldest first. Do not repeat what they already have.\n\n${
      told(history, id)
    }\n\n`
    : ''
}

/** Whether a text of the Operator's store already reached `number`. Only its
 * first text there is signed: after it, the person knows who is texting
 * ("no need to say 'Ayla, yaks.app' as I have already saved that information
 * into my phone"). */
export let introduced = async (g: Source, number: string) =>
  (await g.read(q`.text.to=${number}&.delivered .limit=1`)).length > 0

/** `words`, then whatever ends them (a sign-off, a disclosure), each set off
 * on its own; none, and the words alone. */
export let ended = (words: string, ...ends: (string | false)[]) =>
  [words, ends.filter(Boolean).join('\n')].filter(Boolean).join('\n\n')
