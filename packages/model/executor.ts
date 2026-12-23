/**
 * `@yaks/model/executor`: hosted inference run by a Worker of its own, over a
 * Workflow and a private bucket. {@link executor} is made of what its Worker's
 * config says: the release name accepted calls are pinned to, the provider
 * plugins it serves, and how a request goes out with the credentials its
 * kernel granted. Generation policy is `infer`'s (./inference.ts).
 *
 * @module
 */
import { type Bucket, objectBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import {
  type FrozenInference,
  infer,
  type Inference,
  type InferenceHost,
  type InferenceKernel,
  type InferenceReceipt,
  type Lent,
  type MediaReceipt,
  type Model,
  ModelError,
  type ProviderFacet,
  sourcedBytes,
  thawedRequest,
} from './mod.ts'
import { providerNames } from './providers.ts'

/** Only references appear in Workflow parameters or results. */
export type WorkflowBinding = {
  create: (options: { id: string; params: Inference }) => Promise<unknown>
  get: (id: string) => Promise<{ status: () => Promise<unknown> }>
}
export type Steps = {
  do: <T extends string | void>(
    name: string,
    config: {
      retries: { limit: number; delay: number; backoff: 'exponential' }
      timeout?: number
    },
    run: () => Promise<T>,
  ) => Promise<T>
}

/** The executor Worker's bindings. `Grant` is the credential its kernel
 * authorizes for one call. */
export type Env<Grant = unknown> = {
  INFERENCES: WorkflowBinding
  RECEIPTS: Pick<Bucket, 'head' | 'get' | 'put' | 'delete'>
  KERNEL?: InferenceKernel<Grant>
  VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
  /** The transport provider calls go out on, as the kernel's `MODEL_FETCH`:
   * the runtime's own where unset. */
  MODEL_FETCH?: typeof fetch
}

/** A provider plugin the executor composes: its `./provider` facet and the
 * options its config gives it. */
export type Plugin = { facet: ProviderFacet; with?: Record<string, unknown> }

/** What a Worker's config makes its executor of. */
export type Made<Grant> = {
  /** the name wrangler.toml gives the Worker and its Workflow */
  release: string
  plugins: readonly Plugin[]
  /** sends a request with the credentials granted to its call, as
   * @yaks/egress `granted` does */
  granted: (
    grants: readonly Grant[],
    request: Request,
    send?: typeof fetch,
  ) => Promise<Response>
}

export type ModelExecutor<Grant> = {
  release: string
  /** the provider names its plugins serve: the calls it can make, which the
   * kernel freezes for it and runs no other */
  serves: string[]
  /** Repeated submission creates or finds the same instance, including when
   * create succeeded but its acknowledgement was lost. */
  submit: (env: Env<Grant>, job: Inference) => Promise<void>
  /** Retry generation only through infer's durable submission guard.
   * Completion and reporting retry independently and return no payload to
   * Workflow storage. */
  run: (env: Env<Grant>, job: Inference, step: Steps) => Promise<string>
  host: (env: Env<Grant>) => InferenceHost
}

let validate = (release: string, job: Inference) => {
  if (
    !/^[\w-]{1,100}$/.test(job.call) || job.executor !== release ||
    job.request !== `inference/${release}/${job.call}/request` ||
    job.receipt !== `inference/${release}/${job.call}/receipt`
  ) {
    throw new ModelError('inference_identity', 'Invalid inference identity')
  }
}
type Kept = Pick<Env, 'RECEIPTS'>
let read = async <T>(env: Kept, key: string): Promise<T | undefined> => {
  let object = await env.RECEIPTS.get(key)
  return object
    ? JSON.parse(new TextDecoder().decode(await object.arrayBuffer())) as T
    : undefined
}
let save = async (env: Kept, key: string, value: unknown) => {
  let body = JSON.stringify(value)
  await env.RECEIPTS.put(key, body)
  // Receipts are the recovery evidence. A lost write acknowledgement cannot
  // be treated as delivery success.
  if (JSON.stringify(await read(env, key)) !== body) {
    throw new ModelError(
      'inference_storage',
      'Private inference receipt was not saved',
    )
  }
}
let frozen = async (
  env: Kept,
  release: string,
  job: Inference,
): Promise<FrozenInference> => {
  validate(release, job)
  let record = await read<FrozenInference>(env, job.request)
  if (!record || record.call !== job.call || record.executor !== job.executor) {
    throw new ModelError('inference_request', 'No matching frozen request')
  }
  return record
}
let kernel = <Grant>(env: Env<Grant>): InferenceKernel<Grant> => {
  if (!env.KERNEL) {
    throw new ModelError('unbound', 'The inference host is not bound')
  }
  return env.KERNEL
}

let submit = async <Grant>(
  env: Env<Grant>,
  release: string,
  job: Inference,
): Promise<void> => {
  await frozen(env, release, job)
  kernel(env)
  try {
    await env.INFERENCES.create({ id: job.call, params: job })
  } catch (error) {
    try {
      await (await env.INFERENCES.get(job.call)).status()
    } catch {
      throw error
    }
  }
}

// The model a frozen call names, from the first plugin serving it, lent this
// call's grants, receipts and artifact store.
let served = (
  plugins: readonly Plugin[],
  provider: FrozenInference['provider'],
  lent: Omit<Lent, 'key'>,
): Model => {
  for (let plugin of plugins) {
    let model = plugin.facet.providers?.(
      { ...lent, key: () => Promise.resolve(provider.key) },
      { ...plugin.with, ...provider.with },
    )[provider.name]
    if (model) return model
  }
  throw new ModelError('inference_provider', 'No provider ' + provider.name)
}

let host = <Grant>(
  env: Env<Grant>,
  { release, plugins, granted }: Made<Grant>,
): InferenceHost => {
  let mediaKey = (job: Inference) =>
    `inference/${job.executor}/${job.call}/media`
  let media = (job: Inference) => ({
    read: () => read<MediaReceipt>(env, mediaKey(job)),
    save: (receipt: MediaReceipt) => save(env, mediaKey(job), receipt),
  })
  return {
    read: (job) => read<InferenceReceipt>(env, job.receipt),
    save: (job, receipt) => save(env, job.receipt, receipt),
    claim: async (job) => {
      let result = await kernel(env).claim(job)
      if ('refused' in result) {
        throw new ModelError(result.refused.code, result.refused.reason)
      }
      return result.claimed
    },
    submitted: (job) => kernel(env).submitted(job),
    checkpoint: (job, mark) => kernel(env).checkpoint(job, mark),
    recoverable: async (job) => {
      let receipt = await media(job).read()
      return !!receipt &&
        (receipt as MediaReceipt & { complete?: boolean }).complete !== false
    },
    request: async (job) => {
      let { request } = await frozen(env, release, job)
      return thawedRequest(request, (source) => kernel(env).read(job, source))
    },
    model: async (job): Promise<Model> => {
      let record = await frozen(env, release, job)
      let send: typeof fetch = async (input, init) =>
        granted(
          await kernel(env).grants(job),
          new Request(input, init),
          env.MODEL_FETCH,
        )
      return served(plugins, record.provider, {
        fetch: send,
        refresh: () => Promise.resolve(undefined),
        store: artifactStore(objectBlobs(env.RECEIPTS, 'artifacts/')),
        env: () => undefined,
        receipts: media(job),
      })
    },
  }
}

/** Work admitted by weight, up to `room` at once in this isolate; work
 * heavier than the room runs alone. */
export let admission = (
  room: number,
): <T>(weight: number, work: () => Promise<T>) => Promise<T> => {
  let held = 0
  let waiting: (() => void)[] = []
  return async <T>(weight: number, work: () => Promise<T>): Promise<T> => {
    let w = Math.min(Math.max(weight, 0), room)
    while (held > 0 && held + w > room) {
      await new Promise<void>((wake) => waiting.push(wake))
    }
    held += w
    try {
      return await work()
    } finally {
      held -= w
      for (let wake of waiting.splice(0)) wake()
    }
  }
}

// An isolate holds an image call's references several times over: their
// bytes, the provider's request body and its answer. Two calls with two 5 MB
// references each overran its 128 MB (yak-model-v2, 15:14:34Z Dec 10). Calls
// are admitted by their frozen request's size and the bytes its sources hold,
// a heavy one alone; text calls, kilobytes each, run side by side.
let admit = admission(8 * 1024 * 1024)
let weight = async (env: Kept, release: string, job: Inference) => {
  let size = (await env.RECEIPTS.head(job.request))?.size ?? 0
  return size && size + sourcedBytes((await frozen(env, release, job)).request)
}

let run = async <Grant>(
  env: Env<Grant>,
  made: Made<Grant>,
  job: Inference,
  step: Steps,
): Promise<string> => {
  let { release } = made
  validate(release, job)
  let retry = {
    retries: { limit: 5, delay: 5000, backoff: 'exponential' as const },
  }
  let receipt: string
  try {
    receipt = await step.do(
      'generation',
      { ...retry, timeout: 30 * 60 * 1000 },
      async () =>
        admit(
          await weight(env, release, job),
          () => infer(job, host(env, made)),
        ),
    )
  } catch (error) {
    // Exhausted recovery must wake the original ask with a final outcome.
    // Provider/media evidence stays private and intact for later accounting.
    receipt = await step.do('interrupted receipt', retry, async () => {
      let h = host(env, made)
      if (!await h.read(job)) {
        await h.save(job, {
          call: job.call,
          failure: {
            code: 'inference_interrupted',
            interrupted: true,
            reason: error instanceof Error ? error.message : String(error),
            ...error instanceof Error
              ? { exception: { type: error.name, stack: error.stack } }
              : {},
          },
        })
      }
      return job.receipt
    })
  }
  try {
    await step.do('delivery', retry, () => kernel(env).delivered(job))
  } catch (error) {
    await step.do(
      'delivery failure report',
      retry,
      () =>
        kernel(env).report(job, {
          code: 'inference_delivery',
          interrupted: false,
          reason: error instanceof Error ? error.message : String(error),
          ...error instanceof Error
            ? { exception: { type: error.name, stack: error.stack } }
            : {},
        }),
    )
    throw error
  }
  await step.do('report', retry, async () => {
    let saved = await read<InferenceReceipt>(env, receipt)
    if (saved?.failure) await kernel(env).report(job, saved.failure)
  })
  return receipt
}

/** The executor its Worker's config makes. */
export let executor = <Grant>(made: Made<Grant>): ModelExecutor<Grant> => ({
  release: made.release,
  serves: made.plugins.flatMap(({ facet, with: options }) =>
    providerNames({ facet, options: options ?? {} })
  ),
  submit: (env, job) => submit(env, made.release, job),
  run: (env, job, step) => run(env, made, job, step),
  host: (env) => host(env, made),
})
