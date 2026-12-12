// Reference photos live outside an app's file library and its restorable
// history. Only the seller and model input reader have this store.
import {
  type Artifact,
  artifactBytes,
  bodyOf,
  broken,
  type Bucket,
  bucketObjects,
  Gone,
  mediaTypeOf,
  MiB,
  type Multipart,
  objectBlobs,
  type Objects,
  parts,
  purgeParts,
  rangedOpen,
  sizeOf,
  Wrong,
} from '@yaks/blob'
import { minted, sha256 } from '@yaks/graph'
import type { Images } from './blob-images.ts'

type BucketParts = Bucket & Multipart
type Ports = {
  bucket: BucketParts
  scope: string
  find: (id: string) => Promise<Artifact | undefined>
  keep: (id: string, artifact: Artifact) => Promise<void>
  ready?: () => Promise<boolean>
  images?: Images
}
let ROOT = '.references/'
let LIFE = 30 * 24 * 60 * 60_000
let LIMIT = 8_000_000
let digest = /^[a-f0-9]{64}$/
let groupId = (scope: string, group: string) =>
  sha256(JSON.stringify([scope, group])).slice(0, 32)
let idOf = (group: string, sha: string) =>
  group + sha256(group + sha).slice(0, 32)
let directory = (scope: string, group: string) =>
  ROOT + sha256(scope) + '/' + group + '/'
let folder = (scope: string, id: string) =>
  directory(scope, id.slice(0, 32)) + id.slice(32) + '/'
let where = (folder: string) => ({
  prefix: folder + 'image/',
  ledger: folder + 'parts/',
})

/** The artifact id binds a digest to one order, even when two orders use
 * the same photograph. Ordinary artifacts use the digest itself as id. */
export let isReference = (id: string, address: string): boolean =>
  digest.test(id) && idOf(id.slice(0, 32), address) == id

/** The model reads the original, checking its length and digest. */
export let referenceBytes = (
  bucket: Bucket,
  scope: string,
  id: string,
  artifact: Artifact,
): Promise<Uint8Array | undefined> => {
  if (!isReference(id, artifact.address)) throw new Error('Invalid reference')
  return artifactBytes(
    objectBlobs(bucket, where(folder(scope, id)).prefix),
    artifact,
  )
}

let remove = async (bucket: BucketParts, objects: Objects, dir: string) => {
  await purgeParts(objects, bucket, where(dir))
  await objects.delete(await objects.list(dir))
}

let folders = (keys: string[]) => {
  let paths = new Set<string>()
  for (let key of keys) {
    let dir = key.match(
      /^\.references\/[a-f0-9]{64}\/[a-f0-9]{32}\/[a-f0-9]{32}\//,
    )?.[0]
    if (dir) paths.add(dir)
  }
  return paths
}

/** Backstop for abandoned orders, including unfinished multipart sessions. */
export let expireReferences = async (
  bucket: BucketParts,
  now: number,
): Promise<void> => {
  let objects = bucketObjects(bucket)
  let stored = await objects.uploaded(ROOT)
  let old = Object.keys(stored).filter((key) => stored[key] <= now - LIFE)
  let groups = new Set(
    old.map((key) => key.split('/').slice(0, 3).join('/') + '/'),
  )
  for (let group of groups) {
    // A draft submitted near its deadline starts the order's own lifetime.
    let files = await objects.uploaded(group)
    let claim = group + 'claim'
    if (files[claim] > now - LIFE) continue
    let keys = Object.keys(files)
    for (let dir of folders(keys)) {
      if (
        keys.every((key) => !key.startsWith(dir) || files[key] <= now - LIFE)
      ) {
        await remove(bucket, objects, dir)
      }
    }
    if (files[claim] != null) await objects.delete(claim)
  }
}

let headers = { 'cache-control': 'private, no-store' }
let json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers })
let error = (status: number, message: string) =>
  json({ error: { message } }, status)
let missing = () => error(404, 'This photo is unavailable.')
let closed = () => error(409, 'These photos already belong to a book.')

// Ask the platform codec to read the pixels without changing the source.
let decoded = async (
  images: Images | undefined,
  bytes: Uint8Array<ArrayBuffer>,
  type: string,
) => {
  if (!images) return !await broken(bytes, type)
  try {
    let out = await images.input(new Blob([bytes]).stream()).transform({
      width: 1,
      height: 1,
      fit: 'scale-down',
    }).output({ format: 'image/png', quality: 90, anim: false })
    let response = out.response()
    await response.body?.cancel()
    return response.ok
  } catch (e) {
    if (Object(e).code == 9520) return false
    throw e
  }
}

let accept = async (
  ports: Ports,
  id: string,
  sha: string,
  bytes: number,
  head: Uint8Array,
) => {
  let { scope, bucket, images } = ports
  let mime = mediaTypeOf(head)
  let size = sizeOf(head)
  if (size && (mime == 'image/png' || mime == 'image/jpeg')) {
    let store = bucketObjects(bucket)
    let path = where(folder(scope, id)).prefix + sha
    let data = await store.get(path)
    if (await decoded(images, data, mime)) {
      await ports.keep(id, { address: sha, size: bytes, media_type: mime })
      return json({ eid: sha, attachment: id, url: '', mime, bytes, ...size })
    }
  }
  await remove(bucket, bucketObjects(bucket), folder(scope, id))
  return error(415, 'Choose a JPEG or PNG photo.')
}

let upload = async (
  ports: Ports,
  request: Request,
  id: string,
  sha: string,
  n?: string,
) => {
  let { bucket, scope } = ports
  let { prefix, ledger } = where(folder(scope, id))
  let up = parts(bucketObjects(bucket), bucket, {
    key: prefix + sha,
    sha,
    ledger,
    part: 5 * MiB,
  })
  try {
    if (request.method == 'PUT' && n && request.body) {
      await up.put(
        Number(n),
        request.body,
        bodyOf(request).size,
        request.headers.get('x-yak-state') ?? undefined,
      )
      return json({ n: Number(n) })
    }
    if (request.method != 'POST' || n) return missing()
    let body = await request.json().catch(() => null) as
      | { bytes?: number }
      | null
    let bytes = Number(body?.bytes)
    if (!Number.isInteger(bytes) || bytes < 1) {
      return error(400, 'Choose a photo.')
    }
    if (bytes > LIMIT) return error(413, 'Choose a photo up to 8 MB.')
    let { part, need, whole } = await up.post(bytes)
    if (!whole) return json({ part, need })
    if (whole.bytes != bytes) return error(400, 'Photo size changed.')
    return await accept(ports, id, sha, bytes, whole.head)
  } catch (e) {
    if (e instanceof Gone) return error(409, e.message)
    if (e instanceof Wrong) return error(400, e.message)
    throw e
  }
}

let original = async (ports: Ports, id: string) => {
  let artifact = await ports.find(id)
  if (!artifact || !isReference(id, artifact.address)) return
  let file = await bucketObjects(ports.bucket).open(
    where(folder(ports.scope, id)).prefix + artifact.address,
  )
  if (file && file.size == artifact.size) return { file, artifact }
}

let serve = async (ports: Ports, id: string, request: Request) => {
  let saved = await original(ports, id)
  return saved
    ? rangedOpen(saved.file, request, {
      ...headers,
      'content-type': saved.artifact.media_type,
      'x-content-type-options': 'nosniff',
    })
    : missing()
}

let claim = async (
  ports: Ports,
  request: Request,
  group: string,
  key: string,
) => {
  let { book, photos } = (await request.json().catch(() => null) ?? {}) as {
    book: string
    photos: string[]
  }
  if (
    !minted(book) || !Array.isArray(photos) || !photos.length ||
    photos.length > 16 || new Set(photos).size != photos.length ||
    photos.some((id) =>
      typeof id != 'string' || !digest.test(id) || !id.startsWith(group)
    )
  ) {
    return error(400, 'Choose photos for this book.')
  }
  // Reserve space in a model request for the style and character sheets.
  let total = 0
  for (let id of photos) {
    let saved = await original(ports, id)
    if (!saved) return missing()
    total += saved.file.size
    if (total > LIMIT) return error(413, 'Choose photos totaling up to 8 MB.')
  }
  let marker = sha256(JSON.stringify([book, photos.slice().sort()]))
  let bytes = new TextEncoder().encode(marker)
  await ports.bucket.put(key, bytes, {
    onlyIf: new Headers({ 'if-none-match': '*' }),
  })
  let objects = bucketObjects(ports.bucket)
  let kept = await objects.get(key)
  if (new TextDecoder().decode(kept) != marker) return closed()
  let selected = new Set(photos.map((id) => folder(ports.scope, id)))
  for (let dir of folders(await objects.list(directory(ports.scope, group)))) {
    if (!selected.has(dir)) await remove(ports.bucket, objects, dir)
  }
  return json({ book, photos })
}

/** The seller authenticates the customer on each request and supplies the
 * order's group. Multipart paths and replies are those of @yaks/blob/browser. */
export let referenceFiles =
  (ports: Ports): (request: Request, path: string) => Promise<Response> =>
  async (request, path) => {
    if (path == '/pay/references/ready' && request.method == 'GET') {
      let ready = await ports.ready?.() ?? false
      return json({ ready }, ready ? 200 : 503)
    }
    let matched =
      /^\/pay\/references\/([a-f0-9]{64})(?:\/(claim|blob|image)(?:\/([a-f0-9]{64})(?:\/([1-9][0-9]*))?)?)?$/
        .exec(path)
    if (!matched) return missing()
    let { bucket, scope } = ports
    let objects = bucketObjects(bucket)
    let [, key, action, sha, n] = matched
    let group = groupId(scope, key)
    let root = directory(scope, group)
    let marker = root + 'claim'
    let method = request.method
    if (!action && method == 'DELETE') {
      for (let dir of folders(await objects.list(root))) {
        await remove(bucket, objects, dir)
      }
      return json({ removed: true })
    }
    if (action == 'claim' && !sha && method == 'POST') {
      return claim(ports, request, group, marker)
    }
    if (!sha || action == 'claim') return missing()
    let id = action == 'image' ? sha : idOf(group, sha)
    if (!id.startsWith(group)) return missing()
    if (action == 'image' && !n && (method == 'GET' || method == 'HEAD')) {
      return serve(ports, id, request)
    }
    if (await objects.has(marker)) return closed()
    if (method == 'DELETE' && !n) {
      await remove(bucket, objects, folder(scope, id))
      return json({ removed: true })
    }
    return action == 'blob' ? upload(ports, request, id, sha, n) : missing()
  }
