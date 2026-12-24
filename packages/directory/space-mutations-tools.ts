// The connector's space tools. The host lends identity, admission and I/O;
// the tool decides what to change and what a person needs to hear back.
import type { Runs } from '@yaks/graph/tools'
import type { SpaceReach } from '@yaks/platform/space-reach'
export type { SpaceReach } from '@yaks/platform/space-reach'
import { runs as settings } from './space-settings-tools.ts'
import { runs as selling } from '@yaks/platform/space-selling-tools'
import { runs as trash } from './space-trash-tools.ts'
/** The implementations for yak/spaces. */
export let runs = (
  _host: unknown,
  { reach }: { reach: { spaces: SpaceReach } },
): Runs => ({
  ...settings(reach.spaces),
  ...trash(reach.spaces),
  ...selling(reach.spaces),
})
