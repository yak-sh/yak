// Cloudflare inheritance is confined to these two runtime entrypoints.
import { WorkerEntrypoint, WorkflowEntrypoint } from 'cloudflare:workers'
import type { Grant } from '@yaks/egress'
import { type Inference, ModelError } from '@yaks/model'
import type { Env as Bindings, Steps } from '@yaks/model/executor'
import { model } from './config.ts'

type Env = Bindings<Grant>

export class InferenceWorkflow extends WorkflowEntrypoint<Env, Inference> {
  override run(event: { payload: Inference; instanceId: string }, step: Steps) {
    if (event.instanceId !== event.payload.call) {
      throw new ModelError('inference_identity')
    }
    return model.run(this.env, event.payload, step)
  }
}

export default class ModelExecutor extends WorkerEntrypoint<Env> {
  submit(job: Inference) {
    return model.submit(this.env, job)
  }
  version() {
    return { executor: model.release, ...this.env.VERSION_METADATA }
  }
  override fetch() {
    return new Response('Not found', { status: 404 })
  }
}
