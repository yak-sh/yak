// Providers own their wire formats. Phone asks for a sender and normalized
// events; a provider package gives its `Provider` as data, and a plugin built
// from it (./plugin.ts) lends it under its own name.
import { ours, refusal, type Scheme } from '@yaks/hook'
import type { Arrival, Outcome, Receipt, Sender, Text } from './text.ts'
import type { Transport } from './options.ts'
import type { Caller, Line, Ring } from './call.ts'
import type { Numbers } from './numbers.ts'

/** What a provider's webhook said: a text arrived or settled, a call rang,
 * or a call ended. */
export type Heard = {
  arrival?: Arrival
  outcome?: Outcome
  ring?: Ring
  ended?: { id: string }
  /** a call `Caller.greet` picked up: it waits for `words`, or, with none,
   * has heard them and is to be hung up */
  greeting?: { id: string; words?: string }
}

/** A number an account holds, as its provider keeps its texting. */
export type Held = {
  /** in E.164 form */
  number: string
  /** whether it sends and receives texts */
  sms: boolean
  /** what the account calls it, as the person named it there */
  label?: string
  /** the URL its texts are sent to, when its callback is on */
  callback?: string
}

/** A text an account sent, as its provider lists it. */
export type Sent = {
  /** the provider's id for it, as its receipt gave it */
  id: string
  /** when it was sent, an ISO time */
  at: string
}

/** A person's own account at a provider: a {@link Sender}, the numbers it
 * holds, every text it sent since an ISO time, whoever sent it and from
 * whichever of its numbers (`sent`), and `point`, which sends a number's texts to a URL, or to none when
 * `url` is absent, and leaves every other way they reach the person as it
 * was. If `before` is given, change only a callback still at that URL. */
export type Account = Sender & {
  lines: () => Promise<Held[]>
  sent: (since: string) => Promise<Sent[]>
  point: (number: string, url?: string, before?: string) => Promise<void>
}

/** A single attempt at each carrier request, within one shared deadline. */
export type Attempt = { by: number }

/** How a person connects a number of their own through a provider: their
 * account, and the callback its texts reach a host by. */
export type Own = {
  /** the field of the person's connection each setting is read from */
  fields: Partial<Record<keyof Transport, string>>
  /** their account, opened with those settings and the methods its
   * integration lists, the only ones it asks for: it reads, texts and
   * points, and has no way to give a number back or reroute its calls */
  account: (options: Transport, attempt?: Attempt) => Account
  /** the query a callback URL asks the provider to fill in, appended to
   * the host's own address */
  callback: string
  /** what a callback said, from its query, once the host has found its own
   * secret in the URL; null when it names no text. `account` is the one
   * holding the number it reached, which it asks what the callback leaves
   * out: a text's pictures (`Sender.media`). */
  called: (
    query: URLSearchParams,
    account?: Pick<Sender, 'media'>,
  ) => Promise<Arrival | null>
  /** what a person is told, in the provider's words, when their settings
   * open no account and when none of its numbers texts */
  said: { unopened: string; untexting: string }
}

export type Provider = {
  needs?: (keyof Transport)[]
  sender: (options: Transport) => Sender
  heard?: (event: unknown) => Heard
  scheme?: Scheme
  /** a provider that takes calls: its commands, and its audio stream */
  caller?: (options: Transport) => Caller
  line?: Line
  /** the number its carriers vouched the caller holds (`Ring.attested`), of
   * a call it sent on over a SIP trunk, from that call's headers, their names
   * lower case; undefined where they did not. The headers are only as
   * trustworthy as whoever could have sent them. */
  attests?: (headers: Record<string, string>) => string | undefined
  /** a provider a person connects their own number through */
  own?: Own
  /** a provider that sells numbers: what it has on offer, buying and
   * giving one back, and their toll-free verification (./numbers.ts) */
  numbers?: (options: Transport) => Numbers
}
/** Whether a provider takes webhooks: it says how they are signed and how to
 * read one. */
export let listens = (transport?: Provider): transport is Provider & {
  scheme: Scheme
  heard: (event: unknown) => Heard
} => !!transport?.scheme && !!transport.heard

/** A provider's webhook, read once its signature checks out under `key`.
 * Otherwise it is refused with why; `ours` marks a refusal that can mean the
 * key is wrong, which the door reports. */
export let verified = async (
  transport: Provider,
  key: string,
  request: Request,
): Promise<{ heard: Heard } | { refused: string; ours: boolean }> => {
  if (!listens(transport)) throw new Error('This provider takes no webhooks')
  let body = await request.text()
  let why = await refusal(transport.scheme, key, body, request.headers)
  return why
    ? { refused: why, ours: ours(why) }
    : { heard: transport.heard(JSON.parse(body)) }
}

/** A configured provider, with a texter's outbound provenance attached. */
export let sender = (options: Transport, transport: Provider): Sender => {
  let built = transport.sender(options)
  // A number the options name is the number it sends from; otherwise the
  // provider says, where it can.
  let from = options.number
  let own = from ? () => Promise.resolve(from) : built.from
  let by = (text: Text) => text.from ?? from
  let as = (text: Text): Text => {
    let at = by(text)
    return { ...text, ...(at ? { from: at } : {}) }
  }
  let stamped = (receipt: Receipt, text: Text): Receipt => {
    let at = receipt.from ?? by(text)
    return { ...receipt, via: options.via, ...(at ? { from: at } : {}) }
  }
  let went = built.went
  return {
    ...(own ? { from: own } : {}),
    ...(built.media ? { media: built.media } : {}),
    ...(built.cuts ? { cuts: (text: Text) => built.cuts!(as(text)) } : {}),
    send: async (text) => stamped(await built.send(as(text)), text),
    ...went
      ? {
        went: async (text: Text, since: string) => {
          let receipt = await went(as(text), since)
          return receipt && stamped(receipt, text)
        },
      }
      : {},
  }
}
