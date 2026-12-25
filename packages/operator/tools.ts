// The `@yaks/operator/tools` facet: a space's Operator and its conversations
// (./operator-tools.ts), and its screens (./screen-tools.ts), each over the
// reach a host lends its caller.
import type { Runs } from '@yaks/graph/tools'
import { type Operated, runs as operators } from './operator-tools.ts'
import { runs as screens, type Screening } from './screen-tools.ts'

export let runs = (
  host: unknown,
  options: { reach: Operated & Screening },
): Runs => ({ ...operators(host, options), ...screens(host, options) })
