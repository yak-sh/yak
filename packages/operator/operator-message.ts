/**
 * A message the person sends a space's Operator, or the agent on their own
 * machine, as a write to their page graph: one `operatorMessage{…}` row under
 * the request's id. The graph's outbox (@yaks/sync) keeps it, sends it in turn
 * and again until it is taken, and holds one that is refused with its reason.
 * No store holds the row: `messageFetch` posts it, with its files, to the
 * space's chat page, which takes the same request once however often it is
 * sent. What still waits is the outbox's own list (`messagesIn`).
 *
 * @module
 */
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import type { Fetch, Pending } from '@yaks/sync'
import { TAB_PERSON } from '@yaks/platform/names'
import { unsaid } from '@yaks/session/conversation-data'
import { inputOf } from '@yaks/session/input-id'
import type { VocabDoc } from '@yaks/vocab'
import type { Kept } from './operator-conversation.ts'
import type { Lines } from './operator-draw.ts'
import operatorMessageJson from './vocab/operator-message.vocab.json' with {
  type: 'json',
}

export let operatorMessageWords: VocabDoc = operatorMessageJson as VocabDoc

/** A file going with a message: where the device keeps it until the message
 * is taken, and its name and type as the Operator is told them. */
export type Carried = {
  uri: string
  name: string
  type: string
  size?: number
}

/** One message, under the id of its request. */
export type Message = {
  request: string
  space: string
  to: 'operator' | 'machine'
  say: string
  files: Carried[]
}

/** One not taken yet: when it was sent, and why it was refused, if it was. */
export type Unsent = Message & { at: number; refused?: string }

let KEY = 'outbox:message:'

/** The name the outbox keeps the message `request` under. */
export let messageKey = (request: string): string => KEY + request

/** The write that sends a message.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let message = { request: 'r1', space: 'ada', to: 'operator' as const, say: 'Hello', files: [] }
 * equal(messageOf(messageWrite(message)), message)
 * equal(messageOf([{ entity: { eid: 'd1' }, draft: {} }]), undefined)
 * ```
 */
export let messageWrite = ({ request, ...message }: Message): Bundle[] => [
  { entity: { eid: request }, operatorMessage: message },
]

/** The message `bundles` send, or undefined for another write. */
export let messageOf = ([row]: Bundle[]): Message | undefined => {
  if (!row?.operatorMessage) return
  let { files = [], ...message } = row.operatorMessage as
    & Omit<Message, 'request' | 'files'>
    & Partial<Pick<Message, 'files'>>
  return { request: row.entity.eid, ...message, files }
}

/** The messages among the writes an outbox holds, oldest first. */
export let unsentIn = (held: Pending<Bundle[]>[]): Unsent[] =>
  held.flatMap(({ sent, at = 0, refusal }) => {
    let message = messageOf(sent)
    return message
      ? [{ ...message, at, ...refusal ? { refused: refusal.message } : {} }]
      : []
  }).sort((a, b) => a.at - b.at)

/** What a conversation draws of messages not taken yet: a line for each, as
 * the store's line for it will be, the entry it draws from, and its files as
 * the device keeps them. `session` is the one a machine's conversation is in,
 * which names the line of its words there. */
export let unsentLines = (
  messages: Unsent[],
  session?: string,
): {
  lines: Kept[]
  entries: Bundle[]
  files: NonNullable<Lines['files']>
} => {
  let drawn = messages.map((m) => {
    let eid = inputOf(
      m.to == 'machine' ? `${session ?? ''} ${m.request}` : m.request,
    )
    return { m, eid }
  })
  return {
    lines: drawn.map(({ eid }) => ({ id: eid, uses: [eid], mine: true })),
    entries: drawn.map(({ m, eid }) => ({
      entity: { eid },
      entry: {},
      created: { at: new Date(m.at).toISOString() },
      content: { body: m.say || unsaid(m.files) },
      intake: {
        item: m.request,
        ...m.refused
          ? {
            retry: true,
            unsent: true,
            progress: { state: 'failed', message: m.refused },
          }
          : {},
      },
    })),
    files: Object.fromEntries(
      drawn.filter(({ m }) => m.files.length).map(({ m, eid }) => [eid, {
        message: m.request,
        local: true,
        files: m.files.map(({ uri, name, type, size }) => ({
          name,
          mime: type,
          src: uri,
          ...size == null ? {} : { size },
        })),
      }]),
    ),
  }
}

/** The person's messages in the space `space`, sent through `graph`. */
export let messagesIn = (
  graph: Pick<Client, 'mutate'> & {
    wire?: Pick<
      NonNullable<Client['wire']>,
      'pending' | 'onPending' | 'retry' | 'forget'
    >
  },
  space: string,
): {
  all: () => Unsent[]
  on: (fn: () => void) => () => void
  send: (message: Omit<Message, 'space'>) => Promise<void>
  again: (request: string) => Promise<void>
  drop: (request: string) => Promise<void>
} => {
  let wire = graph.wire!
  return {
    /** those not taken yet */
    all: () => unsentIn(wire.pending()).filter((m) => m.space == space),
    on: wire.onPending,
    /** Keep and send one. It rejects only where it could not be kept: one that
     * reached nobody or was refused is among `all`. */
    send: async (message) => {
      try {
        await graph.mutate(messageWrite({ ...message, space }), {
          key: messageKey(message.request),
        })
      } catch (e) {
        if (!(e as { outcome?: string }).outcome) throw e
      }
    },
    /** Send a refused one again, as it was. */
    again: (request) => wire.retry(messageKey(request)),
    /** Take one back. */
    drop: (request) => wire.forget(messageKey(request)),
  }
}

/** The person's session ended: what they sent waits until they sign in. */
export class SignedOut extends Error {
  override name = 'SignedOut'
}

/**
 * A page graph's `fetch` that carries a message with `post`, which answers as
 * the chat page does, and any other write with `otherwise`. What the person
 * can change is refused with the Operator's reason; anything else reached
 * nobody, and the outbox sends it again. A chat page asked with no session
 * sends the post on to the sign-in page, whose answer names no request.
 */
export let messageFetch = ({ post, otherwise, taken }: {
  /** `person` is whose page graph it is, which the chat page checks against
   * the session it comes in */
  post: (message: Message, person: string) => Promise<Response>
  otherwise: Fetch
  /** hears each message taken, with the conversation it is in where that is
   * the machine's */
  taken?: (message: Message, answer: { session?: string }) => void
}): Fetch =>
async (req) => {
  if (!req.headers.get('idempotency-key')?.startsWith(KEY)) {
    return otherwise(req)
  }
  let message = messageOf(await req.json())!
  let r = await post(message, req.headers.get(TAB_PERSON) ?? '')
  let said = await r.json().catch(() => null) as
    | { request?: string; session?: string; message?: string }
    | null
  if (r.ok && (said?.request || said?.session)) {
    taken?.(message, said)
    return new Response('[]', { status: 200 })
  }
  if (r.ok || r.status == 401) {
    throw new SignedOut('Sign in again to send this.')
  }
  if (r.status >= 500 || r.status == 408 || r.status == 429) {
    throw new Error(`The Operator answered ${r.status}`)
  }
  return new Response(
    JSON.stringify({
      error: 'Refused',
      message: said?.message ?? 'The message was refused.',
    }),
    { status: 400 },
  )
}
