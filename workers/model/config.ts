// The executor's composition: its release name, which wrangler.toml gives the
// Worker and its Workflow too, and the provider plugins whose models a frozen
// call may name. Nothing else in the executor names one; a call's own options
// (FrozenInference `provider.with`) come from the kernel.
import { type Grant, granted } from '@yaks/egress'
import { executor, type ModelExecutor } from '@yaks/model/executor'
import * as openai from '@yaks/openai/provider'
import * as openrouter from '@yaks/openrouter/provider'

export let model: ModelExecutor<Grant> = executor({
  release: 'yak-model-v6',
  plugins: [{ facet: openai }, { facet: openrouter }],
  granted,
})
