// The kernel's bindings for work it does for a store's workers. Nothing restarts
// this Worker as a stalled Store restarts itself, so a bucket or queue call that
// never answers is filed and fails the effect, which its worker tries again.
import {
  BUCKET_WAITS,
  RELAYED_QUEUE_WAITS,
} from '@yaks/durable-object/binding-waits'
import type { Clock } from '@yaks/fp'
import { answering } from './stalls.ts'

/** The bindings bounded here, by the names a Worker gives them. */
type Env = { ERRORS?: object; CLOCK?: Clock }

/** The fault such a call is filed under. */
export let EFFECT_STALL = 'effect stalled'

// One for each env: what an isolate keeps by its env (keys, the model
// catalogue) is kept by this.
let made = new WeakMap<object, object>()
// The queues bounded here, by which an env laid over a bounded one
// (@yaks/connections/platform-keys `keysOn`) is known: bounded again, it would file each stall
// twice.
let queues = new WeakSet<object>()

/** `env`, each call on its buckets and its queue answered within its wait. */
export let boundedEnv = <E extends Env>(env: E): E => {
  if (env.ERRORS && queues.has(env.ERRORS)) return env
  let held = made.get(env) as E | undefined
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
