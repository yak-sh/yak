// The lens rows a deployment pass gives an app's store: the session's, where
// it holds none, and those its own words declare.
import type { Bundle, Graph } from '@yaks/graph'
import { described, packageEid } from '@yaks/lens'
import { sessionLens, sessionRows } from '@yaks/session/lens'
import type { VocabDoc } from '@yaks/vocab'

let anchored = (doc: VocabDoc, rows: Bundle[]): Bundle[] =>
  rows.length
    ? [{
      entity: { eid: packageEid(doc.label!) },
      _namespace: { name: doc.label! },
    }, ...rows]
    : []

/** The lens rows `graph` still owes, `doc` being the app's own lenses. */
export let owedLenses = async (
  graph: Graph,
  doc: VocabDoc | null,
): Promise<Bundle[]> => {
  let session = sessionRows()
  let [held, lenses] = await Promise.all([
    graph.get(session.map((row) => row.entity.eid), ['_lens']),
    doc ? described(graph, [doc]) : [],
  ])
  let present = new Set(
    held.filter((row) => row._lens).map((row) => row.entity.eid),
  )
  return [
    ...anchored(
      sessionLens,
      session.filter((row) => !present.has(row.entity.eid)),
    ),
    ...doc ? anchored(doc, lenses) : [],
  ]
}
