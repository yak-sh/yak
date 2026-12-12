// Resolve explicitly model-facing references from the executing app's bytes.
// A digest from another app grants no access outside this app's blob prefix.
import {
  type Artifact,
  artifactBytes,
  bodyOf,
  holding,
  mediaTypeOf,
  MiB,
  objectBlobs,
  streamOf,
} from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Item, type Model, modelReads } from '@yaks/model'
import type { Deps } from '@yaks/session'
import {
  IMAGE_INPUT_LIMIT,
  type Images,
  transformImage,
} from '@yaks/platform/blob-images'
import { isReference, referenceBytes } from '@yaks/platform/reference-files'
import { requirePrivateImages } from './private-images.ts'
import { blobPrefix } from './blob-key.ts'
import { directoryOf } from './directory.ts'
import type { Stored } from './graph.ts'

type Source = Pick<Stored, 'env' | 'context' | 'app'> & {
  graph: Pick<Stored['graph'], 'get'>
}

let MAX = 20 * MiB
let tooLarge = () => new Refused('Reference images exceed 20 MiB')

// The stored artwork keeps its resolution. Only the model sees this copy.
let preview = async (images: Images, bytes: Uint8Array, limit: number) => {
  let response = await transformImage(streamOf(bytes).stream, 2048, images)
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
    let scalable = !photo && artifact.size <= IMAGE_INPUT_LIMIT &&
      ['image/png', 'image/jpeg', 'image/webp'].includes(artifact.media_type)
    let label = String(
      (row.content as Comp | undefined)?.body ?? attachment.name ??
        'Reference image',
    )
    return { entry: row.entity.eid, label, id, artifact, photo, scalable }
  }

export let modelInputs =
  (at: Source, budget = MAX): NonNullable<Deps['contextItems']> =>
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
    let found = at.context ??
      (at.env.STORE ? await directoryOf(at.env.STORE).appAt(at.app!) : null)
    if (!found || !at.env.BLOBS) throw new Error('This app has no blob store')
    let scope = blobPrefix(found.space, found.app)
    let blobs = objectBlobs(at.env.BLOBS, scope)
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
    let total = inputs.reduce((sum, i) => sum + i.artifact.size, 0)
    let images = at.env.IMAGES
    let limit = reads['image/webp']
    let fixed = inputs.filter((i) => !i.scalable)
    let spare = fixed.reduce((n, i) => n - i.artifact.size, budget)
    if (total > budget && (!images || !limit || spare <= 0)) throw tooLarge()
    // Reserve room for every original photo even when it comes last.
    let share = spare / Math.max(1, inputs.length - fixed.length)
    let used = 0
    for (let { entry, label, id, artifact, photo, scalable } of inputs) {
      let bytes = photo
        ? await referenceBytes(at.env.BLOBS, scope, id, artifact)
        : await artifactBytes(blobs, artifact)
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
      if (total > budget && images && scalable && bytes.length > share) {
        bytes = await preview(images, bytes, Math.min(limit, budget - used))
        total += bytes.length - artifact.size
        mediaType = 'image/webp'
      }
      used += bytes.length
      if (used > budget) throw tooLarge()
      out.set(entry, [{ kind: 'image', bytes, mediaType, label }])
    }
    return out
  }
