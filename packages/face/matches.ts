import { cosine } from '@yaks/embedding'
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import { line } from '@yaks/query'

export type Match = { face: string; person?: string; score: number }
export type VectorOf = (eid: string) => Float32Array | null

/** Similar faces from the graph's private image neighbourhood. */
export let matches = async (
  graph: Graph,
  anchor: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  untagged: boolean,
): Promise<Match[]> => {
  let [visible] = await graph.get([anchor], ['face'], read)
  let query = visible?.face ? vectorOf(anchor) : null
  if (!query) return []
  let q = untagged
    ? line`.near=${anchor} .order=similar .face !identified`
    : line`.near=${anchor} .order=similar .face .identified`
  let rows = await graph.read(q, read)
  return rows.flatMap((row) => {
    let face = row.entity.eid
    let vector = vectorOf(face)
    let person = (row.identified as { person?: string } | undefined)?.person
    return vector
      ? [{ face, ...person ? { person } : {}, score: cosine(query, vector) }]
      : []
  })
}

let GROUP = 0.55

/** Group connected untagged faces inside a bounded page. Groups and scores
 * are derived on read without creating graph rows. */
export let groups = (rows: Bundle[], vectorOf: VectorOf): string[][] => {
  let vectors = rows.flatMap((row) => {
    let eid = row.entity.eid
    let vector = vectorOf(eid)
    return vector ? [{ eid, vector }] : []
  })
  let roots = vectors.map((_, i) => i)
  let root = (i: number) => {
    while (roots[i] != i) i = roots[i] = roots[roots[i]]
    return i
  }
  for (let [i, a] of vectors.entries()) {
    for (let j = 0; j < i; j++) {
      if (cosine(a.vector, vectors[j].vector) >= GROUP) roots[root(j)] = root(i)
    }
  }
  let by = new Map<number, string[]>()
  for (let [i, { eid }] of vectors.entries()) {
    let key = root(i), group = by.get(key) ?? []
    group.push(eid)
    by.set(key, group)
  }
  return [...by.values()].filter((group) => group.length > 1)
}

/** Unidentified face clusters for one page of the app's collection. */
export let clusters = async (
  graph: Graph,
  vectorOf: VectorOf,
  read: ReadOpts,
  after?: string,
): Promise<{ clusters: string[][]; next?: string }> => {
  let rows = await graph.read(
    after
      ? line`.face .face_embedded !identified .limit=256 .after=${after}`
      : '.face .face_embedded !identified .limit=256',
    read,
  )
  return {
    clusters: groups(rows, vectorOf),
    ...rows.length == 256 ? { next: rows.at(-1)!.entity.eid } : {},
  }
}
