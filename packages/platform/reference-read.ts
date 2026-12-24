// Where a reference photo's bytes are kept, and reading them: the seller's
// store writes them, and a model request reads the original.
import {
  type Artifact,
  artifactBytes,
  type Bucket,
  objectBlobs,
} from '@yaks/blob'
import { sha256 } from '@yaks/graph'

/** The bucket prefix every order's photos are under. */
export let REFERENCES = '.references/'
/** A SHA-256 as it names a photo. */
export let DIGEST: RegExp = /^[a-f0-9]{64}$/

export let referenceId = (group: string, sha: string): string =>
  group + sha256(group + sha).slice(0, 32)
export let referenceDir = (scope: string, group: string): string =>
  REFERENCES + sha256(scope) + '/' + group + '/'
export let referenceFolder = (scope: string, id: string): string =>
  referenceDir(scope, id.slice(0, 32)) + id.slice(32) + '/'
export let referenceWhere = (
  folder: string,
): { prefix: string; ledger: string } => ({
  prefix: folder + 'image/',
  ledger: folder + 'parts/',
})

/** The artifact id binds a digest to one order, even when two orders use
 * the same photograph. Ordinary artifacts use the digest itself as id. */
export let isReference = (id: string, address: string): boolean =>
  DIGEST.test(id) && referenceId(id.slice(0, 32), address) == id

/** The model reads the original, checking its length and digest. */
export let referenceBytes = (
  bucket: Bucket,
  scope: string,
  id: string,
  artifact: Artifact,
): Promise<Uint8Array | undefined> => {
  if (!isReference(id, artifact.address)) throw new Error('Invalid reference')
  return artifactBytes(
    objectBlobs(bucket, referenceWhere(referenceFolder(scope, id)).prefix),
    artifact,
  )
}
