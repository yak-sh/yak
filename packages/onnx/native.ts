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
let models = new Map<string, Session>()

let sizeOf = (size: number) =>
  Number.isSafeInteger(size) && size > 0 && size <= MODEL_LIMIT

let downloaded = async (url: URL) => {
  let response = await fetch(url, { signal: AbortSignal.timeout(45_000) })
  let size = Number(response.headers.get('content-length'))
  if (response.ok && response.body && sizeOf(size)) {
    return { size, stream: response.body }
  }
  await response.body?.cancel()
  throw new Error(`ONNX model response ${response.status} has no bounded body`)
}

let opened = async (url: URL) => {
  let { size } = await stat(url)
  if (!sizeOf(size)) throw new Error('ONNX model file exceeds its size limit')
  return { size, stream: createReadStream(url) }
}

let read = async (model: Model): Promise<Uint8Array<ArrayBuffer>> => {
  let url = new URL(model.url)
  let { size, stream } =
    await (url.protocol == 'file:' ? opened(url) : downloaded(url))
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

let session = async (model: Model) => {
  let held = models.get(model.sha256)
  if (held) return held
  if (models.size >= 2) {
    let [key, coldest] = models.entries().next().value!
    models.delete(key)
    await coldest.release()
  }
  let loaded = await InferenceSession.create(await read(model), {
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
export let run: Run = (() => {
  let tail: Promise<unknown> = Promise.resolve()
  return (model, inputs) => {
    let current = tail.then(async (): Promise<Tensors> => {
      let output = await (await session(model)).run(feeds(inputs))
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
})()
