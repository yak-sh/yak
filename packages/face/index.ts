import {
  type Bundle,
  type Comp,
  derivedEid,
  type Graph,
  reduced,
} from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import {
  absent,
  after,
  and,
  count,
  fields,
  limit,
  line,
  or,
  order,
  present,
} from '@yaks/query'
import { said } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import type { Rect } from './geometry.ts'
import { type Access, type Face, type FaceStore, off, source } from './photo.ts'
import { FACE_MODEL } from './protocol.ts'

type Index = NonNullable<
  Awaited<ReturnType<NonNullable<FaceStore['recognition']>>>
>

export let imported = async (
  graph: Graph,
  at: FaceStore,
  photo: string,
  authorized: unknown,
): Promise<boolean> => {
  let [row] = await graph.get(
    [photo],
    ['photo_indexed', 'face_import'],
    at.read,
  )
  if (
    authorized !== undefined && (
      authorized !== true ||
      (row?.face_import as Comp | undefined)?.authorized !== true
    )
  ) {
    throw new CallError(
      'consent',
      'Confirm permission to recognize this photo',
      'authorized: true is accepted only for a photo whose ' +
        'face_import.authorized is true, recorded once any required notice, ' +
        'consent and release are documented.',
    )
  }
  if (!row?.face_import) {
    throw new CallError('photo', 'Queue this photo for face import first')
  }
  return !!row.photo_indexed
}

export let indexing = async (at: FaceStore): Promise<Index> => {
  let index = await at.recognition?.()
  if (!index) {
    throw off()
  }
  return index
}

export let indexRequest = (
  origin: string,
  photo: string,
  options: { authorized?: true; batch?: string; copies?: true } = {},
): Bundle => ({
  entity: { eid: derivedEid(`face-index|${origin}|${photo}`) },
  face_index_request: { photo, ...options },
})

export let queueIndex = async (
  call: Bundle,
  graph: Graph,
  access: Access,
): Promise<Bundle[]> => {
  let { photo: eid, authorized, copies } = argsOf(call)
  let photo = String(eid), at = await access(call, graph)
  let done = await imported(graph, at, photo, authorized)
  let [signed] = copies === true
    ? await graph.get([photo], ['photo_signature'], at.read)
    : []
  if (done && (copies !== true || signed?.photo_signature)) {
    return [said(call, 'This photo is already indexed.')]
  }
  if (!await at.recognition?.()) {
    if (authorized === undefined) return []
    throw off()
  }
  let job = indexRequest(
    call.entity.eid,
    photo,
    {
      ...authorized === true ? { authorized } : {},
      ...copies === true ? { copies } : {},
    },
  )
  return [
    job,
    said(
      call,
      `Queued one photo. Use graph_show with id ${job.entity.eid} to watch for completed or failed.`,
    ),
  ]
}

let eligible = (copies = false) => [
  present('face_import'),
  present('photo_scanned'),
  copies
    ? or(absent('photo_indexed'), absent('photo_signature'))
    : absent('photo_indexed'),
]

export let queueIndexes = async (
  call: Bundle,
  graph: Graph,
  access: Access,
): Promise<Bundle[]> => {
  let at = await access(call, graph)
  await indexing(at)
  let copies = argsOf(call).copies === true
  let rows = await graph.rows(and(...eligible(copies), count()), at.read)
  let { count: remaining } = reduced('count', rows) as { count: number }
  if (!remaining) {
    return [said(call, 'Every scanned import is already indexed.')]
  }
  let eid = derivedEid(`face-index-batch|${call.entity.eid}`)
  return [
    { entity: { eid }, face_index_batch: copies ? { copies } : {} },
    said(call, [
      `Queued the app's scanned imports for indexing (${remaining} remaining at submission).`,
      `Use graph_show with id ${eid} to see when all photo jobs have been scheduled.`,
      `Use graph_query with .face_index_request.batch=${eid} * to watch each photo for completed or failed.`,
    ]),
  ]
}

export let indexPage = (
  graph: Graph,
  at: FaceStore,
  size: number,
  cursor?: string,
  copies = false,
): Bundle[] | Promise<Bundle[]> =>
  graph.read(
    and(
      ...eligible(copies),
      fields('entity.eid'),
      order('entity.eid'),
      limit(size),
      ...cursor ? [after(cursor)] : [],
    ),
    at.read,
  )

export let indexPhoto = async (
  graph: Graph,
  at: FaceStore,
  photo: string,
  index: Index,
): Promise<Bundle[]> => {
  let faces = await graph.read(
    line`.face.photo=${photo} .portrait !face_embedded`,
    at.read,
  )
  let found = new Set(await index.has(faces.map((row) => row.entity.eid)))
  let pending: { eid: string; box: Rect }[] = []
  for (let row of faces) {
    let eid = row.entity.eid
    if (!found.has(eid)) pending.push({ eid, box: (row.face as Face).box })
  }
  let vectors = new Map<string, Float32Array>()
  // Bound each inference request, including for photos with a hundred faces.
  for (let i = 0; i < pending.length; i += 16) {
    let batch = pending.slice(i, i + 16)
    let original = await source(graph, at, photo)
    let answer = await at.photos.index(original, batch.map(({ box }) => box))
    for (let [j, vector] of answer.entries()) {
      if (vector) vectors.set(batch[j].eid, vector)
    }
  }
  for (let eid of await index.keep(vectors)) found.add(eid)
  return [
    ...Array.from(found, (eid) => ({
      entity: { eid },
      face_embedded: { model: FACE_MODEL },
    })),
    {
      entity: { eid: photo },
      photo_indexed: { model: FACE_MODEL, skipped: faces.length - found.size },
    },
  ]
}
