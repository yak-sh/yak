// Resolve explicitly model-facing references from the executing app's bytes.
// A digest from another app grants no access outside this app's blob prefix.
// Each names its source, so a hosted call reads it again as it runs (`reread`)
// and its frozen request keeps none of its bytes.
import {
  type Artifact,
  artifactBytes,
  bodyOf,
  type Bucket,
  holding,
  mediaTypeOf,
  MiB,
  objectBlobs,
  streamOf,
} from '@yaks/blob'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Item, type Model, modelReads } from '@yaks/model'
import type { Deps } from './mod.ts'
import {
  IMAGE_INPUT_LIMIT,
  type Images,
  type Outside,
  transformImage,
} from '@yaks/blob/transform'
import { isReference, referenceBytes } from '@yaks/blob/reference-read'
import { requirePrivateImages } from './private-model-images.ts'
import { SHOWN, shownCost } from './shown.ts'

type Bindings = { BLOBS?: Bucket; IMAGES?: Images }
type Source = {
  graph: Pick<Graph, 'get'>
  blobs?: Bucket
  images?: Images
  /** what a call to the image codec is made with */
  outside?: Outside
  scope: () => Promise<string | undefined>
  /** where private order photos are kept, when not in `scope`: a draft keeps
   * its own */
  photos?: () => Promise<string | undefined>
}

// The largest original read. What a request holds of them is their cost
// (shown.ts `shownCost`), at most the allowance its object shares.
let MAX = 20 * MiB
let tooLarge = () =>
  new Refused('Reference images exceed what one model request can hold')

// The stored artwork and photos keep their resolution. Only the model sees
// this copy, which the platform codec makes without keeping it.
let preview = async (
  images: Images,
  bytes: Uint8Array,
  limit: number,
  options?: Outside,
) => {
  let response = await transformImage(
    () => streamOf(bytes).stream,
    2048,
    images,
    undefined,
    undefined,
    options,
  )
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Reference image resize returned ${response.status}`)
  }
  let copy = await holding(bodyOf(response), limit)
  if (!(copy instanceof Uint8Array)) {
    await copy.stream.cancel()
    throw tooLarge()
  }
  if (mediaTypeOf(copy) !== 'image/webp') {
    throw new Refused('Unsupported reference image')
  }
  return copy
}

// An input's original in the app's files: an order's photo under its own
// expiry, anything else by its digest.
let original = (
  bucket: Bucket,
  scope: string,
  id: string,
  artifact: Artifact,
) =>
  isReference(id, artifact.address)
    ? referenceBytes(bucket, scope, id, artifact)
    : artifactBytes(objectBlobs(bucket, scope), artifact)

/** Where an input's bytes are read again: the file, the size a smaller copy
 * of it was made to fit, if one was, and the media type sent. */
type Held = { id: string; artifact: Artifact; fit?: number; type: string }

/** An input's bytes read again from its source (`modelInputs`), as sent:
 * missing once its original has expired or been erased. */
export let reread = async (
  env: Bindings,
  scope: string,
  source: string,
  options?: Outside,
): Promise<Uint8Array> => {
  let { id, artifact, fit, type } = JSON.parse(source) as Held
  if (!env.BLOBS) throw new Error('This app has no blob store')
  let bytes = await original(env.BLOBS, scope, id, artifact)
  if (!bytes) throw new Refused('Reference image is unavailable in this app')
  if (fit) {
    if (!env.IMAGES) throw tooLarge()
    bytes = await preview(env.IMAGES, bytes, fit, options)
  }
  if (mediaTypeOf(bytes) !== type) {
    throw new Refused('Unsupported reference image')
  }
  return bytes
}

let sourceOf =
  (artifacts: Map<string, Bundle>, reads: Record<string, number>) =>
  (row: Bundle) => {
    let attachment = row.attachment as Comp
    let id = String(attachment.artifact ?? attachment.blob)
    let source = artifacts.get(id)
    let artifact = source?.artifact as Artifact | undefined
    if (!artifact && source?.blob) {
      artifact = {
        address: source.entity.eid,
        size: Number((source.blob as Comp).bytes),
        media_type: '',
      }
    }
    let limit = artifact?.media_type ? reads[artifact.media_type] : Math.max(
      0,
      ...Object.entries(reads).filter(([type]) => type.startsWith('image/'))
        .map(([, max]) => max),
    )
    if (
      !artifact || !limit ||
      artifact.media_type && !artifact.media_type.startsWith('image/') ||
      !/^[a-f0-9]{64}$/.test(artifact.address) ||
      !Number.isSafeInteger(artifact.size) || artifact.size < 1 ||
      artifact.size > limit || artifact.size > MAX
    ) {
      throw new Refused('Missing, unsupported or oversized reference image')
    }
    let photo = isReference(id, artifact.address)
    let scalable = artifact.size <= IMAGE_INPUT_LIMIT &&
      ['image/png', 'image/jpeg', 'image/webp'].includes(artifact.media_type)
    let label = String(
      (row.content as Comp | undefined)?.body ?? attachment.name ??
        'Reference image',
    )
    return { entry: row.entity.eid, label, id, artifact, photo, scalable }
  }

export let modelInputs =
  (at: Source, budget = SHOWN): NonNullable<Deps['contextItems']> =>
  async (
    window: Bundle[],
    _entries: Bundle[],
    current: { model: Model; name: string },
  ): Promise<Map<string, Item[]>> => {
    let wanted = window.filter((row) =>
      (row.attachment as Comp | undefined)?.audience == 'model'
    )
    let out = new Map<string, Item[]>()
    if (!wanted.length) return out
    let reads = await modelReads(current.model, current.name)
    let scope = await at.scope()
    if (!scope || !at.blobs) throw new Error('This app has no blob store')
    let photos = await at.photos?.() ?? scope
    let rows = await at.graph.get(
      wanted.map((row) =>
        String(
          (row.attachment as Comp).artifact ?? (row.attachment as Comp).blob,
        )
      ),
      ['artifact', 'blob'],
    )
    let artifacts = new Map(
      rows.map((row) => [row.entity.eid, row]),
    )
    let inputs = wanted.map(sourceOf(artifacts, reads))
    if (inputs.some((i) => i.photo)) requirePrivateImages(current.model)
    let total = inputs.reduce((sum, i) => sum + shownCost(i.artifact.size), 0)
    let images = at.images
    let limit = reads['image/webp']
    let fixed = inputs.filter((i) => !i.scalable)
    let spare = fixed.reduce((n, i) => n - shownCost(i.artifact.size), budget)
    if (total > budget && (!images || !limit || spare <= 0)) throw tooLarge()
    // Reserve room for every image that can't be made smaller, even last.
    let share = spare / Math.max(1, inputs.length - fixed.length)
    let used = 0
    for (let { entry, label, id, artifact, photo, scalable } of inputs) {
      let bytes = await original(
        at.blobs,
        photo ? photos : scope,
        id,
        artifact,
      )
      let fit: number | undefined
      if (!bytes) {
        throw new Refused('Reference image is unavailable in this app')
      }
      let mediaType = mediaTypeOf(bytes)
      if (
        !mediaType || !reads[mediaType] || bytes.length > reads[mediaType] ||
        artifact.media_type && mediaType != artifact.media_type
      ) {
        throw new Refused('Unsupported reference image')
      }
      if (
        total > budget && images && scalable && shownCost(bytes.length) > share
      ) {
        // A file costs over five times its bytes (shownCost).
        let room = Math.floor((budget - used) / 5)
        fit = Math.min(limit, room)
        let copy = await preview(images, bytes, fit, at.outside)
        total += shownCost(copy.length) - shownCost(artifact.size)
        bytes = copy
        mediaType = 'image/webp'
      }
      used += shownCost(bytes.length)
      if (used > budget) throw tooLarge()
      let held: Held = { id, artifact, ...fit ? { fit } : {}, type: mediaType }
      let source = JSON.stringify(held)
      out.set(entry, [{ kind: 'image', bytes, mediaType, label, source }])
    }
    return out
  }
