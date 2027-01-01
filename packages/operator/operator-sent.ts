// Before the Operator writes to someone, it reads what they were sent: the
// rows of its store @yaks/mail/sent reads, letters and texts, from people,
// agents and the Operator's own notices alike, with their replies. A send tool's
// first call answers with that history and its draft and sends nothing; the
// call that hands back the history's `seen` mark sends. A turn answering
// someone by text or email reads it before their words.

import {
  type Bundle,
  type Comp,
  derivedEid,
  type Graph,
  mint,
} from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { deliveryProgress, withdraw } from '@yaks/mail/delivery'
import type { Tool, ToolContext } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import { short } from '@yaks/id'
import { lineSender } from '@yaks/phone/number-door'
import { line as q } from '@yaks/query'
import {
  type History,
  review,
  seen,
  sentTo,
  type Source,
  told,
  when,
} from '@yaks/mail/sent'
import { alertsTo } from '@yaks/notify/sent'
import type { Directory } from '@yaks/platform/directory-client'
import type { OperatorStore } from './operator-store.ts'

let id = (b: Bundle) => short(b.entity.eid)

export { SEEN } from '@yaks/mail/sent'

/** Everything the Operator's store holds that the person `handles` name was
 * sent, and their replies, oldest first (@yaks/mail/sent). */
export let heardBy = async (
  store: OperatorStore,
  handles: string[],
  person?: string,
): Promise<History> => {
  let extra = person ? await store.sentSources?.(person, handles) : undefined
  let named = extra?.handles ?? handles
  let alerts: Source = {
    read: () => [],
    messages: () => alertsTo((q) => store.g.read(q), named),
  }
  let history = await sentTo(
    [store.g, ...extra?.sources ?? [], alerts],
    named,
  )
  return { ...history, rows: await theirsOf(store, history) }
}

// A number changes hands: of the texts with one, only those since whoever
// wears it now took it are theirs.
let theirsOf = async (
  store: OperatorStore,
  { rows, reach }: History,
): Promise<Bundle[]> => {
  let numbers = [...reach.at].flatMap(([c, at]) =>
    c.message == 'text' ? at : []
  )
  let since = new Map(
    await Promise.all(
      numbers.map(async (n) => [n, await store.numberSince?.(n)] as const),
    ),
  )
  return rows.filter((b) => {
    let text = b.text as Comp | undefined
    return ![text?.from, text?.to].some((n) =>
      when(b) < (since.get(String(n)) ?? '')
    )
  })
}

/** Before a send tool sends: the person's history and the draft, unless the
 * call hands back that history's `seen` mark (or there is none). */
export let unread = async (
  store: OperatorStore,
  handles: string[],
  said: unknown,
  draft: string,
  person?: string,
): Promise<string | undefined> => {
  let history = await heardBy(store, handles, person)
  return seen(history, said) ? undefined : review(history, draft, id)
}

/** The same for what tells the person the Operator works for, a notification
 * or a question, whichever way it reaches them. */
export let untold = async (
  store: OperatorStore,
  { dir, person, privateHistory }: {
    dir: Pick<Directory, 'known' | 'texting'>
    person: string
    /** Unverified turns cannot read private correspondence. */
    privateHistory?: boolean
  },
  said: unknown,
  draft: string,
): Promise<string | undefined> => {
  let [me, texting] = await Promise.all([
    dir.known(person),
    dir.texting(person),
  ])
  return unread(
    store,
    [person, me?.email ?? '', texting?.number ?? ''],
    said,
    draft,
    privateHistory === false ? undefined : person,
  )
}

// A turn answering someone by text or email reads first what they were sent
// and said back, so its answer is written knowing it.
export let heardFirst = async (
  store: OperatorStore,
  handles: string[],
  person?: string,
): Promise<string> => {
  let history = await heardBy(store, handles, person)
  return history.rows.length
    ? `Before you answer: everything this person was sent in the last week (or their last 10 messages), with their replies, oldest first. Do not repeat what they already have.\n\n${
      told(history, id)
    }\n\n`
    : ''
}

/** Whether a text of the Operator's store already reached `number`. Only its
 * first text there is signed: after it, the person knows who is texting
 * and need not be told again. */
export let introduced = async (g: Source, number: string): Promise<boolean> =>
  (await g.read(q`.text.to=${number}&.delivered .limit=1`)).length > 0

/** `words`, then whatever ends them (a sign-off, a disclosure), each set off
 * on its own; none, and the words alone. */
export let ended = (words: string, ...ends: (string | false)[]): string =>
  [words, ends.filter(Boolean).join('\n')].filter(Boolean).join('\n\n')

/** Check a pending text against the current account and sending number,
 * including a number the space leases directly. */
export let senderFor = (
  row: Bundle,
): {
  matches: (account: string) => boolean
  assigned: (line?: { number?: string; via: string }) => boolean
  enabled: (line: { number: string; outbound?: boolean }) => boolean
} => {
  let { from, to, via } = row.text as { from: string; to: string; via: string }
  let recipient = (row.deliver as Comp).to
  return {
    matches: (account: string) => recipient == lineSender(account, from, to),
    assigned: (line?: { number?: string; via: string }) =>
      line?.number == from && line?.via == via,
    enabled: (line: { number: string; outbound?: boolean }) =>
      line.outbound === true && line.number == from,
  }
}

// Texts from a connected account belong to its writer. A text to the
// Operator's own member is theirs through deliver.to.
let stored = async (g: Graph, person: string, eid: string) => {
  let [row] = await g.get([eid])
  if (!row?.text || !row.deliver) return
  let author = (row.text as Comp).for ?? (row.deliver as Comp).to
  return author == person ? row : undefined
}

/** How many days the link to the whole of a text that went cut to fit stays
 * open after the text was sent. Then the link says it has expired. */
export let WHOLE_DAYS = 30

/** Whether the link to a text's whole, sent at `sent` (ISO), has closed by
 * `now` (epoch ms).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { WHOLE_DAYS, wholeExpired } from '@yaks/operator/operator-sent'
 * let sent = '2026-12-01T12:00:00.000Z'
 * let closes = Date.parse(sent) + WHOLE_DAYS * 24 * 60 * 60_000
 * equal(wholeExpired(sent, closes - 1), false)
 * equal(wholeExpired(sent, closes), true)
 * ```
 */
export let wholeExpired = (sent: string, now: number): boolean =>
  now >= Date.parse(sent) + WHOLE_DAYS * 24 * 60 * 60_000

// What a send's result says of a text too long to go whole (`text.cut`), and
// how long the link to the whole stays open.
let CUT = 'Too long for one text: it goes cut to fit, and ends with a link ' +
  `to the whole, which stays open for ${WHOLE_DAYS} days after it is sent.`

let receipt = (row: Bundle) => {
  let { to, from } = row.text as Comp
  let id = row.entity.eid
  return JSON.stringify({
    id,
    to,
    ...(row.text as Comp).cut ? { cut: CUT } : {},
    ...(row.text as Comp).for ? { from } : {},
    delivery: deliveryProgress(row, 'the texting service'),
    ...(row.deliver as Comp).withdrawn ? { draft: row.doc } : {},
  })
}

/** A tool replay picks up the same text even when a worker died before
 * recording the result. Concurrent submissions cannot rewrite its contents. */
export let textOutbox = (
  g: Graph,
  person: string,
  tool: 'text_send' | 'phone_send',
  context?: ToolContext,
): {
  recover: () => Promise<string | undefined>
  queue: (
    body: string,
    to: string,
    line?: { from: string; via: string; recipient: string },
    cut?: boolean,
  ) => Promise<string>
} => {
  let eid = context ? derivedEid(`${tool}|${context.call.entity.eid}`) : mint()
  let recover = async () => {
    let row = context && await stored(g, person, eid)
    return row && receipt(row)
  }
  return {
    recover,
    queue: async (
      body: string,
      to: string,
      line?: { from: string; via: string; recipient: string },
      cut?: boolean,
    ) => {
      let row: Bundle = {
        entity: { eid },
        doc: { body },
        text: {
          to,
          at: new Date().toISOString(),
          ...line ? { from: line.from, via: line.via, for: person } : {},
          ...cut ? { cut } : {},
        },
        deliver: { to: line?.recipient ?? person },
        $was: { text: { '': null } },
      }
      try {
        await g.apply([row], { trusted: true })
      } catch (error) {
        if (error instanceof Stale && error.eid == eid) {
          let saved = await recover()
          if (saved) return saved
        }
        throw error
      }
      return receipt(row)
    },
  }
}

/** Read or withdraw a queued text without resubmitting the send. A claim
 * racing the withdrawal wins or loses on the same graph precondition. */
export let textStatus = (g: Graph, person: string): Tool => ({
  name: 'text_status',
  title: 'Check a queued text',
  step: {
    doing: 'Checking on a text…',
    done: 'Checked on a text',
    icon: 'chat',
  },
  description:
    'Check a text_send or phone_send by its returned id. If asked to unsend, pass unsend to stop a queued text and keep the draft. A text already handed to the carrier cannot be recalled.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' }, unsend: { type: 'boolean' } },
    required: ['id'],
  },
  run: async ({ id, unsend }) => {
    let read = async () => {
      let row = await stored(g, person, String(id))
      if (!row) throw refuse('missing', 'No such text in your outbox.')
      return row
    }
    let row = await read()
    let patch = unsend === true && withdraw(row)
    if (patch) {
      try {
        await g.apply([patch], { trusted: true })
      } catch (error) {
        if (!(error instanceof Stale && error.eid == id)) throw error
      }
      row = await read()
    }
    return receipt(row)
  },
})
