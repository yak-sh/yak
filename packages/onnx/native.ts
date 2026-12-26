import { AttemptFailure, call, type Options } from '@yaks/outside'
import { backoff, passing } from '@yaks/outside/http'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import * as ort from 'onnxruntime-node'
import type { Model, Run, Tensor, Tensors } from './mod.ts'

type Session = {
  run: (inputs: Tensors) => Promise<Tensors>
  release: () => Promise<void>
}

let { InferenceSession, Tensor: NativeTensor } = ort as unknown as {
  InferenceSession: {
    create: (bytes: Uint8Array, options: {
      executionProviders: string[]
      intraOpNumThreads: number
      interOpNumThreads: number
    }) => Promise<Session>
  }
  Tensor: new (
    type: Tensor['type'],
    data: Tensor['data'],
    dims: Tensor['dims'],
  ) => Tensor
}

let MODEL_LIMIT = 512 * 1024 * 1024

let sizeOf = (size: number) =>
  Number.isSafeInteger(size) && size > 0 && size <= MODEL_LIMIT

let downloaded = async (url: URL, signal: AbortSignal, go: typeof fetch) => {
  let response = await go(url, { signal })
  let size = Number(response.headers.get('content-length'))
  if (response.ok && response.body && sizeOf(size)) {
    return { size, stream: response.body }
  }
  await response.body?.cancel().catch(() => {})
  throw new AttemptFailure({
    response,
    error: new Error(
      `ONNX model response ${response.status} has no bounded body`,
    ),
  })
}

let joined = async function* (files: URL[]) {
  for (let file of files) yield* createReadStream(file)
}

let opened = async (url: URL, pieces?: number) => {
  let files = pieces
    ? Array.from({ length: pieces }, (_, i) => new URL(`${url.href}.${i}`))
    : [url]
  let sizes = await Promise.all(files.map(async (f) => (await stat(f)).size))
  let size = sizes.reduce((a, b) => a + b, 0)
  if (!sizeOf(size)) throw new Error('ONNX model file exceeds its size limit')
  return { size, stream: joined(files) }
}

let verified = async (
  model: Model,
  { size, stream }: Awaited<ReturnType<typeof opened | typeof downloaded>>,
): Promise<Uint8Array<ArrayBuffer>> => {
  let bytes = new Uint8Array(size), at = 0
  for await (let part of stream) {
    bytes.set(part, at)
    at += part.length
  }
  if (
    at != size ||
    createHash('sha256').update(bytes).digest('hex') != model.sha256
  ) {
    throw new Error('ONNX model digest does not match')
  }
  return bytes
}

let read = async (model: Model, go: typeof fetch, outside: Options) => {
  let url = new URL(model.url)
  if (url.protocol == 'file:') {
    return await verified(model, await opened(url, model.pieces))
  }
  return await call(
    {
      service: 'onnx-model-host',
      name: 'download-model',
      replay: { kind: 'read' },
      ...backoff([250]),
      attemptTimeout: 45_000,
      totalTimeout: 90_000,
      transient: ({ error, response }) =>
        response instanceof Response
          ? passing(response.status)
          : error instanceof TypeError ||
            error instanceof DOMException && error.name == 'TimeoutError',
    },
    async (signal) => verified(model, await downloaded(url, signal, go)),
    outside,
  )
}

let session = async (
  models: Map<string, Session>,
  model: Model,
  go: typeof fetch,
  outside: Options,
) => {
  let held = models.get(model.sha256)
  if (held) return held
  if (models.size >= 3) {
    let [key, coldest] = models.entries().next().value!
    models.delete(key)
    await coldest.release()
  }
  let loaded = await InferenceSession.create(await read(model, go, outside), {
    executionProviders: ['cpu'],
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  })
  models.set(model.sha256, loaded)
  return loaded
}

let feeds = (inputs: Tensors): Tensors =>
  Object.fromEntries(
    Object.entries(inputs).map(([name, tensor]) => [
      name,
      new NativeTensor(tensor.type, tensor.data, tensor.dims),
    ]),
  )

/** CPU inference with a small session cache. Serialize execution so a model
 * being evicted cannot still have a call using its session. */
export let inference = (
  go: typeof fetch = fetch,
  outside: Options = {},
): Run => {
  let models = new Map<string, Session>()
  let tail: Promise<unknown> = Promise.resolve()
  return (model, inputs) => {
    let current = tail.then(async (): Promise<Tensors> => {
      let output = await (await session(models, model, go, outside)).run(
        feeds(inputs),
      )
      return Object.fromEntries(
        Object.entries(output).map(([name, t]) => [
          name,
          { type: t.type, dims: t.dims, data: t.data },
        ]),
      )
    })
    tail = current.catch(() => {})
    return current
  }
}

/** The native CPU runner. */
export let run: Run = inference()
