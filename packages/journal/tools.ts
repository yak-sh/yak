// `@yaks/journal/tools` — what an agent may ask the log: the function behind
// the `history` declaration in ./vocab.json, because the log answers one
// question people actually ask: what happened to this, and who did it. And
// the graph's branches, which its versions make possible (D-395): made,
// listed, merged, trashed and restored here, read and written through the graph's own
// tools. A merge with a conflict left writes nothing and answers the
// conflicts, each side by side, for a person to pick (./merge.ts).
//
// The answer is bundles, and each bundle is the transaction: `applied()`
// rebuilds what a write committed out of the log's own record, so a history row
// has the same shape as the write that produced it — the components it patched,
// or `$delete` if it deleted the entity. Which transaction it was — its place in
// the log, when it committed, whom it acted for and through what — is carried on
// `_tx`, this package's own word for a committed transaction, so a row reads as
// the moment it was and draws as one (./views.ts).
//
// There is no `undo` tool here and no feed. Undo is `undo(g, j)` in ./undo.ts —
// a write, and one a server has to decide it offers — and a feed is a cursor a
// consumer holds, not a question anybody types.

import type { Bundle, Comp, Graph, GraphBranches } from '@yaks/graph'
import type { Branch } from '@yaks/graph/storage'
import { argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import type { Batch } from './batch.ts'
import { applied } from './undo.ts'
import { type Choice, merge } from './merge.ts'
import { actorOf } from '@yaks/graph/provenance'
import { type Bound, logFor } from './graph.ts'

// Which transaction it was: where it sits in the log, when it committed, whom
// it acted for and through what.
let stamp = (b: Batch): Comp => ({
  seq: b.seq,
  at: b.at,
  ...(b.by ? { by: b.by } : {}),
  ...(b.via ? { via: b.via } : {}),
})

// One committed transaction as the patch it applied to one entity, stamped. The
// log is cut to that entity first, so a transaction that also moved something
// else reports only this entity's part of it.
let said = (b: Batch): Bundle[] =>
  applied(b).map((patch) => ({ ...patch, _tx: stamp(b) }))

// The graph's branches, or the reason it has none.
let branches = (graph: Graph) => {
  if (!graph.branches) {
    throw new Refused(
      'this graph keeps no branches: list @yaks/journal with versions on',
    )
  }
  return graph.branches
}

// A branch tool's answer: what it says about the branches, as data.
let told = (call: Bundle, value: unknown): Bundle[] => [{
  entity: { eid: '$said' },
  output: { source: call.entity.eid, value },
}]

// The branch `id`, or the refusal that names it.
let known = async (
  all: GraphBranches,
  id: number,
  trash = false,
): Promise<Branch> => {
  let b = (await all.list(trash)).find((b) => b.id == id)
  if (!b) throw new Refused(`no branch ${id}`)
  return b
}

/** The functions behind the tools ./vocab.json declares — read over this
 * host's storage, which is why this export is a factory. */
export let runs = (host: Bound): Runs => {
  let j = logFor(host)
  return {
    history: (call): Bundle[] | Promise<Bundle[]> => {
      let args = argsOf(call)
      let asked = String(args.entity ?? '').trim()
      if (!asked) throw new Refused('history needs an entity')
      if (host.reader?.tool) return host.reader.tool('history', call)
      let n = args.limit == null ? undefined : Number(args.limit)
      // Newest first: a history is read back from where the entity got to.
      return j.history(asked, n).reverse().flatMap(said)
    },
    branch_new: async (call, graph) => told(call, await branches(graph).make()),
    branch_list: async (call, graph) =>
      told(call, await branches(graph).list(!!argsOf(call).trash)),
    branch_delete: async (call, graph) => {
      let id = Number(argsOf(call).id)
      let all = branches(graph)
      let gone = await known(all, id)
      await all.drop(id)
      return told(call, (await all.list(true)).find((b) => b.id == gone.id))
    },
    branch_restore: async (call, graph) => {
      let id = Number(argsOf(call).id)
      let all = branches(graph)
      await known(all, id, true)
      await all.restore(id)
      return told(call, await known(all, id))
    },
    branch_merge: async (call, graph) => {
      let args = argsOf(call)
      let id = Number(args.id)
      await known(branches(graph), id)
      let picks = (args.pick ?? []) as Choice[]
      return told(call, await merge(graph)(id, picks, actorOf([call])))
    },
  }
}
