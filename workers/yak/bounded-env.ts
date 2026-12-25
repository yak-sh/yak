// The kernel's bindings for work it does for a store's workers. Nothing restarts
// this Worker as a stalled Store restarts itself, so a bucket or queue call that
// never answers is filed and fails the effect, which its worker tries again.
import {
  BUCKET_WAITS,
  RELAYED_QUEUE_WAITS,
} from '@yaks/durable-object/binding-waits'
import { answering } from '@yaks/workerd/stalls'
import type { Env } from './env.ts'

/** The fault such a call is filed under. */
export let EFFECT_STALL = 'effect stalled'

// One for each env: what an isolate keeps by its env (keys, the model
// catalogue) is kept by this.
let made = new WeakMap<Env, Env>()
// The queues bounded here, by which an env laid over a bounded one
// (platform-keys.ts `keysOn`) is known: bounded again, it would file each stall
// twice.
let queues = new WeakSet<object>()

/** `env`, each call on its buckets and its queue answered within its wait. */
export let boundedEnv = (env: Env): Env => {
  if (env.ERRORS && queues.has(env.ERRORS)) return env
  let held = made.get(env)
  if (!held) {
    held = answering(
      env,
      {
        MODEL_RECEIPTS: BUCKET_WAITS,
        BLOBS: BUCKET_WAITS,
        ERRORS: RELAYED_QUEUE_WAITS,
      },
      { fault: EFFECT_STALL },
      env.CLOCK,
    )
    made.set(env, held)
    if (held.ERRORS) queues.add(held.ERRORS)
  }
  return held
}
