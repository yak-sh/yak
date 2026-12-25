import type { Bundle, Graph } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { indexing } from './index.ts'
import { type Face, type FaceStore, source } from './photo.ts'
import { ALIGNMENT_FAILURE, FACE_MODEL } from './protocol.ts'

export let unusableFace =
  `This face is unusable for recognition. ${ALIGNMENT_FAILURE} ` +
  'The face may be too small, side-on or blurred. Skip this face and continue, or use faces_set_aside{} to set the photo aside from review.'

export let embedFace = async (
  graph: Graph,
  access: () => Promise<FaceStore>,
  eid: string,
  authorized: unknown,
): Promise<Bundle | null> => {
  if (authorized !== true) {
    throw new CallError(
      'consent',
      'Confirm a lawful basis and any required documented releases before processing a face',
    )
  }
  let at = await access()
  let index = await indexing(at)
  let [row] = await graph.get([eid], ['face'], at.read)
  let face = row?.face as Face | undefined
  if (!face) throw new CallError('face', 'No detected face at that address')
  if (!(await index.has([eid])).has(eid)) {
    let vector = await at.photos.embed(
      await source(graph, at, face.photo),
      face.box,
    )
    if (!vector) return null
    if (!(await index.keep(new Map([[eid, vector]]))).has(eid)) {
      throw new CallError('face', 'The face no longer exists')
    }
  }
  return { entity: { eid }, face_embedded: { model: FACE_MODEL } }
}
