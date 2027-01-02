// Calls: a number rang, the provider's commands for it, and the line its
// audio streams over. Providers own their wire formats; these are the shapes
// a host sees, the same for every provider.

/** A call that rang: who called which number, and the provider's id for it. */
export type Ring = {
  id: string
  from: string
  to: string
  at: string
  /** the carriers vouched that the caller holds `from`, and the signature
   * saying so checked out (STIR/SHAKEN full attestation, validated); absent
   * where they did not, or the provider does not say */
  attested?: boolean
}

/** The URI a SIP address header names (`From`, `P-Asserted-Identity`), never
 * one written in its display name, which is the caller's own text. Undefined
 * where it names none, or several. */
/// addressed('"Ana" <sip:+12695550142@x;a=b>;tag=1') -> 'sip:+12695550142@x;a=b'
/// addressed('sip:+12695550142@x') -> 'sip:+12695550142@x'
/// addressed('"<sip:1@x>" <sip:2@x>') -> 'sip:2@x'
/// addressed('<sip:1@x>, <sip:2@x>') -> undefined
export let addressed = (header = ''): string | undefined => {
  let bare = header.replace(/"(?:[^"\\]|\\.)*"/g, '').trim()
  return /^[^<>",]*<([^<>",\s]+)>[^<>",]*$/.exec(bare)?.[1] ??
    /^[^<>",\s]+$/.exec(bare)?.[0]
}

/** What a provider is asked to do with a call. */
export type Caller = {
  /** pick up, streaming the call's audio both ways over `stream`, a wss URL */
  answer: (id: string, stream: string) => Promise<void>
  /** pick up to say `words` and nothing more. The provider's next webhooks
   * carry it on (`Heard.greeting`), so nothing waits on the call. */
  greet: (id: string, words: string) => Promise<void>
  /** say `words` on a call `greet` picked up */
  say: (id: string, words: string) => Promise<void>
  /** refuse a call that rang and was not answered */
  reject: (id: string) => Promise<void>
  /** end an answered call */
  hangup: (id: string) => Promise<void>
  /** whether a call is still on */
  held: (id: string) => Promise<boolean>
}

/** One frame from the call's audio stream, as far as a host need know. */
export type Frame = {
  /** the stream began, for this call */
  start?: { call: string }
  /** what the caller said, as raw samples in the line's format */
  audio?: Uint8Array
  /** the call ended */
  stop?: true
  /** what was sent before a mark has played */
  played?: string
  /** who began speaking, as the line knows them: on a line many share, such
   * as a voice room, their account there */
  speaker?: string
  /** the caller put the line aside (true), or took it up again (false): a
   * browser whose page was hidden, where the browser may stop its microphone
   * and so send nothing until the page is shown */
  away?: boolean
}

/** How a provider's audio stream speaks: what its frames mean, and the
 * frames that play audio to the caller, stop it, and mark where it ends. */
export type Line = {
  /** its raw samples: μ-law, or 16-bit little-endian PCM, at `rate` */
  format: { encoding: 'mulaw' | 'linear16'; rate: number }
  /** what a minute of an answered call costs, its stream included */
  perMinute: number
  frame: (data: string) => Frame
  play: (audio: Uint8Array) => string
  clear: () => string
  mark: (name: string) => string
}
