/** An agent's host over a graph held in memory (@yaks/ram), with the words a
 * transcript is written in and no config, database or plugin to load. */
import { artifactDoc, blobKeywords } from '@yaks/blob/vocab'
import { contextDoc } from '@yaks/context/vocab'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { effectDoc, type Effects, effects } from '@yaks/effects'
import { fileDoc } from '@yaks/file/vocab'
import { type Eid, type Graph, graph, identityEid } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { openaiDoc } from '@yaks/openai/vocab'
import { openrouterDoc } from '@yaks/openrouter/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { processDoc } from '@yaks/process/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram, type Store } from '@yaks/ram'
import { attemptComputed, sessions } from '@yaks/session'
import { HARNESS } from '@yaks/session/default'
import { statusComputed } from '@yaks/session/state'
import { sessionDoc } from '@yaks/session/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { executionComputed } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { topicDoc } from '@yaks/topic/vocab'
import { loadVocab, type Vocab } from '@yaks/vocab'
import { docs as harnessDocs } from './vocab.ts'

export let vocab: Vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  openaiDoc,
  openrouterDoc,
  sessionDoc,
  toolsDoc,
  contextDoc,
  artifactDoc,
  taskDoc,
  edgeDoc,
  effectDoc,
  fileDoc,
  machineDoc,
  processDoc,
  personaDoc,
  projectDoc,
  topicDoc,
  ...harnessDocs,
], [kernelKeywords, edgeKeywords, blobKeywords])

/** A new host, as `agent()` takes one. */
export let memory = (): {
  g: Graph
  fx: Effects
  vocab: Vocab
  me: Eid
  store: Store
  close: () => void
} => {
  let storage = ram(vocab, {
    computed: {
      ...attemptComputed,
      ...executionComputed,
      ...statusComputed,
    },
  })
  let me = identityEid('model', ['memory-host'])
  let fx = effects(vocab, {
    owner: me,
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g: Graph = graph({ storage, vocab, plugins: [sessions(), fx] })
  // What an agent lent no model asks, as a box's graph names its default.
  let provider = identityEid('provider', ['openai'])
  let model = identityEid('model', ['fake'])
  g.apply([
    { entity: { eid: provider }, provider: { name: 'openai' } },
    { entity: { eid: model }, model: { name: 'fake' } },
    {
      entity: { eid: identityEid('edge', [provider, 'serves', model]) },
      edge: { from: provider, to: model },
      serves: { name: 'fake' },
    },
    { entity: { eid: HARNESS }, using: { provider, model } },
  ], { trusted: true })
  return { g, fx, vocab, me, store: storage, close: () => {} }
}
