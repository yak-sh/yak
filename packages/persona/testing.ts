// Shared test fixtures (not part of the published package — see deno.json): a
// graph with personas in it, over @yaks/ram, so the tests need no database and
// no server.
//
// The two edge relations are declared here rather than imported: `contains` is
// @yaks/task's and `reads` is @yaks/kernel's, and a test of what a persona
// includes has no business loading a to-do list to find out. A composed server
// loads the packages that own them; this declares the same two components.

import { machineDoc } from '@yaks/machine/vocab'
import { fileDoc } from '@yaks/file/vocab'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { line } from '@yaks/query'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  type Storage,
} from '@yaks/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { docDoc } from '@yaks/doc'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { personaDoc } from './comp.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    contains: { component: true, type: 'object', edge: true },
    reads: { component: true, type: 'object', edge: true },
    requires: { component: true, type: 'object', edge: true },
    // @yaks/topic's topic, which a persona lists in its glossary.
    topic: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    references: { component: true, type: 'object', edge: true },
    content: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
    memory: { component: true, type: 'object', kind: true, prefix: 'M' },
    proposed: { component: true, type: 'object' },
    decided: {
      component: true,
      type: 'object',
      properties: { verdict: { type: 'string' } },
    },
    // Where the persona files go: @yaks/project's project, the filing that
    // makes one a sub-project, and its repo, @yaks/git's repository and
    // worktree, @yaks/kernel's archived, and a name @yaks/alias keeps as a key.
    project: { component: true, type: 'object', kind: true, prefix: 'P' },
    filed: {
      component: true,
      type: 'object',
      properties: { project: { type: 'string', ref: 'project' } },
    },
    repo: {
      component: true,
      type: 'object',
      properties: { repository: { type: 'string' } },
    },
    repository: {
      component: true,
      type: 'object',
      properties: { common: { type: 'string' }, workspace: { type: 'string' } },
    },
    worktree: {
      component: true,
      type: 'object',
      properties: {
        repository: { type: 'string' },
        gitdir: { type: 'string' },
      },
    },
    archived: { component: true, type: 'object' },
    key: {
      component: true,
      type: 'object',
      properties: { of: { type: 'string' }, value: { type: 'string' } },
    },
    alias: { component: true, type: 'object' },
    // @yaks/tools' registered tool, which a persona offers by containing it.
    tool: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    // @yaks/project's saved query, whose rows a persona containing it is told.
    board: {
      component: true,
      type: 'object',
      properties: { query: { type: 'string' } },
    },
    goal: {
      component: true,
      type: 'object',
      kind: true,
      prefix: 'V',
      properties: { scope: { type: 'string' }, measure: { type: 'string' } },
    },
  },
}

/** A vocabulary with the persona components, both relations, and ids. */
export let said: Vocab = loadVocab(
  [machineDoc, fileDoc, edgeDoc, docDoc, personaDoc, doc],
  [edgeKeywords],
)

let { contains: _carries, ...rest } = doc.$defs ?? {}

/** The same vocabulary without `contains` — a server that did not compose
 * @yaks/task. */
export let thin: Vocab = loadVocab(
  [machineDoc, fileDoc, edgeDoc, docDoc, personaDoc, { $defs: rest }],
  [edgeKeywords],
)

/** {@link said} without the edge every link carries — a server that composed
 * @yaks/task, which declares `contains`, and not @yaks/edge. */
export let edgeless: Vocab = loadVocab(
  [machineDoc, fileDoc, docDoc, personaDoc, doc],
  [edgeKeywords],
)

let pooled = loadVocab([...said.docs, effectDoc], [
  edgeKeywords,
])

/** {@link said} keeping the effects pool's rows: a graph that writes down a
 * run for every effect it declares, the runs owed to `handler`, a way to clear
 * every run, and what the pool reported while working. */
export let owing = (handler: string) => {
  let vocab = pooled
  let errors: unknown[] = []
  let fx = effects(vocab, {
    owes: 'declared',
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => void errors.push(e),
  })
  let g = graph({ vocab, storage: ram(vocab), plugins: [fx] })
  let queued = () => g.read(line`.effect.handler=${handler}`)
  let clear = async () => {
    await g.apply(
      (await g.read('.effect')).map((b) => ({
        entity: b.entity,
        $delete: true,
      })),
      { trusted: true },
    )
  }
  return { g, fx, queued, clear, errors }
}

/** A graph over a fresh in-memory store. */
export let world = (vocab: Vocab = said): Graph =>
  graph({ storage: ram(vocab, { number: true }), vocab })

/** The storage a graph is keeping its entities in. */
export let held = (g: Graph): Storage => g.storage

/** One entity with a `doc` on it, plus any other components given. */
export let says = (
  eid: string,
  title: string,
  body: string,
  wears: Record<string, Comp> = {},
): Bundle => ({ ...wears, entity: { eid }, doc: { title, body } })

/** A persona: a doc whose body is the instruction text. */
export let voiced = (eid: string, title: string, body: string): Bundle =>
  says(eid, title, body, { persona: {} })

/** A memory: a doc somebody wrote. */
export let memory = (eid: string, title: string, body: string): Bundle =>
  says(eid, title, body, { memory: {} })

/** A checkout of r1 at `path`, whose own Git directory is `gitdir`. */
export let checkout = (eid: string, path: string, gitdir: string): Bundle => ({
  entity: { eid },
  worktree: { repository: 'r1', gitdir },
  workspace: { root: path },
})

/** A project whose repository r1 has its main worktree at `root` and a linked
 * one at `<root>/agent`, whose common persona n1 carries m1, and a specialist
 * n2 named `coder` that carries m1 and m2, in `vocab` when given. */
export let fleet = (root: string, vocab: Vocab = said): Graph => {
  let g = world(vocab)
  g.apply([
    { entity: { eid: 'p1' }, project: {}, repo: { repository: 'r1' } },
    { entity: { eid: 'r1' }, repository: { common: `${root}/.git` } },
    checkout('w1', root, `${root}/.git`),
    checkout('w2', `${root}/agent`, `${root}/.git/worktrees/agent`),
    { ...voiced('n1', 'common', 'for everyone'), persona: { home: 'p1' } },
    { ...voiced('n2', 'Coder', 'for code'), persona: { home: 'p1' } },
    { entity: { eid: 'k1' }, key: { of: 'n2', value: 'coder' }, alias: {} },
    memory('m1', 'one', 'first'),
    memory('m2', 'two', 'second'),
    link('p1', 'contains', 'n1'),
    link('n1', 'contains', 'm1'),
    link('n2', 'contains', 'm1'),
    link('n2', 'contains', 'm2'),
  ])
  return g
}

/** {@link fleet}, with a sub-project s1 under p1 and no checkout of its own,
 * whose common persona n3 named `sub` carries m3, a task t1 filed under it, and
 * a sub-project s2 with no persona, whose task is t2. */
export let nested = (root: string): Graph => {
  let g = fleet(root)
  g.apply([
    { entity: { eid: 's1' }, project: {}, filed: { project: 'p1' } },
    { entity: { eid: 's2' }, project: {}, filed: { project: 'p1' } },
    { ...voiced('n3', 'Sub', 'for the sub'), persona: { home: 's1' } },
    { entity: { eid: 'k3' }, key: { of: 'n3', value: 'sub' }, alias: {} },
    memory('m3', 'three', 'third'),
    link('s1', 'contains', 'n3'),
    link('n3', 'contains', 'm3'),
    { entity: { eid: 't1' }, filed: { project: 's1' } },
    { entity: { eid: 't2' }, filed: { project: 's2' } },
  ])
  return g
}

export { link }
