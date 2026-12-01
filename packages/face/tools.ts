import { line } from '@yaks/query'
import {
  addressOf,
  type Artifact,
  holding,
  type Opened,
  sliceOf,
} from '@yaks/blob'
import { type Bundle, type Comp, type Graph, type ReadOpts } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import type { Runs } from '@yaks/graph/tools'
import { CallError } from '@yaks/tools/errors'
import type { Detection, Rect } from './geometry.ts'
import {
  CROP_LIMIT,
  FACE_MODEL,
  type Photo,
  PHOTO_LIMIT,
  type Photos,
} from './protocol.ts'
import { portraits } from './portraits.ts'
import { recordName, startName } from './names.ts'
import { confirmGroup, mergeGroup, removeSample, touched } from './groups.ts'
import {
  candidates,
  confident,
  knownMatches,
  rejectedPeople,
} from './matches.ts'
import { rejectAutomatic } from './identification.ts'
import weights from './yunet.json' with { type: 'json' }

/** The app host lends its scoped blob store, reader and paid inference. */
export type FaceStore = {
  photos: Photos
  read: ReadOpts
  photo: (eid: string) => Promise<Photo | null>
  open: (eid: string) => Promise<Opened | null>
  /** A signed image source when direct resizing cannot take the original. */
  prepare?: (
    eid: string,
    size: number,
    mime?: string,
  ) => Promise<URL | undefined>
  keep: (address: string, bytes: Uint8Array) => Promise<void>
  /** An authenticated human, distinct from an app's own workflow actor. */
  person?: string
  app?: string
  recognition?: () => Promise<
    {
      get: (eid: string) => Float32Array | null
      keep: (vectors: Map<string, Float32Array>) => Promise<Set<string>>
      drop: (eid: string) => void
    } | undefined
  >
}

export type Access = (
  call: Bundle,
  graph: Graph,
) => Promise<FaceStore>

type Face = Detection & { photo: string }
type Portrait =
  | { artifact: string; batch?: undefined }
  | { artifact: string; batch: string; offset: number; bytes: number }

let source = async (
  graph: Graph,
  at: FaceStore,
  eid: string,
): Promise<Photo> => {
  let [row] = await graph.get([eid], ['artifact', 'blob'], at.read)
  if (!row?.blob && !row?.artifact) {
    throw new CallError(
      'photo',
      'Choose a photo already uploaded to this app or upload it again',
    )
  }
  let photo = await at.photo(eid)
  if (!photo) {
    throw new CallError(
      'photo',
      'Upload the photo again to restore its missing bytes',
    )
  }
  let mime = (row.artifact as Comp | undefined)?.media_type
  let source = await at.prepare?.(
    eid,
    photo.size,
    typeof mime == 'string' ? mime : undefined,
  )
  if (source) return { ...photo, source }
  if (photo.size < 1 || photo.size > PHOTO_LIMIT) {
    throw new CallError('photo', 'Upload a smaller JPEG or WebP and try again')
  }
  return photo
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

let keepJpeg = async (at: FaceStore, jpeg: Uint8Array): Promise<Artifact> => {
  let address = await addressOf(jpeg)
  await at.keep(address, jpeg)
  return { address, media_type: 'image/jpeg', size: jpeg.byteLength }
}

let scan = async (call: Bundle, graph: Graph, access: Access) => {
  let args = argsOf(call), crop = args.crop !== false
  let photo = String(args.photo), at = await access(call, graph)
  let found = new Map<string, Bundle>()
  let artifacts = new Map<string, Bundle>()
  let packed = crop
    ? new Map(
      (await graph.read(line`.face.photo=${photo} .portrait.batch`, at.read))
        .map((row) => [row.entity.eid, row.portrait]),
    )
    : new Map()
  for await (
    let { detection, jpeg } of at.photos.scan(
      await source(graph, at, photo),
      crop,
    )
  ) {
    let eid = faceEid(photo, detection.box)
    let row: Bundle = { entity: { eid }, face: { photo, ...detection } }
    if (packed.has(eid)) {
      row.portrait = packed.get(eid)
    } else if (crop) {
      if (!jpeg) throw new Error('The face service sent no portrait')
      let artifact = await keepJpeg(at, Uint8Array.fromBase64(jpeg))
      row.portrait = { artifact: artifact.address }
      artifacts.set(artifact.address, artRow(artifact))
    }
    found.set(eid, row)
  }
  return [...artifacts.values(), ...found.values()]
}

let scanPhoto = async (call: Bundle, graph: Graph, access: Access) => {
  let photo = String(argsOf(call).photo), at = await access(call, graph)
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

let retain = async (
  at: FaceStore,
  { artifact, batch, offset, bytes }: Extract<Portrait, { batch: string }>,
) => {
  let opened = sliceOf(await at.open(batch), offset, bytes, artifact)
  if (!opened) throw new Error(`Missing crop ${artifact}`)
  let jpeg = await holding(
    { stream: await opened.read(), size: bytes },
    CROP_LIMIT,
  )
  if (!(jpeg instanceof Uint8Array)) {
    await jpeg.stream.cancel()
    throw new Error(`Oversized crop ${artifact}`)
  }
  if (await addressOf(jpeg) != artifact) {
    throw new Error(`Corrupt crop ${artifact}`)
  }
  if (artifact != batch) await at.keep(artifact, jpeg)
  return artRow({ address: artifact, media_type: 'image/jpeg', size: bytes })
}

let crop = async (call: Bundle, graph: Graph, access: Access) => {
  let eid = String(argsOf(call).face), at = await access(call, graph)
  let [row] = await graph.get([eid], ['face', 'portrait'], at.read)
  let face = row?.face as Face | undefined
  if (!face) throw new CallError('face', 'No detected face at that address')
  let portrait = row.portrait as Portrait | undefined
  let saved = portrait?.artifact
  let [held] = saved ? await graph.get([saved], ['artifact'], at.read) : []
  if (held?.artifact) return [row, held]
  if (portrait?.batch) return [row, await retain(at, portrait)]
  let jpeg = await at.photos.crop(await source(graph, at, face.photo), face.box)
  let artifact = await keepJpeg(at, jpeg)
  return [artRow(artifact), {
    ...row,
    portrait: { artifact: artifact.address },
  }]
}

let indexPhoto = async (call: Bundle, graph: Graph, access: Access) => {
  let { photo: id, authorized } = argsOf(call)
  let photo = String(id), at = await access(call, graph)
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
    throw new CallError('consent', 'Confirm permission to recognize this photo')
  }
  if (!row?.face_import) {
    throw new CallError('photo', 'Queue this photo for face import first')
  }
  if (row?.photo_indexed) return []
  let index = await at.recognition?.()
  if (!index) {
    if (authorized === undefined) return []
    throw new CallError('disabled', 'Face recognition is off for this space')
  }
  let faces = await graph.read(
    line`.face.photo=${photo} .portrait !face_embedded`,
    at.read,
  )
  let found = new Set<string>()
  let pending: { eid: string; box: Rect }[] = []
  for (let row of faces) {
    let eid = row.entity.eid
    if (index.get(eid)) found.add(eid)
    else pending.push({ eid, box: (row.face as Face).box })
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

let embedding = async (call: Bundle, graph: Graph, access: Access) => {
  let { face: id, authorized } = argsOf(call)
  if (authorized !== true) {
    throw new CallError(
      'consent',
      'Confirm a lawful basis and any required documented releases before processing a face',
    )
  }
  let at = await access(call, graph)
  let index = await at.recognition?.()
  if (!index) {
    throw new CallError('disabled', 'Face recognition is off for this space')
  }
  let eid = String(id)
  let [row] = await graph.get([eid], ['face'], at.read)
  let face = row?.face as Face | undefined
  if (!face) throw new CallError('face', 'No detected face at that address')
  if (!index.get(eid)) {
    let vector = await at.photos.embed(
      await source(graph, at, face.photo),
      face.box,
    )
    if (!(await index.keep(new Map([[eid, vector]]))).has(eid)) {
      throw new CallError('face', 'The face no longer exists')
    }
  }
  return [{ entity: { eid }, face_embedded: { model: FACE_MODEL } }]
}

let matchFaces = async (
  call: Bundle,
  graph: Graph,
  store: FaceStore,
  vectorOf: (eid: string) => Float32Array | null,
  face: string,
  after?: string,
): Promise<Bundle[]> => {
  let { faces, next } = await candidates(
    graph,
    face,
    vectorOf,
    store.read,
    after,
  )
  let ask = (key: string, args: Comp): Bundle => ({
    entity: { eid: derivedEid(`face-match|${call.entity.eid}|${key}`) },
    call: { to: identityEid('tool', ['face_match']), args },
  })
  return [
    ...faces.map((face) => ask(face, { face })),
    ...next ? [ask('next', { face, from_tag: true, after: next })] : [],
  ]
}

let matchFace = async (call: Bundle, graph: Graph, access: Access) => {
  let at = await access(call, graph)
  let index = await at.recognition?.()
  if (!index || !at.app) return []
  let { face, from_tag, after } = argsOf(call)
  let eid = String(face)
  if (from_tag === true) {
    return await matchFaces(
      call,
      graph,
      at,
      index.get,
      eid,
      typeof after == 'string' ? after : undefined,
    )
  }
  let [row] = await graph.read(
    line`.entity.eid=${eid} .face .face_embedded !identified !face.photo.faces_set_aside.at`,
    at.read,
  )
  let model = (row?.face_embedded as Comp | undefined)?.model
  if (model != FACE_MODEL) return []
  let [found, rejected] = await Promise.all([
    knownMatches(graph, eid, index.get, at.read),
    rejectedPeople(graph, eid, at.read),
  ])
  let best = confident(found, rejected)
  if (!best?.person) return []
  return [{
    entity: { eid },
    identified: {
      person: best.person,
      by: at.app,
      at: new Date().toISOString(),
      score: Math.min(best.score, 1),
    },
    $was: {
      identified: { person: null },
      face_embedded: { model: token(model) },
    },
  }]
}

let sign = async (
  call: Bundle,
  graph: Graph,
  access: Access,
  clear: boolean,
): Promise<Bundle[]> => {
  let args = argsOf(call)
  let at = await access(call, graph)
  if (!at.person) {
    throw new CallError('person', 'Sign in to confirm or remove a face tag')
  }
  let id = String(args.face)
  let [face] = await graph.get([id], ['face', 'identified'], at.read)
  if (!face?.face) {
    throw new CallError('face', 'No detected face at that address')
  }
  if (clear) {
    let previous = (face.identified as Comp | undefined)?.person
    let reviews = graph.vocab.comp('completed')
      ? await graph.read(line`.face_review.face=${id} .completed`, at.read)
      : []
    return [
      { entity: { eid: id }, identified: null },
      ...rejectAutomatic(face),
      ...typeof previous == 'string'
        ? await removeSample(graph, at, previous, id, call.entity.eid)
        : [],
      ...reviews.map((review) => ({ entity: review.entity, completed: null })),
    ]
  }
  let person = String(args.person)
  let [held] = await graph.get([person], undefined, at.read)
  if (!held || held.face_merged) {
    throw new CallError('person', 'No such active person in this app')
  }
  return [
    {
      entity: { eid: id },
      identified: {
        person,
        by: at.person,
        at: new Date().toISOString(),
        score: null,
      },
    },
    ...rejectAutomatic(face, person),
    ...held.face_group ? [touched(held, call.entity.eid)] : [],
  ]
}

let forget = async (
  call: Bundle,
  graph: Graph,
  access: Access,
): Promise<Bundle[]> => {
  let at = await access(call, graph)
  let index = await at.recognition?.()
  let eid = String(argsOf(call).face)
  let [row] = await graph.get([eid], ['face'], at.read)
  if (!row?.face) {
    throw new CallError('face', 'No detected face at that address')
  }
  index?.drop(eid)
  return [{ entity: { eid }, face_embedded: null }]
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
    face_propose_name: (call, graph) => startName(call, graph, available),
    face_record_name: recordName,
    face_confirm_group: (call, graph) => confirmGroup(call, graph, available),
    face_merge_group: (call, graph) => mergeGroup(call, graph, available),
    face_detect: (call, graph) => scan(call, graph, available),
    face_scan_photo: (call, graph) => scanPhoto(call, graph, available),
    face_index_photo: (call, graph) => indexPhoto(call, graph, available),
    face_match: (call, graph) => matchFace(call, graph, available),
    face_crop: (call, graph) => crop(call, graph, available),
    face_embed: (call, graph) => embedding(call, graph, available),
    face_identify: (call, graph) => sign(call, graph, available, false),
    face_unidentify: (call, graph) => sign(call, graph, available, true),
    face_forget: (call, graph) => forget(call, graph, available),
  }
}
