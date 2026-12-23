// The built-in pages, shared by the browsing app and its web facet.
import type { Vocab } from '@yaks/vocab'

export let recentQuery = (vocab: Vocab): string | undefined => {
  if (!vocab.prop('updated', 'at') || !vocab.prop('created', 'at')) {
    return undefined
  }
  let kinds = ['task', 'design', 'decision', 'mail']
    .filter((name) => vocab.comp(name)).map((name) => `.${name}`)
  if (!kinds.length) return undefined
  let noise = ['agent_step', 'entry'].filter((name) => vocab.comp(name))
    .map((name) => ` !${name}`).join('')
  return `(${kinds.join('|')})${noise} *`
}

export let builtinPages = (vocab: Vocab): string[] => [
  '/new',
  ...vocab.comp('favorite') ? ['/favorites'] : [],
  ...recentQuery(vocab) ? ['/recent'] : [],
  ...vocab.comp('session') ? ['/sessions'] : [],
  ...vocab.comp('_namespace') ? ['/map'] : [],
  ...vocab.comp('secret') ? ['/config'] : [],
]
