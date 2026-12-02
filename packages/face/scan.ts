import { type Bundle, derivedEid, type Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { line } from '@yaks/query'
import { said } from '@yaks/tools'
import { Busy } from '@yaks/tools/errors'
import type { Detection } from './geometry.ts'
import { type Access, type FaceStore, source } from './photo.ts'
import { portraits } from './portraits.ts'
import weights from './yunet.json' with { type: 'json' }

export let faceEid = (photo: string, { x, y, w, h }: Detection['box']) =>
  derivedEid([
    'face',
    weights.boxes,
    photo,
    ...[x, y, w, h].map((part) => part.toFixed(5)),
  ].join('|'))

export let scanPhoto = async (
  graph: Graph,
  at: FaceStore,
  photo: string,
): Promise<Bundle[]> => {
  let [mark] = await graph.get([photo], ['photo_scanned'], at.read)
  if (mark?.photo_scanned) return []
  let saved = await graph.read(line`.face.photo=${photo} .portrait`, at.read)
  let held = new Set(saved.map((row) => row.entity.eid))
  let rows = new Map<string, Bundle>()
  let input = await source(graph, at, photo)
  let crops = async function* () {
    for await (let { detection, jpeg } of at.photos.scan(input, true)) {
      let eid = faceEid(photo, detection.box)
      if (held.has(eid) || rows.has(eid)) continue
      if (!jpeg) throw new Error('The face service sent no portrait')
      rows.set(eid, { entity: { eid }, face: { photo, ...detection } })
      yield { eid, jpeg: Uint8Array.fromBase64(jpeg) }
    }
  }
  for (let [eid, portrait] of await portraits(crops(), at.keep)) {
    rows.get(eid)!.portrait = portrait
  }
  return [
    ...rows.values(),
    { entity: { eid: photo }, photo_scanned: { count: rows.size + held.size } },
  ]
}

export let scanOrQueue = async (
  call: Bundle,
  graph: Graph,
  access: Access,
): Promise<Bundle[]> => {
  let photo = String(argsOf(call).photo), at = await access(call, graph)
  try {
    return await scanPhoto(graph, at, photo)
  } catch (error) {
    if (!(error instanceof Busy)) throw error
    let eid = derivedEid(`face-scan|${call.entity.eid}|${photo}`)
    return [
      { entity: { eid }, face_scan_request: { photo } },
      said(
        call,
        `Queued the photo scan. Use graph_show with id ${eid} in this app to watch for completed or failed.`,
      ),
    ]
  }
}
