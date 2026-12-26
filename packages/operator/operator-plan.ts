/**
 * How the Operator's store is composed from its config
 * (./operator-config.ts) through @yaks/host, with facets from a host's loader.
 *
 * @module
 */
import type { Load, VocabFacet } from '@yaks/host'
import { type Config, used } from '@yaks/host/config'
import type { Assembly } from '@yaks/host/assembly'
import { vocabsOf } from '@yaks/host/vocabs'
import { type Words, wordsOf } from '@yaks/host/words'
import { planned } from '@yaks/durable-object/compose'
import { able, quiet } from '@yaks/platform/space-steps'

/** The words `config` names, read without loading any graph facet. */
export let wordsFor = (
  config: Config,
  vocabFacets: Record<string, VocabFacet>,
): Words =>
  wordsOf(vocabsOf(config, vocabFacets), undefined, { implicit: false })

// What the store serves: its graph, its plugins' routes, and the effects of the packages whose
// config names that facet, but those it leaves to its workers. The rest are
// the Operator's own code's to handle.
export let ROLES = ['graph', 'effects', 'web'] as const

/** `config`'s plan speaking `words`, made once it is first asked for. */
export let planFor =
  (config: Config, load: Load, words: Words): () => Promise<Assembly> =>
  async () => (await planned(config, load, ROLES)())(words)

/** `config` with the Operator's steps, tools and other effects left to its
 * `model` worker (@yaks/platform/space-steps). */
export let stepsAway = (config: Config): Config => ({
  ...config,
  workers: { ...config.workers, ...able },
})

/** `config` with only the effects nobody waits on left to that worker. */
export let quietAway = (config: Config): Config => ({
  ...config,
  workers: { ...config.workers, ...quiet },
})

/** `config` as it composes over memory, where a body stays the text it was
 * written as: nothing there reads an address back as its text, and no SQL
 * keeps a vector. */
export let inMemory = (config: Config): Config => ({
  facets: config.facets,
  authenticate: config.authenticate,
  plugins: config.plugins!
    .filter((plug) => used(plug) != '@yaks/embedding')
    .map((plug) =>
      used(plug) == '@yaks/blob' ? { use: used(plug), facets: ['vocab'] } : plug
    ),
})
