// OpenAI documents these two releases for image edits on a ZDR project.
// https://developers.openai.com/api/docs/guides/your-data#v1images
import { Refused } from '@yaks/graph/errors'
import { type Model, ModelError } from '@yaks/model'
import type { Served } from '@yaks/session'
import { families } from '@yaks/platform/app-models'
import type { Env } from './env.ts'

let edits = new Set(['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare'])
let supported = (name: string) =>
  edits.has(name) || families.astra[1].test(name)

export let privateImagesReady = (env: Partial<Env>): boolean => {
  let key = env.OPENAI_ZDR_API_KEY?.trim()
  return !!key && ![
    env.OPENAI_API_KEY,
    env.OPENAI_MODELS_KEY,
    env.OPENAI_OPERATOR_API_KEY,
    env.OPENAI_VOICE_KEY,
  ].includes(key)
}

// Only the provider resolved on the dedicated credential, without an executor
// that freezes input bytes, may read an order's private references.
let approved = new WeakSet<Model>()

export let privateImages = (resolved: Served): Served => {
  if (!supported(resolved.name) || resolved.executor || !resolved.provider) {
    throw new ModelError(
      'provider',
      'Choose a model with Zero Data Retention.',
    )
  }
  approved.add(resolved.model)
  return resolved
}

export let requirePrivateImages = (model: Model, name: string) => {
  if (!approved.has(model) || !supported(name)) {
    throw new Refused('Private reference images require Zero Data Retention.')
  }
}
