import { privateModels } from './config.ts'
import { ready } from './providers.ts'

export let privateImagesReady = (env: object): boolean =>
  ready(env, 'openai', privateModels)
