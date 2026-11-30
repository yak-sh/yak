import { line } from '@yaks/query'
import { useRows } from '../rows.ts'
import type { Face, TagStore } from './tags.ts'

export let reviewGroups =
  '.face_group.sample !face_merged .identifieds_person.face.photo.faces_set_aside.at=""'

/** Read review candidates, including the local photo edit before sync. */
export let useReviewFaces = (store: TagStore, query: string): Face[] => {
  let rows = useRows(
    store,
    query && query + ' !face.photo.faces_set_aside.at',
  ) as Face[]
  let marks = useRows(store, '.faces_set_aside')
  if (!marks.length) return rows
  let hidden = new Set(marks.map((row) => row.entity.eid))
  return rows.filter((row) => !hidden.has(row.face.photo))
}

/** Keep an unnamed group in review while it has any active members. */
export let useUnnamedFaces = (
  store: TagStore,
  limit = 100,
  enabled = true,
): Face[] => {
  let groups = useRows(store, enabled ? `${reviewGroups} .limit=${limit}` : '')
  let ids = groups.map(({ entity }) => entity.eid)
  let faces = useReviewFaces(
    store,
    ids.length
      ? line`.identified.person=${ids} .face ?portrait .order=-face.score`
      : '',
  )
  let samples = new Map(groups.map((row) => [
    row.entity.eid,
    (row.face_group as { sample: string }).sample,
  ]))
  let examples = new Map<string, Face>()
  for (let face of faces) {
    let id = face.identified?.person
    if (id && (!examples.has(id) || face.entity.eid == samples.get(id))) {
      examples.set(id, face)
    }
  }
  return ids.flatMap((id) => {
    let example = examples.get(id)
    return example ? [example] : []
  })
}
