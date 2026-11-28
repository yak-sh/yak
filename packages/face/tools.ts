import { type Artifact, type Opened } from '@yaks/blob'
import { type Bundle, type Graph, type ReadOpts } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { derivedEid } from '@yaks/graph/identity'
import type { Runs } from '@yaks/graph/tools'
import { CallError } from '@yaks/tools/errors'
import type { Detection } from './geometry.ts'
import { type Photo, PHOTO_LIMIT, type Photos } from './protocol.ts'
import weights from './yunet.json' with { type: 'json' }

/** The app host lends its scoped blob store, reader and paid inference. */
export type FaceStore = {
  photos: Photos
  read: ReadOpts
  open: (eid: string) => Promise<Opened | null>
  keep: (jpeg: Uint8Array) => Promise<Artifact>
}

export type Access = (
  call: Bundle,
  graph: Graph,
) => Promise<FaceStore>

type Face = Detection & { photo: string }
type Portrait = { artifact: string }

let source = async (
  graph: Graph,
  { read, open }: FaceStore,
  eid: string,
): Promise<Photo> => {
  let [row] = await graph.get([eid], ['artifact', 'blob'], read)
  if (!row?.blob && !row?.artifact) {
    throw new CallError(
      'photo',
      'No uploaded photo at that address in this app',
    )
  }
  let object = await open(eid)
  if (!object) throw new CallError('photo', 'This photo has no uploaded bytes')
  if (object.size < 1 || object.size > PHOTO_LIMIT) {
    throw new CallError('photo', 'Photos must be between 1 byte and 32 MiB')
  }
  return { size: object.size, bytes: await object.read() }
}

let faceEid = (photo: string, { x, y, w, h }: Detection['box']) =>
  derivedEid([
    'face',
    weights.boxes,
    photo,
    ...[x, y, w, h].map((part) => part.toFixed(5)),
  ].join('|'))

let artRow = (artifact: Artifact): Bundle => ({
  entity: { eid: artifact.address },
  artifact,
})

let scan = async (call: Bundle, graph: Graph, access: Access) => {
  let args = argsOf(call), crop = args.crop !== false
  let photo = String(args.photo), at = await access(call, graph)
  let found = new Map<string, Bundle>()
  let artifacts = new Map<string, Bundle>()
  for await (
    let { detection, jpeg } of at.photos.scan(
      await source(graph, at, photo),
      crop,
    )
  ) {
    let eid = faceEid(photo, detection.box)
    let row: Bundle = { entity: { eid }, face: { photo, ...detection } }
    if (crop) {
      if (!jpeg) throw new Error('The face service sent no portrait')
      let artifact = await at.keep(Uint8Array.fromBase64(jpeg))
      row.portrait = { artifact: artifact.address }
      artifacts.set(artifact.address, artRow(artifact))
    }
    found.set(eid, row)
  }
  return [...artifacts.values(), ...found.values()]
}

let crop = async (call: Bundle, graph: Graph, access: Access) => {
  let eid = String(argsOf(call).face), at = await access(call, graph)
  let [row] = await graph.get([eid], ['face', 'portrait'], at.read)
  let face = row?.face as Face | undefined
  if (!face) throw new CallError('face', 'No detected face at that address')
  let saved = (row.portrait as Portrait | undefined)?.artifact
  let [held] = saved ? await graph.get([saved], ['artifact'], at.read) : []
  if (held?.artifact) return [row, held]
  let jpeg = await at.photos.crop(await source(graph, at, face.photo), face.box)
  let artifact = await at.keep(jpeg)
  return [artRow(artifact), {
    ...row,
    portrait: { artifact: artifact.address },
  }]
}

/** The same calls run when an app invokes a tool or a workflow writes a call. */
export let runs = (
  _host: unknown,
  { access }: { access?: Access } = {},
): Runs => {
  let available: Access = access ?? (() => {
    throw new CallError(
      'unavailable',
      'This graph has no face inference service',
    )
  })
  return {
    face_detect: (call, graph) => scan(call, graph, available),
    face_crop: (call, graph) => crop(call, graph, available),
  }
}
