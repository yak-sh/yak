import { isImageSource, signedBlobImage } from './blob-images.ts'

/** Lend the inference Worker the private source for a remote transformation. */
export let faceInput = async (
  url: URL,
  app: string,
  sha: string,
  size: number,
  mime: string | undefined,
  secret: string | undefined,
): Promise<URL | undefined> => {
  if (!secret || !mime || !isImageSource(mime) || size > 100_000_000) return
  return await signedBlobImage(url, app, sha, mime, secret)
}
