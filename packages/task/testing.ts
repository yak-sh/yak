// Shared test fixtures (not part of the published package — see deno.json): a
// small team's to-do list, written as a vocabulary.
//
// The team writes `doc{title}` on everything and files its tasks under
// projects. That `doc` is @yaks/doc's, loaded beside this package's rather than
// declared again here — which is also the composition the README teaches. The
// storage is @yaks/ram, which is how a page or a test composes this package: a
// Map holding the bundles, with the same apply() and the same query grammar as
// a database.

import { loadVocab, pick, type Vocab, type VocabDoc } from '@yaks/vocab'
import { type Graph, graph, type Storage } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docDoc, docs } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { kernel, kernelDoc } from '@yaks/kernel'
import { projectDoc, projects } from '@yaks/project'
import { taskDoc } from './comp.ts'
import { tasks } from './plugin.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    person: {
      component: true,
      type: 'object',
      kind: true,
      properties: { name: { type: 'string' } },
    },
    // A lease, which this vocabulary gives no rung: a claimed task is open.
    claim: {
      component: true,
      type: 'object',
      properties: {
        person: { type: 'string', ref: 'person', death: 'cascade' },
        session: { type: 'string', ref: 'entity', death: 'release' },
      },
    },
  },
}

/** The team's vocabulary: this package's components, the kernel's completion and cancellation
 * marks, the portfolio they are filed in (@yaks/project), `doc`, edges, and
 * their own. */
export let team: Vocab = loadVocab(
  [
    docDoc,
    edgeDoc,
    pick(kernelDoc, ['completed', 'cancelled', 'decided', 'proposed']),
    taskDoc,
    projectDoc,
    doc,
  ],
  [edgeKeywords],
)

/** A fresh in-memory storage over that vocabulary. */
export let store = (): Storage => ram(team, { number: true })

/** A graph over a fresh store, with the kernel, edge and task plugins
 * loaded. */
export let teamGraph = (
  storage: Storage = store(),
): { g: Graph; storage: Storage } => ({
  g: graph({
    storage,
    vocab: team,
    plugins: [docs(), kernel(), edges(team), tasks(), projects(team)],
  }),
  storage,
})
