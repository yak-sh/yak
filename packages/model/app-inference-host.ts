// The platform's side of a hosted model call: authenticate callbacks against
// the original ask, settle the budget, and deliver the saved receipt.
import { type Line, line } from '@yaks/query'
import { type Bucket, bucketObjects, objectBlobs, stored } from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import {
  charged,
  type Inference,
  type InferenceKernel,
  type InferenceReceipt,
  type MediaReceipt,
  ModelError,
  sourcedBy,
  submitCall,
} from './mod.ts'
import { artifactsPrefix, callRoot } from './inference-keys.ts'
import type { Spending } from './space-spending.ts'
import {
  bucket,
  expiring,
  matching,
  type PrivateRequest,
  read,
  type Receipts,
  requestAt,
  validate,
  weighed,
} from './app-inference-private.ts'

/** What hosting reads of the app a call was made in and its space. A directory
 * result addresses an app even when the app is in the trash. */
export type Found = {
  app: { eid: string; trashed?: unknown }
  space: { eid: string; trashed?: unknown }
}
export type AppAt<At extends Found = Found> = (
  app: string,
) => Promise<At | null>

/** The app's graph, as hosting reads and writes it. */
export type Rows = {
  query: (query: Line, opts: { trusted: boolean }) => Promise<Bundle[]>
  apply: (
    bundles: Bundle[],
    headers?: Record<string, string>,
  ) => Promise<Bundle[]>
}

/** A hosted call's failure, as the host's tracker files it. */
export type Failed = {
  eid: string
  at?: string
  during: { app: string; space: string; entity: string }
  tags: Record<string, string>
}

/** Authority held by the platform, not by the executor that calls it. */
export type Host<Grant = unknown, At extends Found = Found> = Receipts & {
  blobs?: Bucket
  appAt: AppAt<At>
  graph: (found: At) => Rows
  spending: () => Spending<At['space']>
  grants: (frozen: PrivateRequest) => Promise<Grant[]>
  prefix: (found: At) => string
  reread: (found: At, source: string) => Promise<Uint8Array>
  report: (error: Error, detail: Failed) => Promise<void>
}

export let location = async <At extends Found>(
  appAt: AppAt<At>,
  app: string,
  dormant = false,
): Promise<At> => {
  let found = await appAt(app)
  if (!found || (!dormant && (found.app.trashed || found.space.trashed))) {
    throw new ModelError('inference_app')
  }
  return found
}

let askAt = async <Grant, At extends Found>(
  host: Host<Grant, At>,
  job: Inference,
  frozen: PrivateRequest,
  found: At,
) => {
  let graph = host.graph(found)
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
let authenticated = async <Grant, At extends Found>(
  host: Host<Grant, At>,
  job: Inference,
) => {
  let frozen = await requestAt(host, job)
  return askAt(host, job, frozen, await location(host.appAt, frozen.app))
}
// The executor writes a complete private receipt only after authenticating
// the original ask. Its account can be settled while its Store is asleep.
let completed = async <Grant, At extends Found>(
  host: Host<Grant, At>,
  job: Inference,
) => {
  let frozen = await requestAt(host, job)
  let found = await location(host.appAt, frozen.app, true)
  let receipt = await read<InferenceReceipt>(host, job.receipt)
  if (
    !receipt || receipt.call !== job.call ||
    (!receipt.reply && !receipt.failure)
  ) throw new ModelError('inference_receipt')
  let active = found.app.trashed || found.space.trashed
    ? undefined
    : await askAt(host, job, frozen, found)
  return { frozen, found, receipt, graph: active?.graph, ask: active?.ask }
}
let budgetRefusal = (failure?: InferenceReceipt['failure']) =>
  failure?.code === 'limit' && !failure.interrupted

/** Only the private ModelHost service entrypoint calls this interface. The
 * frozen app and the ask's server-owned pin authenticate paid operations;
 * complete private receipts retain accounting authority while an app sleeps. */
export let hosting = <Grant, At extends Found = Found>(
  host: Host<Grant, At>,
): InferenceKernel<Grant> => ({
  submitted: async (job) => !!(await authenticated(host, job)).ask.submitted,
  claim: async (job) => {
    let { graph, found, ask, frozen } = await authenticated(host, job)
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
    let prior = await host.spending().reservation(job.call)
    if (!prior) {
      // A job frozen by an earlier release has no hold. Its immutable request
      // can proceed only if its whole existing output limit still fits.
      try {
        await host.spending().reserved(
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
      prior = await host.spending().reservation(job.call)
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
    let { graph, frozen } = await authenticated(host, job)
    if (Object.keys(mark).some((name) => name !== frozen.provider.name)) {
      throw new ModelError('inference_mark')
    }
    await graph.apply([{ entity: { eid: job.call }, ...mark }])
  },
  grants: async (job): Promise<Grant[]> => {
    let { frozen } = await authenticated(host, job)
    return host.grants(frozen)
  },
  read: async (job, source) => {
    let { frozen, found } = await authenticated(host, job)
    if (!sourcedBy(frozen.request, source)) {
      throw new ModelError('inference_request')
    }
    return host.reread(found, source)
  },
  delivered: async (job) => {
    validate(job)
    // A request is frozen before its call runs, so one that is gone was erased
    // with its app. What the call saved since then goes too.
    if (!await bucket(host).head(job.request)) {
      let objects = bucketObjects(bucket(host))
      return await objects.delete(await objects.list(callRoot(job)))
    }
    let { frozen, found, graph, ask, receipt } = await completed(host, job)
    let media = await read<MediaReceipt>(
      host,
      callRoot(job) + 'media',
    )
    let hold = await host.spending().reservation(job.call)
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
      await host.spending().counted(
        found.space,
        job.call,
        cost.dollars,
        cost.reported,
        { source: frozen.provider.name },
      )
    } else if (hold) {
      // The call ended with nothing measured: its hold is released, and what
      // it most likely cost is kept as an estimate, which counts for nothing.
      await host.spending().estimated(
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
      await hosting(host).report(job, {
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
      if (!host.blobs) throw new ModelError('media_storage')
      // Streamed across, never held: generated media can be long.
      let source = await objectBlobs(bucket(host), artifactsPrefix(job)).open!(
        artifact.address,
      )
      if (!source) throw new ModelError('inference_artifact')
      let saved = await stored(
        objectBlobs(host.blobs, host.prefix(found)),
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
    let { ask, found } = await completed(host, job)
    if (budgetRefusal(failure)) return
    let error = Object.assign(new Error(failure.reason), {
      name: failure.exception?.type ?? failure.code,
      stack: failure.exception?.stack ?? '',
    })
    // Tracker ingestion deduplicates occurrence identity; retries after a lost
    // queue acknowledgement retain one report rather than losing the failure.
    await host.report(error, {
      eid: derivedEid('inference-report|' + job.call + '|' + failure.code),
      at: (ask?.submitted as Comp | undefined)?.at as string | undefined,
      during: { app: found.app.eid, space: found.space.eid, entity: job.call },
      tags: { request: 'hosted model ' + failure.code, executor: job.executor },
    })
  },
})
