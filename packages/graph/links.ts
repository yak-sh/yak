// The link vocabulary supplies its derivation. Generic writes use that seam
// rather than importing an edge package or duplicating its identity formula.
import { and, eq, every } from '@yaks/query'
import type { Bundle, Comp } from './bundle.ts'
import type { Graph } from './graph.ts'
import { deriving } from './identity.ts'
import { Refused } from './errors.ts'
import { mint } from './mint.ts'

/** A relationship to add or remove. */
export type Link = {
  from: string
  relation: string
  to: string
  drop?: boolean
  ord?: number
  props?: Comp
}

// The stored links stating this relationship. A link is removed by what it
// says, since one written with an eid of its own is not at the derived one.
let stored = async (graph: Graph, from: string, relation: string, to: string) =>
  (await graph.read(
    and(eq('edge.from', from), eq('edge.to', to), every()),
  )).filter((b) => b[graph.vocab.comp(relation)?.name ?? relation])

/** Compile relationships using the graph's composed edge implementation. */
export let linked = async (graph: Graph, links: Link[]): Promise<Bundle[]> => {
  if (!links.length) return []
  let derive = deriving(graph.vocab, graph.plugins).edge
  if (!derive) {
    throw new Refused(
      'This store supports no edge relations. Find a reference property in the ' +
        'schema, then edit the source entity to set it to the target eid. ' +
        'Set the property to null to clear it.',
    )
  }
  let ids = links.flatMap(({ from, to }) => [from, to])
    .filter((id) => !id.startsWith('$'))
  let addresses = await graph.address(ids)
  let idOf = (id: string) => addresses.get(id) ?? id
  let all = links.map(async ({ from, relation, to, drop, ord, props }) => {
    let ends = { from: idOf(from), to: idOf(to) }
    let b: Bundle = {
      entity: { eid: `$link-${mint()}` },
      edge: { ...ends, ...(ord === undefined ? {} : { ord }) },
      [relation]: props ?? {},
    }
    if (!drop) return [b]
    // An alias names what this batch makes, which no stored link reaches yet.
    let held = [ends.from, ends.to].some((id) => id.startsWith('$'))
      ? []
      : await stored(graph, ends.from, relation, ends.to)
    return held.length
      ? held.map(({ entity: { eid } }) => ({ entity: { eid }, $delete: true }))
      : [{ ...b, $delete: true }]
  })
  return (await Promise.all(all)).flat()
}
