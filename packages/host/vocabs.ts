// The vocabulary facets a config's plugins name, out of a generated loader's
// `vocabFacets` (vocab-load.ts, operator-load.ts): what a store's words are composed
// from before any of its graph facets loads.
import { chosen, type Config, facetsOf, given, used } from './config.ts'
import type { VocabFacet } from './facets.ts'
import type { Taken } from './words.ts'

/** Each plugin's vocabulary facet, beside its options and chosen words. */
export let vocabsOf = (
  config: Config,
  vocabFacets: Record<string, VocabFacet>,
): Taken<'vocab'> =>
  (config.plugins ?? []).flatMap((plug): Taken<'vocab'> => {
    let facets = facetsOf(plug)
    if (facets?.includes('vocab') === false) return []
    let plugin = used(plug), facet = vocabFacets[plugin]
    if (!facet) {
      // A plugin listed whole may declare no words (@yaks/markdown); one whose
      // entry names its words or its vocab facet must have them.
      if (!facets && !chosen(plug)?.length) return []
      throw new Error(`no vocabulary facet for ${plugin}`)
    }
    return [[facet, given(plug), plugin, chosen(plug), facetsOf(plug)]]
  })
