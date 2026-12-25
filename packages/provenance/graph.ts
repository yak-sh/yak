// The graph plugins this package contributes: the module a server imports at
// `@yaks/provenance/graph`. The stamps are @yaks/graph's own; these keep who
// wrote the words a row still holds, and which model's turn wrote a component.
import type { Plugin } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { authorship } from './tracker.ts'
import { turns } from './turn.ts'

/** Attribution of values, and the properties a model's turn fills. With
 * `journaled` set, a component the host's journal keeps no history of
 * (`journal: false`, or `except` on the row it stands in) has no attribution
 * either. */
export let plugins = (
  { vocab }: { vocab: Vocab },
  options: Record<string, unknown> = {},
): Plugin[] => [
  ...vocab.comp('authorship')
    ? [authorship(
      vocab,
      options.journaled === true
        ? (comp, row) => {
          let c = vocab.comp(comp)
          return c?.journal !== false &&
            !c?.unjournaled?.some((marker) => row[marker] != null)
        }
        : undefined,
    )]
    : [],
  ...turns(vocab),
]
