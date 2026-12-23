// The ad networks yaks.app tells of what their clicks brought (conversions.ts):
// today Meta alone (meta-ads.ts).
import type { Env } from './env.ts'
import type { Conversion } from '@yaks/platform/platform-arrival'
import { type Network, tell } from './conversions.ts'
import { meta } from './meta-ads.ts'

export let NETWORKS: Network[] = [meta]

/** Tell the networks one conversion, as yak-front hands it over (index.ts
 * `Ads`). */
export let told = (env: Env, c: Conversion) => tell(env, c, NETWORKS)
