// Submit an app ask to a hosted executor, or resume its original receipt.
import type { Comp, Graph } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import {
  type Affordable,
  type Executor,
  type FrozenInference,
  frozenRequest,
  type Inference,
  type InferenceReceipt,
  inferenceReply,
  type Model,
  ModelError,
  type Price,
  requestBound,
  retained,
} from './mod.ts'
import { type AppAt, type Found, location } from './app-inference-host.ts'
import {
  bucket,
  expiring,
  matching,
  type PrivateRequest,
  quoted,
  read,
  type Receipts,
  requestAt,
  validate,
} from './app-inference-private.ts'
import { identity, pinnedJob } from './inference-keys.ts'
import { PlanError, type Spending, type Whose } from './space-spending.ts'
import { outputTokens } from './model-tokens.ts'

/** The executor binding takes only identities. Request and receipt access
 * stays behind the platform's private object store. */
export type HostedExecutor = {
  submit(job: Inference): Promise<void>
  version(): Promise<{ executor: string; id?: string }>
}

export type AppHost<At extends Found = Found> = Receipts & {
  app: string
  graph: Pick<Graph, 'get' | 'apply'>
  appAt: AppAt<At>
  spending: () => Spending<At['space']>
  whose: (conversation?: string) => Promise<Whose>
  ownKey: () => Promise<string | undefined>
  freeze: (
    model: string,
    theirs?: string,
  ) => Promise<FrozenInference['provider']>
  capped: () => boolean
  delivered: (job: Inference) => Promise<void>
}

/** Missing or not-yet-live bindings preserve inline dispatch. Accepted asks
 * resume from their pinned receipt even while new dispatch is unavailable.
 * Confidential calls use a different provider grant and never use an app key. */
export let lending = async <At extends Found>(
  host: AppHost<At>,
  provider: string,
  lent: Model | undefined,
  executor: string,
  binding: HostedExecutor | undefined,
  confidential: boolean,
): Promise<Executor> => {
  let live = await binding?.version().catch(() => undefined)
  let enabled = live?.executor === executor && !!live.id
  // A pinned ask must never fall back to an inline purchase.
  return {
    name: executor,
    available: () => enabled,
    submit: async (call, req) => {
      let [ask] = await host.graph.get([call])
      let pinned = ask?.inference as Comp | undefined
      // An ask whose request was never frozen bought nothing, so it moves
      // to this release; a frozen one stays with the release that froze it.
      let job = pinned?.request
        ? pinnedJob(call, pinned)
        : identity(host.app, call, executor)
      validate(job)
      if (!pinned?.request) {
        if (!enabled || !binding) throw new ModelError('unbound')
        let found = await location(host.appAt, host.app)
        // Retries never replace the first frozen request. A reservation may
        // have committed before the object-write acknowledgement was lost.
        if (!await read(host, job.request)) {
          let who = await host.whose(req.conversation)
          // Whose key: as an inline call's (meter.ts `Keys`).
          let theirs = who.visitor || confidential
            ? undefined
            : await host.ownKey()
          let [model] = await host.graph.get([String((ask.ask as Comp).to)])
          // Frozen as the request can be billed, so the hold and the charge
          // weigh it alike.
          let listed = req.listing?.price ?? model?.price as Price | undefined
          let price = listed && retained(listed, req.cacheRetention)
          let context = req.listing?.context ??
            (model?.model as Comp | undefined)?.context as
              | number
              | undefined
          let providerInfo = await host.freeze(req.model, theirs)
          // A request priced by the call is quoted by its model alone, as
          // an inline call is (meter.ts `accounted`).
          let priced = lent?.quote?.(req, 0) !== undefined
          let prior = await host.spending().reservation(call)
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
              : (await host.spending().reserved(
                found.space,
                weigh,
                call,
                {
                  source: provider,
                  ...who,
                  own: !!theirs,
                  listed: !priced && price && host.capped()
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
            app: host.app,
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
          await bucket(host).put(job.request, JSON.stringify(frozen))
        }
        await requestAt(host, job)
        await host.graph.apply([{
          entity: { eid: call },
          $was: {
            inference: { executor: token(pinned?.executor), request: null },
          },
          inference: { executor: job.executor, request: job.request },
        }], { trusted: true })
      }
      if (!binding) throw new ModelError('unbound')
      await binding.submit(job)
    },
    resume: async (call) => {
      let [ask] = await host.graph.get([call])
      let pinned = ask?.inference as Comp | undefined
      if (!pinned) throw new ModelError('inference_identity')
      let job = pinned.request
        ? pinnedJob(call, pinned)
        : identity(host.app, call, String(pinned.executor))
      validate(job)
      let receipt = await read<InferenceReceipt>(host, job.receipt)
      if (!receipt) {
        // Create/lookup retries after a Store lost its acknowledgement. An
        // earlier release runs its accepted call on, and calls back.
        if (binding && job.executor === executor) {
          await binding.submit(job)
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
          await host.delivered(job)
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
