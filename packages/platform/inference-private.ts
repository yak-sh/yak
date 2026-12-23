// The private request, its receipt keys, and the original budget quote.
import {
  type Affordable,
  affordable,
  type FrozenInference,
  type Inference,
  ModelError,
  type Price,
  requestBound,
} from '@yaks/model'
import { type Bucket, loadObject } from '@yaks/blob/object'
import { type Clock, pause } from '@yaks/fp'
import { CALL } from './model-accounting.ts'
import { monthOf } from './meter.ts'
import { type Hold } from './model-spend.ts'

export type PrivateRequest = FrozenInference & {
  app: string
  price?: Price
  context?: number
  /** The model's own quote for a call priced by the call, such as an image */
  quote?: Affordable
  /** The provider's own count of the input, where the call is held to it
   * rather than to its bound */
  input?: number
  /** Sent on the customer projects' credentials, as order photos are */
  confidential?: true
  /** Sent on the app's own key, which its account pays for */
  own?: true
}
export let identity = (call: string, executor: string): Inference => ({
  call,
  executor,
  request: `inference/${executor}/${call}/request`,
  receipt: `inference/${executor}/${call}/receipt`,
})
export type Receipts = { MODEL_RECEIPTS?: Bucket; clock?: Clock }

export let bucket = (env: Receipts): Bucket => {
  if (!env.MODEL_RECEIPTS) {
    throw new ModelError('unbound', 'No inference receipt store')
  }
  return env.MODEL_RECEIPTS
}
/** What is kept at `key`. A read still unanswered after a second is asked again
 * beside itself (@yaks/blob `loadObject`): some callers cannot call again, such
 * as an executor asking for its grants once its call is claimed. */
export let read = async <T>(
  env: Receipts,
  key: string,
): Promise<T | undefined> => {
  let object = await loadObject(
    bucket(env),
    key,
    (ms) => pause(ms, env.clock),
    env.clock,
  )
  return object ? JSON.parse(new TextDecoder().decode(object.bytes)) : undefined
}
// Any executor release's job, not only the current one's: a release keeps
// running the calls it accepted after the kernel binds the next, and calls
// back to deliver them. The ask's pin (`askAt`) says which release it is.
export let validate = (job: Inference): void => {
  let expected = identity(job.call, job.executor)
  if (
    !/^[\w-]{1,100}$/.test(job.call) ||
    !/^yak-model-v\d+$/.test(job.executor) ||
    job.request !== expected.request || job.receipt !== expected.receipt
  ) {
    throw new ModelError('inference_identity')
  }
}
export let requestAt = async (
  env: Receipts,
  job: Inference,
): Promise<PrivateRequest> => {
  validate(job)
  let frozen = await read<PrivateRequest>(env, job.request)
  if (
    !frozen?.app || frozen.call !== job.call ||
    frozen.executor !== job.executor ||
    frozen.request.call !== job.call
  ) throw new ModelError('inference_request')
  return frozen
}
// A lent call's hold expires as an inline call's does (meter.ts `accounted`),
// so one whose Store died before it was submitted does not hold its space's
// budget for good: the hourly sweep releases it (model-spend.ts
// `expired`). A call the executor ran is settled from its receipt, which
// replaces that.
export let expiring = (): { likely: number; until: Date } => ({
  likely: 0,
  until: new Date(Date.now() + CALL),
})
export let quoted = (
  req:
    & Parameters<typeof requestBound>[0]
    & Pick<PrivateRequest['request'], 'modalities' | 'tokens'>,
  price: Price | undefined,
  context: number | undefined,
  remaining: number,
  input?: number,
): Affordable | null =>
  price && context != null &&
    !(price.output > 0 && req.tokens != null && req.tokens <= 0) &&
    !req.modalities?.some((m) => m != 'text')
    ? affordable(
      price,
      input ?? requestBound(req, context),
      remaining,
      req.tokens,
    )
    : null

/** What a frozen call holds against `remaining`: its model's own quote for a
 * call priced by the call, else its counted input or its token bound. */
export let weighed = (
  frozen: Pick<PrivateRequest, 'request' | 'price' | 'quote' | 'input'>,
  context: number | undefined,
  remaining: number,
): Affordable | null =>
  frozen.quote
    ? frozen.quote.dollars <= remaining ? frozen.quote : null
    : quoted(frozen.request, frozen.price, context, remaining, frozen.input)

export let matching = (
  hold: Hold | undefined,
  space: string,
): Hold => {
  if (
    !hold || hold.space != space || hold.what != 'models' ||
    hold.month != monthOf(new Date())
  ) {
    throw new ModelError(
      'limit',
      'This call has no current model budget reservation',
    )
  }
  return hold
}
