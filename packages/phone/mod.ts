/**
 * Phone numbers and texts: a person's number as `phone{number}` and the
 * consent they gave to be texted as `sms_consent{person, consent, at}`.
 * `mobile` (@yaks/phone/mobile) puts a typed number in the form both are kept
 * in.
 */

export { phoneDoc } from './vocab.ts'

/**
 * A number in `mobile`'s form as a person in the US writes it; anything else
 * as it came.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { shown } from '@yaks/phone'
 * equal(shown('+12695550142'), '(269) 555-0142')
 * equal(shown('+447700900123'), '+447700900123')
 * ```
 */
export let shown = (number: string): string => {
  let d = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(number)
  return d ? `(${d[1]}) ${d[2]}-${d[3]}` : number
}

export {
  type Arrival,
  Blocked,
  consentEid,
  consentRemoved,
  Denied,
  echo,
  type Keyword,
  keyword,
  othersIn,
  type Outcome,
  type Receipt,
  type Sender,
  stoppedBy,
  type Text,
  thread,
} from './text.ts'
export { type Replies, replies } from './replies.ts'
export { type Stash, stash } from './stash.ts'
export { fitted, MOST, segments } from './segments.ts'
export {
  arrivalEid,
  confirmation,
  hasStopped,
  kept,
  settled,
} from './received.ts'
export { replyEid, replyText, returnPath } from './reply.ts'
export { owed, sending, type Texting } from './send.ts'
export type { Options, Transport } from './options.ts'
export { exchange, Quiet, quiet, texted, Unanswered } from './carrier.ts'

export {
  type Account,
  type Attempt,
  type Heard,
  type Held,
  listens,
  type Own,
  type Provider,
  sender,
  type Sent,
  verified,
} from './provider.ts'
export {
  addressed,
  type Caller,
  type Frame,
  type Line,
  type Ring,
} from './call.ts'
export {
  type Address,
  answerer,
  type Bought,
  type Call,
  type Calls,
  CallStopError,
  type Entity,
  type Login,
  type Near,
  type Numbers,
  type Offer,
  type PhoneLine,
  type Search,
  type Shelf,
  shelf,
  type SubmitLogin,
  type TollFree,
  type Verification,
  type Voice,
  type Ways,
} from './numbers.ts'
