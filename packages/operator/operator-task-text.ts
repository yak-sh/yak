import { type Bundle, type Comp, type Graph, Stale } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import { line, sub } from '@yaks/query'
import type { Meta } from '@yaks/sqlite'
import { taskText } from '@yaks/task/text'

let MARK = 'operator:task-text'
let BATCH = 50

let patch = (row: Bundle): Bundle[] => {
  let { title, body } = row.doc as Comp
  if (typeof title != 'string') return []
  let words = taskText(title, typeof body == 'string' ? body : undefined)
  if (words.title == title || !words.title) return []
  return [{
    entity: row.entity,
    doc: words,
    $was: { doc: { title: token(title), body: token(body) } },
  }]
}

/** Refile paragraph titles a page at a time, preserving the original words. */
export let taskTextBackfill = async (
  { g, marks, waiting }: {
    g: Graph
    marks?: Pick<Meta, 'get' | 'set'>
    waiting?: () => number
  },
): Promise<boolean> => {
  let after = marks?.get(MARK)
  if (!marks || after == 'done') return false
  if (waiting?.()) return true
  let rows = await g.read(
    line`.task&!decision&.doc.title${
      sub(after ? line`&.entity.eid>${after}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=doc`,
  )
  let patches = rows.flatMap(patch)
  try {
    if (patches.length) await g.apply(patches, { trusted: true, stamp: false })
  } catch (error) {
    if (error instanceof Stale) return true
    throw error
  }
  let last = rows.at(-1)?.entity.eid
  let more = rows.length == BATCH
  marks.set(MARK, more && last ? last : 'done')
  return more
}
