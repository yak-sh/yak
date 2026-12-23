// The Operator's own tools: the ones its store composes (its config's
// `tools` facets: @yaks/task, @yaks/goal, @yaks/memory, @yaks/trial, and the
// graph's generic tier), each made over the store as one reader reads it
// (@yaks/host `over`, `seenBy`). Their reads, their search and every package's
// runs see only what that person may, so a turn for them reads nothing they
// could not.
import type { Graph, NamedTool } from '@yaks/graph'
import { textSearch } from '@yaks/graph/tools'
import type { Host, View } from '@yaks/host'
import { type Reader, seenBy } from './operator-access.ts'
import { memoryAudience } from './operator-memory.ts'
import type { Store } from './operator-root.ts'

/** The Operator's store, and what its composition makes tools over. */
export type Composed = Store & Pick<Host, 'over'>

/** What `reader` holds of the Operator's own store: the store as they read
 * it, its tools over that, and the package each tool is from. */
export type Own = {
  graph: Graph
  tools: NamedTool[]
  /** the package a tool is from: @yaks/graph for the generic tier */
  from: (tool: string) => string | undefined
}

/** The generic tier's provider, beside the packages' own. */
export const GENERIC = '@yaks/graph'

// Composed for the connector, whose caller is a person: the sessions their
// machines run and their comments. The Operator starts its own helpers.
let CONNECTOR = new Set(['@yaks/spawn', '@yaks/kernel'])

/**
 * The Operator's own tools for `reader`, made over `seenBy`, with what each
 * package is lent over that (`with`, by package: who answers a trial's
 * calls). The Operator asks decisions and never answers one itself (the
 * person answers in their Updates), and a memory it saves is for the person
 * it is talking with unless they share it (`memoryAudience`).
 */
export let own = (
  store: Composed,
  reader: Reader,
  lent: Pick<View, 'with'> = {},
): Own => {
  let graph = seenBy(store, reader)
  let made = store.over({ graph, search: textSearch(graph), ...lent })
  let from = (tool: string) => made.describe(tool)?.provider
  return {
    graph,
    tools: made.list().filter((t) =>
      t.name != 'decision_answer' && !CONNECTOR.has(from(t.name) ?? '')
    ).map((t) =>
      t.name == 'memory_save' ? memoryAudience(t, reader.person) : t
    ),
    from,
  }
}
