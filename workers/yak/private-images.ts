import { Refused } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import { type Model, ModelError } from '@yaks/model'
import type { Served } from '@yaks/session'
import { privateModels } from './config.ts'
import { ready } from './providers.ts'

export let privateImagesReady = (env: object): boolean =>
  ready(env, 'openai', privateModels)

// Only the private resolver can authorize a model to read original photos.
let approved = new WeakSet<Model>()

export let privateImages = (resolved: Served): Served => {
  if (
    resolved.provider !== identityEid('provider', ['openai']) ||
    resolved.executor
  ) {
    throw new ModelError('provider', 'Private photo processing uses OpenAI.')
  }
  approved.add(resolved.model)
  return resolved
}

export let requirePrivateImages = (model: Model) => {
  if (!approved.has(model)) {
    throw new Refused('Order photos require private photo processing.')
  }
}
