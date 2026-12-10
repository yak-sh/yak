// The kernel lends hosted execution and authenticates each callback against
// the original ask. Private inputs contain app identity and credential
// sentinels, and name the app's files a call reads rather than hold them.
import { line } from '@yaks/query'
import { type Bucket, objectBlobs, stored } from '@yaks/blob'
import { type Grant, grants as authorized } from '@yaks/egress'
import type { Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import {
  type Affordable,
  affordable,
  charged,
  type Executor,
  frozenRequest,
  type Inference,
  type InferenceReceipt,
  inferenceReply,
  type MediaReceipt,
  type Model,
  ModelError,
  type Price,
  requestBound,
  retained,
  sourcedBy,
  submitCall,
} from '@yaks/model'
import { capture } from '@yaks/tracker/report'
import {
  type FrozenRequest,
  type Kernel,
  RELEASE,
  serves,
} from '../model/worker.ts'
import { plugins } from '../model/config.ts'
import { blobPrefix } from './blob-key.ts'
import { egressOf } from './outbound.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Stored } from './graph.ts'
import { CALL, countedMedia } from './meter.ts'
import { whoseOf } from './app-whose.ts'
import { monthOf } from '@yaks/platform/meter'
import { estimated, PlanError, reservation, reserved } from './model-spend.ts'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { capped, frozen as freeze, granted, ownKey } from './providers.ts'
import { outputTokens } from '@yaks/platform/model-tokens'
import { names } from './provider-names.ts'
import { privateModels, serving } from './config.ts'
import { reread } from './model-inputs.ts'

export { RELEASE }
type PrivateRequest = FrozenRequest & {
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
let configOf = (frozen: Pick<PrivateRequest, 'confidential'>) =>
  frozen.confidential ? privateModels : serving
type Bindings = Partial<Env>
let identity = (call: string, executor = RELEASE): Inference => ({
  call,
  executor,
  request: `inference/${executor}/${call}/request`,
  receipt: `inference/${executor}/${call}/receipt`,
})
let bucket = (env: Bindings): Bucket => {
  if (!env.MODEL_RECEIPTS) {
    throw new ModelError('unbound', 'No inference receipt store')
  }
  return env.MODEL_RECEIPTS
}
let read = async <T>(env: Bindings, key: string): Promise<T | undefined> => {
  let object = await bucket(env).get(key)
  return object
    ? JSON.parse(new TextDecoder().decode(await object.arrayBuffer()))
    : undefined
}
// Any executor release's job, not only the current one's: a release keeps
// running the calls it accepted after the kernel binds the next, and calls
// back to deliver them. The ask's pin (`askAt`) says which release it is.
let validate = (job: Inference) => {
  let expected = identity(job.call, job.executor)
  if (
    !/^[\w-]{1,100}$/.test(job.call) ||
    !/^yak-model-v\d+$/.test(job.executor) ||
    job.request !== expected.request || job.receipt !== expected.receipt
  ) {
    throw new ModelError('inference_identity')
  }
}
let requestAt = async (env: Bindings, job: Inference) => {
  validate(job)
  let frozen = await read<PrivateRequest>(env, job.request)
  if (
    !frozen?.app || frozen.call !== job.call ||
    frozen.executor !== job.executor ||
    frozen.request.call !== job.call
  ) throw new ModelError('inference_request')
  return frozen
}
let location = async (env: Bindings, app: string, dormant = false) => {
  if (!env.STORE) throw new ModelError('unbound')
  let found = await directoryOf(env.STORE).appAt(app)
  if (!found || (!dormant && (found.app.trashed || found.space.trashed))) {
    throw new ModelError('inference_app')
  }
  return found
}
let askAt = async (
  env: Bindings,
  job: Inference,
  frozen: PrivateRequest,
  found: Awaited<ReturnType<typeof location>>,
) => {
  let graph = metaOf(appStore(env.STORE!, found.space, found.app, env), KERNEL)
  let [ask] = await graph.query(line`.entity.eid=${job.call}&*`, {
    trusted: true,
  })
  let pinned = ask?.inference as Comp | undefined
  if (
    !ask?.ask || !ask.entry || pinned?.executor !== job.executor ||
    pinned.request !== job.request
  ) throw new ModelError('inference_identity')
  return { frozen, found, graph, ask }
}
let authenticated = async (env: Bindings, job: Inference) => {
  let frozen = await requestAt(env, job)
  return askAt(env, job, frozen, await location(env, frozen.app))
}
// The executor writes a complete private receipt only after authenticating
// the original ask. Its account can be settled while its Store is asleep.
let completed = async (env: Bindings, job: Inference) => {
  let frozen = await requestAt(env, job)
  let found = await location(env, frozen.app, true)
  let receipt = await read<InferenceReceipt>(env, job.receipt)
  if (
    !receipt || receipt.call !== job.call ||
    (!receipt.reply && !receipt.failure)
  ) throw new ModelError('inference_receipt')
  let active = found.app.trashed || found.space.trashed
    ? undefined
    : await askAt(env, job, frozen, found)
  return { frozen, found, receipt, graph: active?.graph, ask: active?.ask }
}
// A lent call's hold expires as an inline call's does (meter.ts `accounted`),
// so one whose Store died before it was submitted does not hold its space's
// budget for good: the hourly sweep releases it (model-spend.ts
// `expired`). A call the executor ran is settled from its receipt, which
// replaces that.
let expiring = () => ({ likely: 0, until: new Date(Date.now() + CALL) })
let budgetRefusal = (failure?: InferenceReceipt['failure']) =>
  failure?.code === 'limit' && !failure.interrupted
let quoted = (
  req:
    & Parameters<typeof requestBound>[0]
    & Pick<PrivateRequest['request'], 'modalities' | 'tokens'>,
  price: Price | undefined,
  context: number | undefined,
  remaining: number,
  input?: number,
) =>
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
let weighed = (
  frozen: Pick<PrivateRequest, 'request' | 'price' | 'quote' | 'input'>,
  context: number | undefined,
  remaining: number,
) =>
  frozen.quote
    ? frozen.quote.dollars <= remaining ? frozen.quote : null
    : quoted(frozen.request, frozen.price, context, remaining, frozen.input)

let matching = (
  hold: Awaited<ReturnType<typeof reservation>>,
  space: string,
) => {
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

// The providers the hosted executor composes (workers/model/config.ts): an
// app's call to any other runs in its store.
let hosted = serves(plugins)

/** Missing or not-yet-live bindings preserve inline dispatch. Accepted asks
 * resume from their pinned receipt even while new dispatch is unavailable. A
 * `confidential` call is sent on the customer projects' credentials
 * (config.ts `privateModels`). */
export let lending = async (
  at: Stored,
  provider: string,
  lent?: Model,
  { confidential = false } = {},
): Promise<Executor | undefined> => {
  let config = confidential ? privateModels : serving
  if (
    at.context?.app.scope == 'store' ||
    !names(at.env, config).includes(provider) ||
    !hosted.includes(provider) || !at.app ||
    !at.env.MODEL_RECEIPTS
  ) return
  let live = await at.env.MODEL?.version().catch(() => undefined)
  let enabled = live?.executor === RELEASE && !!live.id
  // A pinned ask must never fall back to an inline purchase.
  return {
    name: RELEASE,
    available: () => enabled,
    submit: async (call, req) => {
      let [ask] = await at.graph.get([call])
      let pinned = ask?.inference as Comp | undefined
      // An ask whose request was never frozen bought nothing, so it moves
      // to this release; a frozen one stays with the release that froze it.
      let job = identity(
        call,
        pinned?.request ? String(pinned.executor) : RELEASE,
      )
      validate(job)
      if (!pinned?.request) {
        if (!enabled || !at.env.MODEL) throw new ModelError('unbound')
        let found = await location(at.env, at.app!)
        // Retries never replace the first frozen request. A reservation may
        // have committed before the object-write acknowledgement was lost.
        if (!await read(at.env, job.request)) {
          let who = await whoseOf(at, req.conversation)
          // Whose key: as an inline call's (meter.ts `Keys`).
          let theirs = who.visitor || confidential
            ? undefined
            : await ownKey(at.env, at.app!, provider)
          let [model] = await at.graph.get([String((ask.ask as Comp).to)])
          // Frozen as the request can be billed, so the hold and the charge
          // weigh it alike.
          let listed = req.listing?.price ?? model?.price as Price | undefined
          let price = listed && retained(listed, req.cacheRetention)
          let context = req.listing?.context ??
            (model?.model as Comp | undefined)?.context as
              | number
              | undefined
          let providerInfo = await freeze(
            at.env,
            at.app!,
            provider,
            req.model,
            config,
            theirs,
          )
          // A request priced by the call is quoted by its model alone, as
          // an inline call is (meter.ts `accounted`).
          let priced = lent?.quote?.(req, 0) !== undefined
          let prior = await reservation({ STORE: at.env.STORE! }, call)
          // Held at `input` tokens, the request's bound where none is given.
          let holding = async (input?: number) => {
            let weigh = (remaining: number) =>
              theirs
                // Their account bills it: only the output limit is asked for.
                ? {
                  tokens: priced
                    ? lent!.quote!(req, Infinity)?.tokens ?? 0
                    : outputTokens(
                      req.listing ?? { context },
                      req.tokens,
                      context ? requestBound(req, context) : 0,
                    ),
                  dollars: 0,
                }
                : priced
                ? lent!.quote!(req, remaining) ?? null
                : quoted(req, price, context, remaining, input)
            let quote = prior
              ? weigh(matching(prior, found.space.eid).dollars)
              : (await reserved(
                { STORE: at.env.STORE! },
                found.space,
                weigh,
                call,
                {
                  source: provider,
                  ...who,
                  own: !!theirs,
                  listed: !priced && price && capped(at.env, provider, config)
                    ? { model: req.model, output: price.output }
                    : undefined,
                  ...expiring(),
                },
              )).value
            if (!quote) {
              throw new ModelError(
                'limit',
                'This call cannot fit its reserved model budget',
              )
            }
            return quote
          }
          // A space that can't afford the bound (the whole window, for a
          // request carrying an image) is held to the provider's own count,
          // as an inline call is (meter.ts `inputOf`), and the executor's
          // claim weighs that count again.
          let countable = !priced && !theirs && !!lent?.count && !!context
          let input: number | undefined
          let quote: Affordable
          try {
            quote = await holding()
          } catch (error) {
            if (!countable || !(error instanceof ModelError)) throw error
            if (error.code != 'limit' || error instanceof PlanError) throw error
            input = Math.min(context!, await lent!.count!(req))
            quote = await holding(input)
          }
          let frozen: PrivateRequest = {
            call,
            executor: job.executor,
            app: at.app!,
            provider: providerInfo,
            request: frozenRequest({ ...req, call, tokens: quote.tokens }, {
              sources: true,
            }),
            price,
            context,
            ...input == null ? {} : { input },
            ...priced && !theirs ? { quote } : {},
            ...theirs ? { own: true as const } : {},
            ...confidential ? { confidential: true as const } : {},
          }
          await bucket(at.env).put(job.request, JSON.stringify(frozen))
        }
        await requestAt(at.env, job)
        await at.graph.apply([{
          entity: { eid: call },
          $was: {
            inference: { executor: token(pinned?.executor), request: null },
          },
          inference: { executor: job.executor, request: job.request },
        }], { trusted: true })
      }
      if (!at.env.MODEL) throw new ModelError('unbound')
      await at.env.MODEL.submit(job)
    },
    resume: async (call) => {
      let [ask] = await at.graph.get([call])
      let pinned = ask?.inference as Comp | undefined
      if (!pinned) throw new ModelError('inference_identity')
      let job = identity(call, String(pinned.executor))
      validate(job)
      let receipt = await read<InferenceReceipt>(at.env, job.receipt)
      if (!receipt) {
        // Create/lookup retries after a Store lost its acknowledgement. An
        // earlier release runs its accepted call on, and calls back.
        if (at.env.MODEL && job.executor === RELEASE) {
          await at.env.MODEL.submit(job)
        }
        return
      }
      if (receipt.call !== call) {
        throw new Error('No matching inference receipt')
      }
      if (!pinned.receipt) {
        // Generation has finished even if the callback lost the kernel. Its
        // receipt can retry delivery and settlement without the executor.
        try {
          await hosting(at.env).delivered(job)
        } catch (error) {
          throw new ModelError(
            'inference_delivery',
            error instanceof Error ? error.message : String(error),
            { after: 1000 },
          )
        }
      }
      return inferenceReply(receipt)
    },
  }
}

/** Only the private ModelHost service entrypoint calls this interface. The
 * frozen app and the ask's server-owned pin authenticate paid operations;
 * complete private receipts retain accounting authority while an app sleeps. */
export let hosting = (env: Bindings): Kernel => ({
  submitted: async (job) => !!(await authenticated(env, job)).ask.submitted,
  claim: async (job) => {
    let { graph, found, ask, frozen } = await authenticated(env, job)
    if (ask.submitted) return { claimed: false }
    let [row] = frozen.context == null
      ? await graph.query(line`.entity.eid=${String((ask.ask as Comp).to)}&*`, {
        trusted: true,
      })
      : []
    let context = frozen.context ??
      (row?.model as Comp | undefined)?.context as number | undefined
    let desired = frozen.request.tokens
    if (desired == null) {
      return {
        refused: {
          code: 'limit',
          reason: 'This call has no reserved output token limit',
        },
      }
    }
    let prior = await reservation({ STORE: env.STORE! }, job.call)
    if (!prior) {
      // A job frozen by an earlier release has no hold. Its immutable request
      // can proceed only if its whole existing output limit still fits.
      try {
        await reserved(
          { STORE: env.STORE! },
          found.space,
          (remaining) => {
            let quote = weighed(frozen, context, remaining)
            return quote?.tokens == desired ? quote : null
          },
          job.call,
          { source: frozen.provider.name, ...expiring() },
        )
      } catch (error) {
        if (error instanceof ModelError && error.code == 'limit') {
          return { refused: { code: 'limit', reason: error.message } }
        }
        throw error
      }
      prior = await reservation({ STORE: env.STORE! }, job.call)
    }
    try {
      let hold = matching(prior, found.space.eid)
      // A call on the app's own key holds no dollars to weigh it against.
      if (
        !hold.own && weighed(frozen, context, hold.dollars)?.tokens != desired
      ) {
        throw new ModelError(
          'limit',
          'This call does not match its model budget reservation',
        )
      }
    } catch (error) {
      if (error instanceof ModelError && error.code == 'limit') {
        return { refused: { code: 'limit', reason: error.message } }
      }
      throw error
    }
    try {
      await submitCall(
        // The host needs the submission receipt even for a visitor's private
        // transcript. The kernel's write authority alone grants no reads.
        { apply: (b) => graph.apply(b, { 'x-yak-administrative': '1' }) },
        job.call,
        new Date().toISOString(),
      )
      return { claimed: true }
    } catch (error) {
      if (
        error instanceof Stale && error.eid === job.call &&
        error.comp === 'submitted'
      ) return { claimed: false }
      throw error
    }
  },
  checkpoint: async (job, mark) => {
    let { graph, frozen } = await authenticated(env, job)
    if (Object.keys(mark).some((name) => name !== frozen.provider.name)) {
      throw new ModelError('inference_mark')
    }
    await graph.apply([{ entity: { eid: job.call }, ...mark }])
  },
  grants: async (job): Promise<Grant[]> => {
    let { frozen } = await authenticated(env, job)
    let { name, key } = frozen.provider
    let apps = key
      ? await authorized(egressOf({ ...env, STORE: env.STORE! }, frozen.app), {
        app: frozen.app,
        person: null,
        level: 'owner',
      }, [key])
      : []
    return [
      ...apps,
      ...frozen.own ? [] : await granted(env, name, configOf(frozen)),
    ]
  },
  read: async (job, source) => {
    let { frozen, found } = await authenticated(env, job)
    if (!sourcedBy(frozen.request, source)) {
      throw new ModelError('inference_request')
    }
    return reread(env, blobPrefix(found.space, found.app), source)
  },
  delivered: async (job) => {
    let { frozen, found, graph, ask, receipt } = await completed(env, job)
    let media = await read<MediaReceipt>(
      env,
      `inference/${job.executor}/${job.call}/media`,
    )
    let hold = await reservation({ STORE: env.STORE! }, job.call)
    if (hold && (hold.space != found.space.eid || hold.what != 'models')) {
      throw new ModelError('inference_identity')
    }
    let reply = receipt.reply, price = frozen.price
    let measured = reply && price && reply.usage?.input_tokens != null &&
      (price.output == 0 || reply.usage.output_tokens != null)
    let cost =
      (ask?.cost as { dollars: number; reported: boolean } | undefined) ??
        (reply && (reply.cost != null || measured)
          ? charged(reply, price, hold?.dollars ?? 0)
          : undefined)
    if (media && media.call !== job.call) {
      throw new ModelError('inference_identity')
    }
    cost ??= media?.cost == null
      ? undefined
      : { dollars: media.cost, reported: media.costReported ?? true }
    // Nothing is owed for a call the budget refused, or one the app's own
    // account was billed for.
    if (!cost && hold && (hold.own || budgetRefusal(receipt.failure))) {
      cost = { dollars: 0, reported: false }
    }
    if (cost) {
      await countedMedia(
        { STORE: env.STORE! },
        found.space,
        job.call,
        cost.dollars,
        cost.reported,
        { source: frozen.provider.name },
      )
    } else if (hold) {
      // The call ended with nothing measured: its hold is released, and what
      // it most likely cost is kept as an estimate, which counts for nothing.
      await estimated(
        { STORE: env.STORE! },
        job.call,
        hold.likely ?? hold.dollars,
      )
    }
    if (
      !cost && !(reply && hold) &&
      // An interruption is reported as itself; its unknown cost is part of
      // that one failure, not a second.
      !budgetRefusal(receipt.failure) && !receipt.failure?.interrupted
    ) {
      await hosting(env).report(job, {
        code: 'inference_cost',
        interrupted: false,
        reason: 'The original hosted call cost is unknown',
      })
    }
    if (!graph) {
      // Trash stops app work, not the accounting for a purchase already made.
      // Restore can publish this same private receipt without spending again.
      throw new ModelError(
        'inference_delivery',
        'The original hosted receipt is retained until its app is restored',
        { after: 1000 },
      )
    }
    // A finished artifact is content-addressed; copy it into the app's own
    // namespace before any subscription can advertise its download address.
    for (let artifact of receipt.reply?.artifacts ?? []) {
      if (!env.BLOBS) throw new ModelError('media_storage')
      // Streamed across, never held: generated media can be long.
      let source = await objectBlobs(bucket(env), 'artifacts/').open!(
        artifact.address,
      )
      if (!source) throw new ModelError('inference_artifact')
      let saved = await stored(
        objectBlobs(env.BLOBS, blobPrefix(found.space, found.app)),
        { stream: await source.read(), size: source.size },
      )
      if (saved.sha !== artifact.address || saved.size !== artifact.size) {
        throw new ModelError('inference_artifact')
      }
    }
    await graph.apply([{
      entity: { eid: job.call },
      ...cost ? { cost } : {},
      inference: { receipt: job.receipt },
    }])
  },
  report: async (job, failure) => {
    let { ask, found } = await completed(env, job)
    if (budgetRefusal(failure)) return
    if (!env.ERRORS) throw new Error('tracker intake is unavailable')
    let error = Object.assign(new Error(failure.reason), {
      name: failure.exception?.type ?? failure.code,
      stack: failure.exception?.stack ?? '',
    })
    // Tracker ingestion deduplicates occurrence identity; retries after a lost
    // queue acknowledgement retain one report rather than losing the failure.
    await env.ERRORS.send(capture(error, {
      sink: () => {},
      eid: derivedEid('inference-report|' + job.call + '|' + failure.code),
      at: (ask?.submitted as Comp | undefined)?.at as string | undefined,
      during: { app: found.app.eid, space: found.space.eid, entity: job.call },
      tags: { request: 'hosted model ' + failure.code, executor: job.executor },
    }))
  },
})
