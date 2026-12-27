// Retain reports in the Cloudflare invocation that produced them.
import { waitUntil } from 'cloudflare:workers'
import { faults } from '@yaks/api'
import { caught } from '@yaks/workerd/defects'
import {
  entry as entering,
  instrument as tracking,
  observed as observing,
} from '@yaks/workerd/defects-runtime'
import { timedOut } from '@yaks/platform/routes'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'

faults((error, where, tags) => caught(error, { ...tags, request: where }))

export let observed: ReturnType<typeof observing> = observing(
  waitUntil,
  timedOut,
)
export let entry: ReturnType<typeof entering> = entering(observed)
export let instrument: ReturnType<typeof tracking> = tracking(
  entry,
  PLATFORM_OBJECT,
)
