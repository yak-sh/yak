// The graph plugins this package contributes: the module a server imports at
// `@yaks/provenance/graph`. The stamps are @yaks/graph's own; these keep who
// wrote the words a row still holds, and which model's turn wrote a component.
import type { Plugin } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { authorship } from './tracker.ts'
import { turns } from './turn.ts'

/** Attribution of every value, and the properties a model's turn fills. */
export let plugins = ({ vocab }: { vocab: Vocab }): Plugin[] => [
  ...vocab.comp('authorship') ? [authorship(vocab)] : [],
  ...turns(vocab),
]
