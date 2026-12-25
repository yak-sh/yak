/** An agent's host over a graph held in memory (@yaks/ram), with the words a
 * transcript is written in and no config, database or plugin to load. */
import { type Blobs, memoryBlobs } from '@yaks/blob/store'
import { aliases } from '@yaks/alias'
import { aliasDoc } from '@yaks/alias/vocab'
import { artifactDoc, blobKeywords } from '@yaks/blob/vocab'
import { contextDoc } from '@yaks/context/vocab'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { effectDoc, type Effects, effects } from '@yaks/effects'
import { fileDoc } from '@yaks/file/vocab'
import type { Host } from '@yaks/host'
import { gitDoc } from '@yaks/git/vocab'
import {
  type Eid,
  type Graph,
  graph,
  identityEid,
  type Plugin,
} from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { keys } from '@yaks/key'
import { keyDoc, keyKeywords } from '@yaks/key/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { mcpDoc } from '@yaks/mcp-client/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { openaiDoc } from '@yaks/openai/vocab'
import { openrouterDoc } from '@yaks/openrouter/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { processDoc } from '@yaks/process/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram, type Store } from '@yaks/ram'
import { ramVault, type Vault } from '@yaks/secrets/vault'
import { secretsDoc } from '@yaks/secrets/vocab'
import { attemptComputed, sessions } from '@yaks/session'
import { HARNESS } from '@yaks/session/default'
import { statusComputed } from '@yaks/session/state'
import { sessionDoc } from '@yaks/session/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { executionComputed } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { topicDoc } from '@yaks/topic/vocab'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { docs as harnessDocs } from './vocab.ts'

let DOCS: VocabDoc[] = [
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
  notifyDoc,
  personaDoc,
  projectDoc,
  topicDoc,
  keyDoc,
  aliasDoc,
  secretsDoc,
  mcpDoc,
  gitDoc,
  ...harnessDocs,
]
let loaded = (more: VocabDoc[] = []): Vocab =>
  loadVocab(
    [...DOCS, ...more],
    [kernelKeywords, edgeKeywords, blobKeywords, keyKeywords],
  )

export let vocab: Vocab = loaded()

/** A new host, as `agent()` takes one. A test that needs more of a box's graph
 * names the other packages' words in `docs` and their plugins in `plugins`. */
export let memory = (
  more: { docs?: VocabDoc[]; plugins?: (vocab: Vocab) => Plugin[] } = {},
): {
  g: Graph
  fx: Effects
  vocab: Vocab
  me: Eid
  store: Store
  vault: Vault
  artifacts: Blobs
  gone: (holder: Eid) => Promise<boolean>
  sandboxes: NonNullable<Host['sandboxes']>
  close: () => void
} => {
  let words = more.docs ? loaded(more.docs) : vocab
  let storage = ram(words, {
    computed: {
      ...attemptComputed,
      ...executionComputed,
      ...statusComputed,
    },
  })
  let me = identityEid('model', ['memory-host'])
  let fx = effects(words, {
    owner: me,
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g: Graph = graph({
    storage,
    vocab: words,
    plugins: [
      ...more.plugins?.(words) ?? [],
      keys(words),
      aliases(),
      sessions(),
      fx,
    ],
  })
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
  return {
    g,
    fx,
    vocab: words,
    me,
    store: storage,
    vault: ramVault(),
    artifacts: memoryBlobs(),
    gone: () => Promise.resolve(false),
    // A helper's default sandbox is recorded and never provisioned.
    sandboxes: {
      request: async (id) => {
        await g.apply([{ entity: { eid: id }, workspace: {} }], {
          trusted: true,
        })
        return id
      },
    },
    close: () => {},
  }
}
