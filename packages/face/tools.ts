import { line } from '@yaks/query'
import { addressOf, type Artifact, holding, sliceOf } from '@yaks/blob'
import { type Bundle, type Comp, type Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import type { Runs } from '@yaks/graph/tools'
import { said } from '@yaks/tools'
import { Busy, CallError } from '@yaks/tools/errors'
import { CROP_LIMIT, FACE_MODEL } from './protocol.ts'
import { type Access, type Face, type FaceStore, source } from './photo.ts'
import { queueIndex, queueIndexes } from './index.ts'
import { embedFace, unusableFace } from './embed.ts'
export type { Access, FaceStore } from './photo.ts'
import { faceEid, scanOrQueue } from './scan.ts'
import { recordName, startName } from './names.ts'
import { confirmGroup, mergeGroup, removeSample, touched } from './groups.ts'
import {
  candidates,
  confident,
  knownMatches,
  rejectedPeople,
  reviewMatches,
} from './matches.ts'
import { rejectAutomatic } from './identification.ts'
import { canonicalFace } from './copies.ts'

type Portrait =
  | { artifact: string; batch?: undefined }
  | { artifact: string; batch: string; offset: number; bytes: number }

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

let embedding = async (call: Bundle, graph: Graph, access: Access) => {
  let { face: id, authorized } = argsOf(call)
  let face = String(id)
  try {
    let row = await embedFace(
      graph,
      () => access(call, graph),
      face,
      authorized,
    )
    if (row) return [row]
    let result = said(call, unusableFace)
    return [{
      ...result,
      output: {
        source: call.entity.eid,
        value: { face, usable: false, reason: 'alignment' },
      },
    }]
  } catch (error) {
    if (!(error instanceof Busy)) throw error
    let eid = derivedEid(`face-embed|${call.entity.eid}|${face}`)
    return [
      { entity: { eid }, face_embed_request: { face, authorized } },
      said(
        call,
        `Queued the selected face. Use graph_show with id ${eid} in this app to watch for completed or failed.`,
      ),
    ]
  }
}

let matchFaces = async (
  call: Bundle,
  graph: Graph,
  store: FaceStore,
  vectorOf: (eid: string) => Float32Array | null,
  face: string,
  after?: string,
  group = false,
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
    ...faces.map((face) => ask(face, { face, ...group ? { group } : {} })),
    ...next
      ? [
        ask('next', {
          face,
          from_tag: true,
          after: next,
          ...group ? { group } : {},
        }),
      ]
      : [],
  ]
}

let groupMatch = async (
  call: Bundle,
  graph: Graph,
  at: FaceStore,
  eid: string,
  vector: (eid: string) => Float32Array | null,
): Promise<Bundle[]> => {
  let found = await reviewMatches(graph, eid, vector, at.read, true)
  let best = found.find(({ kind }) => kind != 'person')
  if (!best || !at.app) return []
  let group = best.person ?? derivedEid('face-group|' + call.entity.eid)
  let [target] = best.person
    ? await graph.get([group], ['face_group', 'face_merged'], at.read)
    : []
  if (best.person && (!target?.face_group || target.face_merged)) return []
  let members = target
    ? await graph.read(
      line`.face .identified.person=${group} .fields=face.photo`,
      at.read,
    )
    : []
  let [source] = await graph.get([eid], ['face'], at.read)
  if (
    !source?.face ||
    members.some((row) =>
      (row.face as Comp).photo === (source.face as Comp).photo
    )
  ) return []
  let tag = (face: string): Bundle => ({
    entity: { eid: face },
    identified: {
      person: group,
      by: at.app,
      at: new Date().toISOString(),
      score: best.score,
    },
    $was: {
      identified: { person: null },
      face_embedded: { model: token(FACE_MODEL) },
    },
  })
  return [
    target
      ? {
        ...touched(target, call.entity.eid),
        $was: {
          face_group: { touched: token((target.face_group as Comp).touched) },
          face_merged: { person: null },
        },
      }
      : {
        entity: { eid: group },
        face_group: { sample: best.face, touched: call.entity.eid },
      },
    tag(eid),
    ...target ? [] : [tag(best.face)],
  ]
}

let matchFace = async (call: Bundle, graph: Graph, access: Access) => {
  let at = await access(call, graph)
  let index = await at.recognition?.()
  if (!index || !at.app) return []
  let { face, from_tag, after, group } = argsOf(call)
  let eid = String(face)
  if (from_tag === true) {
    return await matchFaces(
      call,
      graph,
      at,
      index.get,
      eid,
      typeof after == 'string' ? after : undefined,
      group === true,
    )
  }
  let [row] = await graph.read(
    line`.entity.eid=${eid} .face .face_embedded !identified !face_copy !face.photo.faces_set_aside.at`,
    at.read,
  )
  let model = (row?.face_embedded as Comp | undefined)?.model
  if (model != FACE_MODEL) return []
  let [found, rejected] = await Promise.all([
    knownMatches(graph, eid, index.get, at.read, group === true),
    rejectedPeople(graph, eid, at.read),
  ])
  let best = confident(found, rejected)
  if (!best?.person) {
    return group === true
      ? await index.search(() => groupMatch(call, graph, at, eid, index.get))
      : []
  }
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
  let id = await canonicalFace(graph, String(args.face), at.read)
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
    face_scan_photo: (call, graph) => scanOrQueue(call, graph, available),
    face_index_photo: (call, graph) => queueIndex(call, graph, available),
    face_index_photos: (call, graph) => queueIndexes(call, graph, available),
    face_match: (call, graph) => matchFace(call, graph, available),
    face_crop: (call, graph) => crop(call, graph, available),
    face_embed: (call, graph) => embedding(call, graph, available),
    face_identify: (call, graph) => sign(call, graph, available, false),
    face_unidentify: (call, graph) => sign(call, graph, available, true),
    face_forget: (call, graph) => forget(call, graph, available),
  }
}
