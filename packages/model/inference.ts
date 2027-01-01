// A lent executor keeps the original ask while a separately hosted generation
// runs. Private requests and receipts cross durable steps by reference only.
import { fromBase64, toBase64 } from '@yaks/fp'
import {
  type Mark,
  type Model,
  ModelError,
  type Reply,
  type Request,
} from './mod.ts'

/** A session yields while resume has no receipt; submit is idempotent by call. */
export type Executor = {
  /** A durable admission mark distinguishes these asks from older inline work. */
  name?: string
  /** New asks may dispatch only while the independently deployed service is live. */
  available?: () => boolean | Promise<boolean>
  submit: (call: string, request: Request) => Promise<void>
  resume: (call: string) => Promise<Reply | undefined>
}

// The items that carry bytes, frozen as base64. As arrays of numbers, the
// form older requests keep, two 5 MB reference images took 117 MiB of heap to
// freeze: more than the Store that freezes them has. One frozen by its
// source keeps that and its size instead, and is read again as it thaws.
type Media = 'image' | 'document'
type Bare<T> = T extends unknown ? Omit<T, 'bytes' | 'source'> : never
type Bytes = Bare<Extract<Request['items'][number], { kind: Media }>>
type FrozenItem =
  | Exclude<Request['items'][number], { kind: Media }>
  | Bytes & { bytes: string | number[] }
  | Bytes & { source: string; size: number }

/** JSON input to an executor. Functions and process-local cancellation never
 * enter the private frozen object. */
export type FrozenModelRequest =
  & Pick<
    Request,
    | 'call'
    | 'model'
    | 'listing'
    | 'input'
    | 'modalities'
    | 'withholds'
    | 'effort'
    | 'instructions'
    | 'tools'
    | 'questions'
    | 'tokens'
    | 'anchor'
    | 'history'
    | 'conversation'
    | 'forkedFrom'
    | 'sites'
    | 'cachePrefix'
    | 'cacheRetention'
  >
  & { items: FrozenItem[]; turnContext?: FrozenItem[] }

/** Reads a frozen item's bytes again from its source. */
export type Reread = (source: string) => Promise<Uint8Array>

let freeze = (sources: boolean) => (item: Request['items'][number]) => {
  if (!('bytes' in item)) return item
  let { bytes, source, ...rest } = item
  return sources && source
    ? { ...rest, source, size: bytes.length }
    : { ...rest, bytes: toBase64(bytes) }
}

let thaw =
  (reread?: Reread) =>
  async (item: FrozenItem): Promise<Request['items'][number]> => {
    if ('bytes' in item) {
      return {
        ...item,
        bytes: typeof item.bytes == 'string'
          ? fromBase64(item.bytes)
          : Uint8Array.from(item.bytes),
      }
    }
    if (!('size' in item)) return item
    if (!reread) {
      throw new ModelError('inference_request', 'Nothing reads its sources')
    }
    let { size: _, ...rest } = item
    return {
      ...rest,
      bytes: await reread(item.source),
    } as Request['items'][number]
  }

/** The text of a request as JSON, which {@link frozenRequest} is read from: a
 * caller that only sends it builds no second copy. `more` is written beside
 * the request's own. With `sources`, an item naming its source keeps that
 * and its size in place of its bytes, so the frozen request holds none of
 * them and its executor reads them again (`thawedRequest`) under the
 * originals' own expiry and erasure. */
export let frozenText = (
  req: Request,
  { sources = false, more = {} }: {
    sources?: boolean
    more?: Record<string, unknown>
  } = {},
): string => {
  let {
    call,
    model,
    listing,
    input,
    modalities,
    withholds,
    effort,
    instructions,
    tools,
    questions,
    tokens,
    anchor,
    history,
    conversation,
    forkedFrom,
    sites,
    cachePrefix,
    cacheRetention,
    turnContext,
  } = req
  return JSON.stringify({
    call,
    model,
    listing,
    input,
    modalities,
    withholds,
    effort,
    instructions,
    tools,
    questions,
    tokens,
    anchor,
    history,
    conversation,
    forkedFrom,
    sites,
    cachePrefix,
    cacheRetention,
    ...turnContext ? { turnContext: turnContext.map(freeze(sources)) } : {},
    items: req.items.map(freeze(sources)),
    ...more,
  })
}

/** The request as JSON, as {@link frozenText} writes it. */
export let frozenRequest = (
  req: Request,
  options: { sources?: boolean } = {},
): FrozenModelRequest => JSON.parse(frozenText(req, options))

/** The request a frozen one holds, each item frozen by its source read again
 * by `reread`. */
export let thawedRequest = async (
  { turnContext, ...req }: FrozenModelRequest,
  reread?: Reread,
): Promise<Request> => ({
  ...req,
  ...turnContext
    ? { turnContext: await Promise.all(turnContext.map(thaw(reread))) }
    : {},
  items: await Promise.all(req.items.map(thaw(reread))),
})

/** The bytes a frozen request's sources hold: what its executor will read
 * again, beside the request itself. */
export let sourcedBytes = (req: FrozenModelRequest): number =>
  [...req.items, ...req.turnContext ?? []].reduce(
    (sum, item) => sum + ('size' in item ? item.size : 0),
    0,
  )

/** Whether `source` is one a frozen request's items name. */
export let sourcedBy = (req: FrozenModelRequest, source: string): boolean =>
  [...req.items, ...req.turnContext ?? []].some((item) =>
    'source' in item && 'size' in item && item.source === source
  )

/** The ask's pinned executor and private object references. */
export type Inference = {
  call: string
  executor: string
  request: string
  receipt: string
}

/** The kernel authenticates the ask and account at each I/O boundary. Its
 * claim writes submitted{at} guarded against an existing mark. */
export type InferenceKernel<Grant> = {
  submitted: (job: Inference) => Promise<boolean>
  claim: (job: Inference) => Promise<
    { claimed: boolean } | { refused: { code: string; reason: string } }
  >
  checkpoint: (job: Inference, mark: Mark) => Promise<void>
  grants: (job: Inference) => Promise<Grant[]>
  /** The bytes of a source the job's frozen request names, read again from
   * the app's own files. */
  read: (job: Inference, source: string) => Promise<Uint8Array>
  delivered: (job: Inference) => Promise<void>
  report: (
    job: Inference,
    failure: NonNullable<InferenceReceipt['failure']>,
  ) => Promise<void>
}
/** Frozen private input contains sentinels, never provider credentials. An
 * image is kept by its source, read again through the kernel as the call runs,
 * or as base64 where it names none. The
 * provider is named as it serves (`provider.name`), lent `key` as its key and
 * given `with` over its configured options. */
export type FrozenInference = {
  call: string
  executor: string
  provider: {
    name: string
    key: string
    with?: Record<string, unknown>
  }
  request: FrozenModelRequest
}

/** A complete private answer, or evidence that generation cannot be repeated. */
export type InferenceReceipt = {
  call: string
  reply?: Reply
  mark?: Mark
  failure?: {
    code: string
    interrupted: boolean
    reason: string
    exception?: { type: string; stack?: string }
  }
}

/** Every effect belongs to the host. claim must atomically mark submission,
 * return false if already marked, and never clear that mark on failure. */
export type InferenceHost = {
  read: (job: Inference) => Promise<InferenceReceipt | undefined>
  save: (job: Inference, receipt: InferenceReceipt) => Promise<void>
  request: (job: Inference) => Promise<Request>
  model: (job: Inference) => Promise<Model>
  submitted: (job: Inference) => Promise<boolean>
  claim: (job: Inference) => Promise<boolean>
  checkpoint: (job: Inference, mark: Mark) => Promise<void>
  /** Complete provider evidence can retry delivery, never generation. */
  recoverable?: (job: Inference) => Promise<boolean>
}

/** Paid generation is never repeated after an uncertain submission. A saved
 * provider receipt may still recover its output without another generation. */
export let infer = async (
  job: Inference,
  host: InferenceHost,
): Promise<string> => {
  let saved = await host.read(job)
  if (saved) return job.receipt
  let model = await host.model(job)
  let request = await host.request(job)
  let fresh = !await host.submitted(job)
  let sent = false, submissionFailure: unknown
  let receipt: InferenceReceipt
  try {
    let reply: Reply
    if (fresh) {
      // Free preparation may retry. Only the adapter's paid POST boundary
      // claims submission, and no transport retry can spend that claim twice.
      let guarded = {
        ...request,
        call: job.call,
        onSubmit: async () => {
          if (sent) throw new ModelError('inference_interrupted')
          sent = true
          try {
            if (!await host.claim(job)) throw new ModelError('submitted')
          } catch (error) {
            submissionFailure = error
            throw error
          }
        },
        onAck: (mark: Mark) => host.checkpoint(job, mark),
      }
      reply = await model(guarded)
    } else {
      if (!model.recover) throw new ModelError('inference_interrupted')
      reply = await model.recover(job.call)
    }
    receipt = { call: job.call, reply, mark: model.mark?.(reply) }
  } catch (error) {
    // A lost claim acknowledgement may have committed. The next attempt reads
    // durable submission evidence; a preparation failure has made no purchase.
    let refused = submissionFailure instanceof ModelError &&
      submissionFailure.code === 'limit' && !submissionFailure.retry
    if (submissionFailure && !refused || (fresh && !sent)) throw error
    // A delivery failure may have a durable provider receipt: let the step
    // retry recovery. Missing/partial evidence must become an interruption.
    if (!refused && await host.recoverable?.(job)) {
      throw new ModelError(
        'inference_delivery',
        'Receipt delivery is pending',
        { after: 1000 },
      )
    }
    receipt = {
      call: job.call,
      failure: {
        code: error instanceof ModelError
          ? error.code
          : 'inference_interrupted',
        interrupted: !refused,
        reason: error instanceof Error ? error.message : String(error),
        ...error instanceof Error && !(error instanceof ModelError)
          ? { exception: { type: error.name, stack: error.stack } }
          : {},
      },
    }
  }
  // Outside the catch: a failed save must retry from existing submission
  // evidence, rather than recording the successful output as failed.
  await host.save(job, receipt)
  return job.receipt
}

/** Sessions receive a final result, never a reason to regenerate this ask. */
export let inferenceReply = (receipt: InferenceReceipt): Reply => {
  if (receipt.reply) return receipt.reply
  throw new ModelError(
    receipt.failure?.interrupted
      ? 'inference_interrupted'
      : receipt.failure?.code ?? 'inference_receipt',
    receipt.failure?.reason ??
      'The original generation could not be recovered; a new generation requires a new ask',
  )
}
