// The graph plugin this package contributes: the module a host imports at
// `@yaks/code/graph`. It describes the vocabulary the graph is served with
// (./described.ts).

import type { Plugin } from '@yaks/graph'
import { describing } from './described.ts'

/** The served vocabulary's description, derived when read. */
export let plugins = (): Plugin[] => [describing]
