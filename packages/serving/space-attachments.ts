/**
 * The files a space's Operator keeps in the space's bucket, each named by the
 * digest of its bytes. That digest is its attachment id: what a conversation
 * calls it, and what a tool reads it by.
 *
 * @module
 */
import { artifactBytes, type Blobs, type Bucket, prefixed } from '@yaks/blob'
import { r2Objects } from '@yaks/platform/bucket'
import type { Space } from '@yaks/platform/directory-types'
import { refuse } from '@yaks/tools/arguments'
import { attachmentPrefix } from './space-file.ts'

/** The space's Operator attachments, a @yaks/blob store under their prefix,
 * counted as every trip to the bucket is (@yaks/platform/bucket). */
export let attachments = (
  bucket: Bucket,
  space: Pick<Space, 'store'>,
): Blobs => prefixed(r2Objects(bucket), attachmentPrefix(space))

/** An attachment id, refused where it cannot be one. */
export let attachmentNamed = (id: string): string => {
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw refuse('arguments', `attachment: ${id} is not an attachment id`)
  }
  return id
}

/** The bytes of the space's attachment by its id, or null when the space
 * keeps none by it; bytes that are not the ones it names throw (@yaks/blob
 * `artifactBytes`). */
export let attached = async (
  bucket: Bucket,
  space: Pick<Space, 'store'>,
  id: string,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  let kept = await artifactBytes(attachments(bucket, space), {
    address: attachmentNamed(id),
  })
  return (kept ?? null) as Uint8Array<ArrayBuffer> | null
}

/** The same attachment, with its length and a streaming body. */
export let opened = async (
  bucket: Bucket,
  space: Pick<Space, 'store'>,
  id: string,
): Promise<
  { sha: string; size: number; stream: ReadableStream<Uint8Array> } | null
> => {
  let source = await attachments(bucket, space).open!(attachmentNamed(id))
  return source
    ? { sha: id, size: source.size, stream: await source.read() }
    : null
}
