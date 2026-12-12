// A model that costs nothing and answers at once: a fixed reply for text, and
// a plain placeholder picture at the asked size for an image model. Tests use
// it in place of a provider, and a store, a builder or a script is pointed at
// it (provider `mock`) to run a whole book end to end without spending.

import type { ArtifactStore } from '@yaks/blob'
import { png } from '@yaks/blob/png'
import type { Answer, Listed, Model, Reply, Request } from '@yaks/model'

export type Mock = {
  /** where a placeholder picture is kept; returned as an image item without */
  store?: ArtifactStore
  /** what every text reply says (default `Mock reply.`) */
  text?: string
}

/** Names of the image models a request may keep when its provider is
 * switched to the mock. */
let IMAGE = /image|banana|imagen|dall-e|flux/i

let FREE = { input: 0, output: 0 }

/// isImage({ model: 'gpt-image-2.6-sunburst', items: [], tools: [] }) -> true
/// isImage({ model: 'gpt-6.3-astra', items: [], tools: [] }) -> false
/// isImage({ model: 'x', modalities: ['image'], items: [], tools: [] }) -> true
/** Whether `req` asks for a picture. */
export let isImage = (req: Request): boolean =>
  !!req.modalities?.includes('image') || IMAGE.test(req.model)

/// dimensions('2784x2176') -> [2784, 2176]
/// dimensions('auto') -> [1024, 1024]
/// dimensions(undefined) -> [1024, 1024]
/** The width and height a request's `input.size` asks for. */
export let dimensions = (size: unknown): [number, number] => {
  let m = /^(\d{1,4})x(\d{1,4})$/.exec(String(size))
  return m ? [Number(m[1]), Number(m[2])] : [1024, 1024]
}

/** A light grey picture `w` by `h` pixels, as PNG bytes. */
export let placeholder = (
  w: number,
  h: number,
): Promise<Uint8Array<ArrayBuffer>> =>
  png(w, h, new Uint8Array(w * h * 4).fill(224))

let answer = (type: Answer['type'], criteria: unknown): Answer =>
  type == 'choice'
    ? { type, choice: Object.keys(criteria ?? {})[0] ?? '' }
    : type == 'score'
    ? { type, score: 0 }
    : { type, noul: 1 }

/** The mock model: every reply free, reported as costing nothing. */
export let mock = ({ store, text = 'Mock reply.' }: Mock = {}): Model => {
  let model: Model = async (req) => {
    let id = 'mock-' + crypto.randomUUID()
    let reply: Reply = {
      id,
      model: req.model,
      items: [],
      usage: { input_tokens: 0, output_tokens: 0 },
      cost: 0,
      costReported: true,
    }
    if (isImage(req)) {
      let bytes = await placeholder(...dimensions(req.input?.size))
      if (store) {
        reply.artifacts = [{ ...await store(bytes, 'image/png'), call: id }]
      } else {
        reply.items = [{
          kind: 'image',
          bytes,
          mediaType: 'image/png',
          label: 'Mock picture',
        }]
      }
    } else {
      reply.items = [{ kind: 'assistant', text }]
      req.onText?.({ index: 0, text })
    }
    if (req.questions) {
      reply.answers = Object.fromEntries(
        Object.entries(req.questions).map((
          [name, q],
        ) => [name, answer(q.type, q.criteria)]),
      )
    }
    req.onFirst?.()
    return reply
  }
  let info = (name: string): Listed => ({
    name,
    label: 'Mock ' + name,
    modalities: [IMAGE.test(name) ? 'image' : 'text'],
    price: FREE,
  })
  model.info = (name) => Promise.resolve(info(name))
  return model
}
