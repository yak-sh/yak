/** The portable mail sender capability: a composed message and its receipt.
 * Hosts own sender construction, credentials, metering and lifetime. */

import type { Bundle, Graph } from '@yaks/graph'

/** Another graph's correspondence, discovered by address or phone number. */
export type Correspondence = (
  addresses: string[],
) => Promise<{
  handles: string[]
  sources: (Pick<Graph, 'read'> & {
    /** which store it is, where a reader opens a message by naming it */
    name?: string
    /** the whole messages, from a source that already picked them */
    messages?: () => Promise<Bundle[]>
  })[]
}>

/** One message, composed and ready to leave. */
export type Message = {
  /** the caller's letter UUID, for asynchronous delivery receipts */
  id?: string
  /** names this handover: a sender that is {@link Sender.once} delivers what
   * it is handed under one key a single time */
  key?: string
  /** the address it is from */
  from: string
  /** a connection the host selected for this letter */
  connection?: string
  /** the name it is from, as the reader's mail shows it beside the address */
  name?: string
  /** the address it is going to */
  to: string | string[]
  /** the address copied on it, who sees it and its replies */
  cc?: string
  /** the addresses sent a copy no other reader sees */
  bcc?: string[]
  /** the subject line */
  subject: string
  /** the body as plain text */
  text: string
  /** the same body as HTML */
  html: string
  /** an automated reply, marked so mail clients can avoid answering it */
  automatic?: boolean
  /** the Message-ID it answers, unbracketed, when it answers one */
  replyTo?: string
  /** the address replies go to, when different from the sender */
  replyAddress?: string
  /** the files it carries, held whole */
  attachments?: MailSource[]
  /** HTTPS URL to unsubscribe this recipient with one click (RFC 8058) */
  unsubscribe?: string
}

let bracketed = (value: string) => `<${value.replace(/[\r\n]+/g, ' ').trim()}>`

/** Extra headers for threading, automatic replies and list subscriptions. */
export let mailHeaders = (m: Message): Record<string, string> | undefined => {
  let headers: Record<string, string> = {}
  if (m.replyTo) {
    headers['In-Reply-To'] = headers.References = bracketed(m.replyTo)
  }
  if (m.automatic) headers['Auto-Submitted'] = 'auto-replied'
  if (m.unsubscribe) {
    headers['List-Unsubscribe'] = bracketed(m.unsubscribe)
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
  }
  return Object.keys(headers).length ? headers : undefined
}

/** What a sender reports about a message it accepted. */
export type Receipt = {
  /** the Message-ID the sender gave the letter, unbracketed, if any */
  id?: string
  /** the provider took the letter, and says later, in a {@link Notice},
   * whether the other side did */
  pending?: boolean
}

/** What a provider said later of a letter it took: its Message-ID, and what
 * became of it at one reader's mail server. */
export type Delivery = {
  /** the caller's letter UUID */
  letter: string
  /** the RFC Message-ID, unbracketed; a letter never sent has none */
  id?: string
  /** the addresses it speaks of: a letter's copies are told of apart */
  to?: string[]
  /** when it happened */
  at?: string
  /** the other side took it, has not yet, never will, or its reader called it
   * spam; absent, the provider only sent it on */
  outcome?: 'delivered' | 'delayed' | 'bounced' | 'complained'
  /** why, for a delay or a bounce, in words the letter may show */
  reason?: string
  /** the other side refused the address: nothing of ours failed */
  refused?: boolean
}

/** A sender resolves when the message is away and rejects when it is not.
 * The rejection's message is what lands in `bounced.reason`, unless it is
 * {@link Unsent}: then the letter is tried again. */
export type Sender = {
  send: (message: Message) => Promise<Receipt>
  /** Whether this message, handed over again under the same `key` within a
   * day, is delivered once. Absent, a second handover may deliver it twice. */
  once?: (message: Message) => boolean | Promise<boolean>
  /** Why it cannot send yet, such as a credential not set; asked before each
   * letter, so the letter waits instead. Absent or empty, it can send. */
  waiting?: () => string | undefined
}

/** A sender, or why one cannot be built from its options yet. */
export type Built = { sender?: Sender; waiting?: string }

/** A {@link Sender} built again from `build` at every use, so options read
 * then, such as a secret set after start-up, take effect at once. Until it
 * builds, it is {@link Sender.waiting} and a letter handed to it is
 * {@link Unsent}.
 *
 * ```ts
 * import { afresh } from '@yaks/host/senders'
 * import { equal } from '@yaks/testing'
 *
 * let options: { token?: string } = {}
 * let sender = afresh(() =>
 *   options.token
 *     ? { sender: { send: () => Promise.resolve({ id: options.token }) } }
 *     : { waiting: 'waiting for a token' }
 * )
 * equal(sender.waiting?.(), 'waiting for a token')
 * options.token = 't'
 * equal(sender.waiting?.(), undefined)
 * ```
 */
export let afresh = (build: () => Built): Sender => ({
  send: (message) => {
    let { sender, waiting } = build()
    return sender
      ? sender.send(message)
      : Promise.reject(new AwaitingSender(waiting ?? 'waiting for a sender'))
  },
  once: async (message) => !!await build().sender?.once?.(message),
  waiting: () => build().waiting,
})

/** One text message, composed and ready to leave: the portable texter
 * capability, which @yaks/phone sends through. */
export type Text = {
  /** the number it goes to, in E.164 form */
  to: string
  /** the words */
  text: string
  /** the number it is from; absent, the texter's own */
  from?: string
  /** an RCS agent to send it as, with the text going as SMS from `from`
   * where the phone has no RCS */
  agent?: string
  /** A carrier keyword acknowledgement, returned over the line that received it. */
  confirmation?: { via?: string }
  /** everyone else in the group text it answers, who get it too, as one
   * group message: given only to a texter whose provider hears group texts */
  group?: string[]
  /** what follows the words where a texter cuts them to fit, such as a link
   * to the whole; a text that goes whole goes without it */
  more?: string
}

/** What a texter reports about a text it accepted. */
export type TextReceipt = {
  /** The transport that accepted it; an opaque provider name. */
  via?: string
  /** the provider's id for the message, which its outcome names */
  id?: string
  /** the number it left from, when the texter chose it */
  from?: string
  /** the words that went, when the texter cut them to fit */
  sent?: string
}

/** A texter resolves when the text is accepted and rejects when it is not,
 * as a {@link Sender} does for a letter. */
export type Texter = {
  send: (text: Text) => Promise<TextReceipt>
  /** Whether it would cut this text's words to fit. Absent, it sends every
   * text whole. */
  cuts?: (text: Text) => boolean
  /** Whether a text handed over at `since` (an ISO time) that ended
   * {@link Unsure} went, as the provider lists what it sent: its receipt,
   * or null while it lists none. Rejects when the provider cannot say yet.
   * Absent, an unsure text can never be found, and fails. */
  went?: (text: Text, since: string) => Promise<TextReceipt | null>
  /** Why it cannot send yet, such as a credential not set; asked before each
   * text, so the text waits instead. Absent or empty, it can send. */
  waiting?: () => string | undefined
}

/** One message to post in a room of a chat platform (@yaks/chat), by the
 * bot of a connection: the portable chatter capability. */
export type Chat = {
  /** the connection whose bot speaks it, absent for the host's own bot in a DM */
  connection?: string
  /** the platform's id for the room */
  room: string
  /** the words */
  text: string
  /** the platform's id for the message it answers */
  reply_to?: string
  /** the platform's id for the first message of the thread, where required */
  thread?: string
  /** the platform's id for the one account it names, which alone is
   * pinged */
  ping?: string
  /** the buttons posted with it */
  controls?: Control[]
}

/** A button posted with a chat message: its label, and the id a press of it
 * names (@yaks/chat `Press`). */
export type Control = { id: string; label: string }

/** A chatter posts a message for one chat platform, resolving with the
 * platform's id for it and rejecting as a {@link Texter} does. Which bot's
 * credential posts it is the host's to know from the connection. */
export type Chatter = {
  post: (chat: Chat) => Promise<{ id?: string }>
  /** Show a room that the connection's bot is working on an answer, where
   * its platform can: a show lasts `every` milliseconds (@yaks/chat
   * `showing`). */
  working?: {
    every: number
    show: (at: Pick<Chat, 'connection' | 'room'>) => Promise<void>
  }
  /** Why it cannot post yet; absent or empty, it can. */
  waiting?: () => string | undefined
}

/** A rejection that knows the message never left: the connection was never
 * made, or the provider refused to take it yet. Sending is at most once, so
 * only this rejection lets a letter be handed over again, no sooner than
 * `retry.after` milliseconds; any other rejection is a bounce. */
export class Unsent extends Error {
  retry: { after: number }
  /** What the provider said, for the log: a person reads the message. */
  detail?: string
  constructor(
    message: string,
    after = 1000,
    detail?: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'Unsent'
    this.retry = { after }
    this.detail = detail
  }
}

/** The sender needs a credential or connection before it can try. The
 * delivery stays queued without spending an attempt while it waits. */
export class AwaitingSender extends Unsent {
  constructor(message: string, after: number = 60_000, detail?: string) {
    super(message, after, detail)
    this.name = 'AwaitingSender'
  }
}

/** A rejection that does not know whether the text left: the provider may
 * have taken it before its answer was lost, as a call that timed out may
 * have. Sending is at most once, so it is never handed over again; whether
 * it went is asked of {@link Texter.went} later, no sooner than
 * `retry.after` milliseconds. */
export class Unsure extends Error {
  retry: { after: number }
  constructor(message: string, after = 60_000, options?: ErrorOptions) {
    super(message, options)
    this.name = 'Unsure'
    this.retry = { after }
  }
}

/** A rejection that knows the letter as written can never go: its provider
 * refused an address on it, such as one at a domain that takes no mail. The
 * letter bounces with this message as its reason, and a person reads that, so
 * the message says what happened in plain words. The provider's own words go
 * in `detail`, for the log only. The bounce is the letter's outcome, answered
 * on the letter: the writer's input, not a failure of the sender. Any other
 * rejection that is not {@link Unsent} is both. */
export class Undeliverable extends Error {
  /** what the provider said, for the log: never shown to a person */
  detail?: string
  constructor(message: string, detail?: string) {
    super(message)
    this.name = 'Undeliverable'
    this.detail = detail
  }
}

/** A file with its bytes: one a letter carries, or an original part of a
 * delivery, retained without interpreting its bytes. */
export type MailSource = {
  name: string
  type: string
  bytes: Uint8Array<ArrayBuffer>
}

/** An incoming letter at the portable mail boundary. Authentication is a
 * provider's verdict, never inferred from a stranger's supplied headers. */
export type Incoming = {
  /** the name in the message's From header, if any */
  name?: string
  from: string
  to: string
  headers: {
    get(name: string): string | null
    entries?(): IterableIterator<[string, string]>
  }
  text: string
  html?: string
  /** the receiving server's DKIM verdict; unset where nobody checked */
  verified?: boolean
  /** the receiving server's DMARC pass, aligned with the From domain: that
   * domain vouches its author wrote the letter */
  vouched?: boolean
  attachments: MailSource[]
  /** Original MIME or provider responses, before decoding or selecting fields. */
  sources?: MailSource[]
}

/** A provider's signed word on a letter it carried: the receipt @yaks/mail's
 * `receipted` applies, if it names one, and the tags the letter was sent
 * with, which say whose letter it was. Or the letters it received, for a
 * provider that takes mail in by webhook. */
export type Notice = {
  receipt?: Delivery
  tags?: Record<string, string>
  /** the letters it received, one for each recipient, read in full */
  letters?: Incoming[]
  /** An authenticated arrival that still needs to be retrieved. */
  pending?: string
}

/** Reads one request a provider posted about the letters it carried. A
 * request the provider did not sign rejects as {@link Unsigned}. */
export type Notices = (request: Request) => Promise<Notice>

/** A request that does not carry its provider's signature: the caller is
 * refused, never retried. */
export class Unsigned extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Unsigned'
  }
}

/** Reads one letter a runtime handed its host, in the runtime's own shape,
 * as an {@link Incoming}. Only the provider knows that shape. */
export type Arrival = (message: unknown) => Promise<Incoming>

/** A DNS record a mail domain needs, and whether its provider has seen it. */
export type DomainRecord = {
  /** `MX`, `TXT` or `CNAME` */
  type: string
  /** the name it is written at, fully qualified */
  name: string
  /** what it holds */
  value: string
  /** an MX record's priority */
  priority?: number
  /** whether the provider has found it in DNS as given */
  arrived: boolean
}

/** Which ways a mail domain is used. One left out is on. */
export type MailUses = { sends?: boolean; receives?: boolean }

/** Whether two say the same uses, one left out being on. */
export let sameUses = (a: MailUses = {}, b: MailUses = {}): boolean =>
  (a.sends ?? true) == (b.sends ?? true) &&
  (a.receives ?? true) == (b.receives ?? true)

/** A domain a provider sends or receives mail at, and the records that needs.
 * `uses` is left out where it does both. */
export type MailDomain = {
  name: string
  records: DomainRecord[]
  uses?: MailUses
}

/** Whether letters can leave a mail domain: it sends, and each record that
 * takes has arrived. The MX at the domain itself only brings mail in, so a
 * domain still waiting on that one goes on sending. */
export let sendingReady = ({ name, records, uses }: MailDomain): boolean => {
  let needed = records.filter((r) => r.type != 'MX' || r.name != name)
  return uses?.sends !== false && needed.length > 0 &&
    needed.every((r) => r.arrived)
}

/** A mail domain's setup or read whose provider has not answered yet: its
 * message says what it waits for, and asking again later finds the answer. */
export class MailPending extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MailPending'
  }
}

/** A provider's mail domains, each named by its domain name: the provider's
 * own ids for them stay with the provider. Every verb rejects when the
 * provider refuses it, its message naming no secret. */
export type MailDomains = {
  /** Set a domain up for exactly `uses`, both where none are given, or answer
   * it as it is when it already is. One use at least is on: a domain with
   * neither is removed. */
  setup: (name: string, uses?: MailUses) => Promise<MailDomain>
  /** The domain's records as they stand, or none when it is not set up. A
   * read asks the provider to look again for any record not yet arrived.
   * `uses` are the ones it was set up for. */
  read: (name: string, uses?: MailUses) => Promise<MailDomain | undefined>
  /** Whether a mail server is this provider's, so an MX naming it takes mail
   * for nobody else. */
  serves?: (server: string) => boolean
  /** Remove the domain; removing one not set up does nothing. */
  remove: (name: string) => Promise<void>
  /** Why it cannot reach the provider yet, such as a credential not set.
   * Absent or empty, it can. */
  waiting?: () => string | undefined
}
