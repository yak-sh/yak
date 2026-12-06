// A graph holding the trial vocabulary and what a round file names, for
// tests that load rounds.
import { aliasDoc, aliases } from '@yaks/alias'
import { docDoc } from '@yaks/doc'
import { type Graph, graph } from '@yaks/graph'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { modelDoc } from '@yaks/model/vocab'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { trialDoc } from './vocab.ts'

let vocab = loadVocab([keyDoc, aliasDoc, docDoc, modelDoc, trialDoc, {
  $defs: {
    skill: { component: true, type: 'object' },
    content: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
    using: {
      component: true,
      type: 'object',
      properties: {
        provider: { type: 'string', ref: 'entity' },
        model: { type: 'string', ref: 'entity' },
        effort: { type: 'string' },
      },
    },
  },
}], [keyKeywords])

/** A fresh graph in memory, installed. */
export let open = async (): Promise<Graph> => {
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [keys(vocab), aliases()],
  })
  await g.install()
  return g
}
