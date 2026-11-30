import { bodyOf, holding } from '@yaks/blob'
import type { Photo } from '@yaks/face/protocol'
import { isRaster, remoteBlobImage } from './blob-images.ts'

/** Face positions are fractions of the oriented image, so they map back to
 * the original without a coordinate change. */
export let faceInput = async (
  url: URL,
  app: string,
  sha: string,
  size: number,
  mime: string | undefined,
  secret: string | undefined,
): Promise<Photo | undefined> => {
  if (!secret || !mime || !isRaster(mime) || size > 100_000_000) return
  let photo = await remoteBlobImage(url, app, sha, mime, secret, 2048)
  if (!photo.ok || photo.headers.get('content-type') != 'image/webp') {
    await photo.body?.cancel()
    throw new Error(`Face input transformation returned ${photo.status}`)
  }
  let bytes = await holding(bodyOf(photo), 8 * 1024 * 1024)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw new Error('Resized face input exceeded 8 MiB')
  }
  return { size: bytes.byteLength, bytes: new Blob([bytes]).stream() }
}
