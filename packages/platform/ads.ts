// The ad networks yaks.app tells of what their clicks brought (conversions.ts):
// today Meta alone (meta-ads.ts).
import type { Conversion } from './platform-arrival.ts'
import { type Network, tell } from './conversions.ts'
import { meta, type MetaSettings } from './meta-ads.ts'

/** What the host sets for the networks: each one's own settings. */
export type AdSettings = MetaSettings

/** Every network told. */
export let NETWORKS: Network<AdSettings>[] = [meta]

/** Tell the networks one conversion. */
export let told = (settings: AdSettings, c: Conversion): Promise<void> =>
  tell(settings, c, NETWORKS)
