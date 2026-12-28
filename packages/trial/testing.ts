// A graph holding the trial vocabulary and what a round file names, for
// tests that load rounds.
import { aliasDoc, aliases } from '@yaks/alias'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { type Graph, graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { modelDoc } from '@yaks/model/vocab'
import { ram } from '@yaks/ram'
import { personaDoc } from '@yaks/persona'
import { loadVocab, type Vocab } from '@yaks/vocab'
import { trialDoc } from './vocab.ts'

// A persona's documents and a role's model, for what adopting writes: the
// `contains` edge is @yaks/task's, and `helper` @yaks/session's. The skill a
// round develops is @yaks/persona's.
/** The vocabulary {@link open}'s graph holds. */
export let vocab: Vocab = loadVocab([
  kernelDoc,
  keyDoc,
  aliasDoc,
  docDoc,
  edgeDoc,
  personaDoc,
  modelDoc,
  trialDoc,
  {
    $defs: {
      contains: { component: true, type: 'object', edge: true },
      helper: {
        component: true,
        type: 'object',
        properties: {
          persona: { type: 'string', ref: 'entity' },
          provider: { type: 'string', ref: 'entity' },
          model: { type: 'string', ref: 'entity' },
          effort: { type: 'string' },
        },
      },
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
  },
], [keyKeywords, edgeKeywords])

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
