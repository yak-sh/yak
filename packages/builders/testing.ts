// A small graph in memory exercises the binding tree and the same tool runner
// that handles a builder's call in a host.

import { loadVocab, pick, type Vocab, type VocabDoc } from '@yaks/vocab'
import {
  type Graph,
  graph,
  identityEid,
  type Storage,
  type Tool,
} from '@yaks/graph'
import { isPromise } from '@yaks/fp'
import { type Effects, effects } from '@yaks/effects'
import { docDoc, docs } from '@yaks/doc'
import { ram } from '@yaks/ram'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { artifactDoc } from '@yaks/blob/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model'
import { wakeDoc } from '@yaks/wake'
import { sessionDerived, sessionDoc, sessions } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { executionComputed, type Runner, runner } from '@yaks/tools'
import { attemptComputed } from '../session/attempt.ts'
import { statusComputed } from '../session/state.ts'
import type { Opts } from '@yaks/sqlite'
import { preparedStore, type Snapshot, snapshot } from '../sqlite/testing.ts'
import { builderDoc, derived } from './vocab.ts'
import { type Options } from './build.ts'
import { plugins } from './graph.ts'
import { watches } from './effects.ts'
import { modelTool } from './model.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    project: {
      component: true,
      type: 'object',
      kind: true,
      properties: { name: { type: 'string' } },
    },
    cites: {
      component: true,
      type: 'object',
      edge: true,
      properties: { hash: { type: 'string' } },
    },
    verified: { component: true, type: 'object' },
    references: { component: true, type: 'object', edge: 'referenced' },
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
      },
    },
  },
}

// The builders' vocabulary with the `more` documents: one for each.
let workshops = new Map<string, Vocab>()
export let workshop = (more: VocabDoc[] = []): Vocab => {
  let key = JSON.stringify(more)
  let got = workshops.get(key) ?? loadVocab([
    docDoc,
    edgeDoc,
    keyDoc,
    artifactDoc,
    modelDoc,
    wakeDoc,
    pick(kernelDoc, ['completed', 'interrupted', 'failed']),
    sessionDoc,
    toolsDoc,
    builderDoc,
    doc,
    ...more,
  ], [edgeKeywords, keyKeywords])
  workshops.set(key, got)
  return got
}

export let noon = (): string => '2026-09-19T12:00:00.000Z'
export let ids = {
  builder: 'z-builder',
  source: 'z-source',
  model: identityEid('model', ['builder-test']),
  work: 'p-work',
}

export type Workshop = {
  g: Graph
  vocab: Vocab
  fx: Effects
  runner: Runner
  failed: unknown[]
}

type Kept = (vocab: Vocab) => Storage

/** A graph's rows in a Map, for a case that reads no property builders
 * computes in SQL. */
let memory: Kept = (vocab) =>
  ram(vocab, {
    number: true,
    computed: { ...executionComputed, ...attemptComputed, ...statusComputed },
  })

let schemas = new WeakMap<Vocab, { base: Opts; from: Snapshot }>()
/** An in-memory SQLite database, which also answers `built.current`,
 * `build.outdated` and `build.cost`. */
let sqlite: Kept = (vocab) => {
  let held = schemas.get(vocab)
  if (!held) {
    let base = { derived: { ...sessionDerived(vocab), ...derived(vocab) } }
    held = { base, from: snapshot(vocab, base) }
    schemas.set(vocab, held)
  }
  return preparedStore(vocab, held.base, held.from)
}

export let shop = async (
  o: Omit<Options, 'vocab'> = {},
  more: VocabDoc[] = [],
  tools: Tool[] = [],
  kept: Kept = sqlite,
): Promise<Workshop> => {
  let vocab = workshop(more)
  let failed: unknown[] = []
  let fx = effects(vocab, {
    write: (b) => g.apply(b, { trusted: true }),
    report: (err) => void failed.push(err),
  })
  let db = kept(vocab)
  // A Durable Object's transaction commits when its body returns, so a body
  // that went async there commits half way (@yaks/sqlite `unit`). This store
  // waits for one, so it is told here among `failed`.
  let tx = db.tx
  db.tx = (body, o) =>
    tx((t) => {
      let out = body(t)
      if (isPromise(out)) failed.push(new Error('a transaction went async'))
      return out
    }, o)
  let g = graph({
    storage: db,
    vocab,
    plugins: [
      ...plugins(null, { tools: o.tools, report: o.report }),
      fx,
      docs(),
      edges(vocab),
      keys(vocab),
      sessions(),
    ],
  })
  let run = runner(g, { tools: [modelTool(), ...tools] })
  fx.handle(watches({ ...o, vocab }))
  await run.ensure()
  await g.apply([
    { entity: { eid: ids.model }, model: { name: 'builder-test' } },
    { entity: { eid: ids.work }, project: { name: 'Work' } },
  ])
  return { g, vocab, fx, runner: run, failed }
}

/** {@link shop} over {@link memory}: a few milliseconds a case, a fifth of
 * what SQLite takes. */
export let ramShop = (
  o: Omit<Options, 'vocab'> = {},
  more: VocabDoc[] = [],
  tools: Tool[] = [],
): Promise<Workshop> => shop(o, more, tools, memory)
