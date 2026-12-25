import { Refused } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import { type Model, ModelError } from '@yaks/model'
import type { Served } from './mod.ts'
// Only the private resolver can authorize a model to read original photos.
let approved = new WeakSet<Model>()

export let privateImages = (resolved: Served): Served => {
  if (resolved.provider !== identityEid('provider', ['openai'])) {
    throw new ModelError('provider', 'Private photo processing uses OpenAI.')
  }
  approved.add(resolved.model)
  return resolved
}

export let requirePrivateImages = (model: Model): void => {
  if (!approved.has(model)) {
    throw new Refused('Order photos require private photo processing.')
  }
}
