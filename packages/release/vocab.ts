// The `@yaks/release/vocab` facet: the work a directory of apps owes its
// releases (./effects.ts).
import type { VocabDoc } from '@yaks/vocab'
import { docs as appTools } from './app-tools-vocab.ts'

export { docs } from './owed-vocab.ts'

/** The tools that make, release and inspect an app (./app-tools.ts), taken by
 * name: they need the reach a host lends. */
export let named: VocabDoc[] = appTools
