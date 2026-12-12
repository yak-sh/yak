import {
  type Artifact,
  type Bucket,
  memoryMultipart,
  type Multipart,
} from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { referenceFiles } from './reference-files.ts'

export type ReferenceProbe = {
  fetch: (path: string, init?: RequestInit) => Promise<Response>
  artifacts: Map<string, Artifact>
  bucket: Bucket & Multipart
}

/** Seller binding for an in-process order with its own bucket and artifact rows. */
export let referenceProbe = (scope = 'test', ready = true): ReferenceProbe => {
  let { bucket: memory } = memoryBucket()
  let bucket = {
    ...memory,
    ...memoryMultipart((key, bytes) => memory.put(key, bytes).then(() => {})),
  }
  let artifacts = new Map<string, Artifact>()
  let serve = referenceFiles({
    bucket,
    scope,
    ready: () => Promise.resolve(ready),
    find: (id) => Promise.resolve(artifacts.get(id)),
    keep: (id, artifact) => {
      artifacts.set(id, artifact)
      return Promise.resolve()
    },
  })
  return {
    bucket,
    artifacts,
    fetch: (path, init) => {
      let request = new Request(new URL(path, 'https://seller.invalid'), init)
      return serve(request, new URL(request.url).pathname)
    },
  }
}
