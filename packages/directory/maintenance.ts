import { BucketUnavailable } from '@yaks/blob'
import { Unavailable } from '@yaks/cloudflare/api'
import { looped, opaque } from '@yaks/durable-object/resets'
import { unheard } from '@yaks/graph/errors'

/** Whether a job's failure is a service that could not answer for now, which
 * its next run asks again, rather than a fault to report at once. The runtime
 * failing inside itself, or refusing a call as too deep, is one, and so is a
 * store that did not answer in time, which its door filed (@yaks/store/door
 * `StoreTimeout`). */
export let waits = (error: unknown): boolean =>
  error instanceof Unavailable || error instanceof BucketUnavailable ||
  unheard(error) || opaque(error) || looped(error) ||
  error instanceof Error && error.name == 'StoreTimeout'
