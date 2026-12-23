// The implementations of the tools ./space.vocab.json declares, each acting as
// the caller whose reach (./reach.ts) the host lends.
import type { Runs } from '@yaks/graph/tools'
import type { Reach } from './reach.ts'
import { searchRuns } from './search-console.ts'

export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  ...searchRuns(reach),
})
