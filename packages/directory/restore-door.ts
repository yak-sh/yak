// The one door a held Worker answers (./object-backup.ts `restoreHold`): an
// owner's restore command (./restore-remote.ts) puts files, workbenches and
// store snapshots into the empty account through it, with the key that Worker
// was given for the restore. A store's snapshot is staged in the bucket first,
// since a request's body has a limit a store can pass.
import { type Bucket, bucketObjects } from '@yaks/blob'
import type { Multipart } from '@yaks/blob'
import { type Namespace, stubOf } from '@yaks/durable-object/door'
import { retried } from '@yaks/durable-object/resets'
import { sha256 } from '@yaks/graph/sha256'
import type { Classes } from '@yaks/sandbox/backup'
import type { Head, SnapshotManifest } from '@yaks/sandbox/recovery'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import type { DirectoryAsk } from './held-directory.ts'
import { RECOVER_METHOD, RESTORE_METHOD } from './object-hosts.ts'

export let RESTORE_PATH = '/_restore/'

type Files = Bucket & Multipart
type Host = Partial<Classes> & {
  RESTORE_KEY?: string
  BLOBS: Files
  MODEL_RECEIPTS: Files
  STORE: Namespace
  BUILDER: Namespace
}

let no = (status: number, message: string) =>
  new Response(message, { status, headers: { 'cache-control': 'no-store' } })
let done = (value: unknown = null) => Response.json(value)

let inBucket = async (
  bucket: Files,
  op: string,
  q: URLSearchParams,
  request: Request,
): Promise<Response> => {
  let key = q.get('key') ?? '', upload = q.get('upload') ?? ''
  let assembly = () => bucket.resumeMultipartUpload(key, upload)
  switch (op) {
    case 'head': {
      let found = await bucket.head(key)
      return done(found && { size: found.size, etag: found.etag })
    }
    case 'get': {
      let offset = q.get('offset')
      let found = await bucket.get(
        key,
        offset == null
          ? undefined
          : { range: { offset: +offset, length: +q.get('length')! } },
      )
      return found
        ? new Response(found.body, {
          headers: { 'x-size': String(found.size), 'x-etag': found.etag },
        })
        : no(404, 'no such object')
    }
    case 'put':
      await bucket.put(key, await request.arrayBuffer())
      return done()
    case 'delete':
      await bucket.delete(await request.json())
      return done()
    case 'list':
      return done(await bucket.list(await request.json()))
    case 'copy': {
      let from = await bucket.get(q.get('from') ?? '')
      if (!from) return no(404, 'no such object')
      await bucketObjects(bucket).put(key, {
        stream: from.body,
        size: from.size,
      })
      return done()
    }
    case 'create':
      return done({
        uploadId: (await bucket.createMultipartUpload(key)).uploadId,
      })
    case 'part':
      return done(
        await assembly().uploadPart(
          +q.get('part')!,
          new Uint8Array(await request.arrayBuffer()),
        ),
      )
    case 'complete':
      return done({
        size: (await assembly().complete(await request.json())).size,
      })
    case 'abort':
      await assembly().abort()
      return done()
  }
  return no(404, 'no such bucket call')
}

let imported = async (env: Host, q: URLSearchParams): Promise<Response> => {
  let staged = await env.BLOBS.get(q.get('from') ?? '')
  if (!staged) return no(404, 'no staged snapshot')
  let store = stubOf(
    q.get('kind') == 'operator' ? env.BUILDER : env.STORE,
    q.get('name')!,
    q.get('at') ?? undefined,
  ) as ReturnType<typeof stubOf> & {
    [RESTORE_METHOD](body: ReadableStream<Uint8Array>): Promise<Response>
  }
  return await store[RESTORE_METHOD](staged.body)
}

let workbench = async (
  env: Host,
  op: string,
  q: URLSearchParams,
  request: Request,
): Promise<Response> => {
  let boxes = q.get('class') == 'CODER' ? env.CODER : env.WORKBENCH
  if (!boxes) return no(404, 'no containers of this class')
  let id = boxes.idFromName(q.get('name')!)
  if (op == 'id') return done({ id: String(id) })
  if (op != 'adopt') return no(404, 'no such workbench call')
  await (boxes.get(id) as unknown as {
    adopt(head: Head | SnapshotManifest): Promise<void>
  })
    .adopt(await request.json())
  return done()
}

// The directory where it stands, copied, put back or reconciled. A deploy that
// resets it under a call loses the answer: what only reads is asked again of
// the instance that took its place. A rewind or a landing may have happened, so
// it is asked once and its caller told.
let directory = async (env: Host, ask: DirectoryAsk): Promise<Response> =>
  await retried(
    () =>
      (stubOf(env.STORE, PLATFORM_OBJECT) as
        & ReturnType<typeof stubOf>
        & { [RECOVER_METHOD](ask: DirectoryAsk): Promise<Response> })[
        RECOVER_METHOD
      ](ask),
    ask.op == 'bookmark' || ask.op == 'copy',
  )

/** Answer the restore command, and tell anyone else the platform is not up. */
export let restoreDoor = async (
  bound: object,
  request: Request,
): Promise<Response> => {
  let env = bound as Host
  let { pathname, searchParams: q } = new URL(request.url)
  if (!pathname.startsWith(RESTORE_PATH)) {
    return new Response('This platform is being restored.', {
      status: 503,
      headers: { 'retry-after': '3600', 'cache-control': 'no-store' },
    })
  }
  let given = request.headers.get('authorization') ?? ''
  if (
    !env.RESTORE_KEY || sha256(given) != sha256(`Bearer ${env.RESTORE_KEY}`)
  ) return no(403, 'the restore key is required')
  let [part, op = ''] = pathname.slice(RESTORE_PATH.length).split('/')
  switch (part) {
    case 'blobs':
      return await inBucket(env.BLOBS, op, q, request)
    case 'models':
      return await inBucket(env.MODEL_RECEIPTS, op, q, request)
    case 'store':
      return await imported(env, q)
    case 'workbench':
      return await workbench(env, op, q, request)
    case 'directory':
      return await directory(env, await request.json())
  }
  return no(404, 'no such restore call')
}
