// The `@yaks/fts/graph` facet: the words a write brought are told to whoever
// searches across stores (./telling.ts), once it has committed. A store lent no
// kernel that keeps lexicons tells nobody.
import type { Plugin } from '@yaks/graph'
import type { Telling } from './telling.ts'

/** What a stack lends this plugin. */
export type Options = {
  store?: { kernel?: { words?: Pick<Telling, 'wrote'> } }
}

/** The hook that tells a write's words. */
export let plugins = (_host: unknown, { store }: Options = {}): Plugin[] => {
  let words = store?.kernel?.words
  return words
    ? [{
      name: '@yaks/fts/lexicon',
      hooks: { effect: (bundles) => (words.wrote(bundles), bundles) },
    }]
    : []
}
