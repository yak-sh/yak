/** An agent's host over a graph held in memory (@yaks/ram), with the words a
 * transcript is written in and no config, database or plugin to load. */
import { contextDoc } from '@yaks/context/vocab'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { effectDoc, effects } from '@yaks/effects'
import { fileDoc } from '@yaks/file/vocab'
import { type Graph, graph, identityEid } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { openaiDoc } from '@yaks/openai/vocab'
import { processDoc } from '@yaks/process/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { sessions } from '@yaks/session'
import { statusComputed } from '@yaks/session/state'
import { attemptComputed } from '../session/attempt.ts'
import { sessionDoc } from '@yaks/session/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { executionComputed } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

export let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  openaiDoc,
  sessionDoc,
  toolsDoc,
  contextDoc,
  taskDoc,
  edgeDoc,
  effectDoc,
  fileDoc,
  machineDoc,
  processDoc,
], [kernelKeywords, edgeKeywords])

/** A new host, as `agent()` takes one. */
export let memory = () => {
  let storage = ram(vocab, {
    number: true,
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
  return { g, fx, vocab, me, close: () => {} }
}
