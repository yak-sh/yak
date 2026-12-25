import { isImageSource, signedBlobImage } from './blob-images.ts'
import type { Signer } from './signer.ts'

/** Lend the inference Worker the private source for a remote transformation. */
export let faceInput = async (
  url: URL,
  app: string,
  sha: string,
  size: number,
  mime: string | undefined,
  signer: Signer | undefined,
): Promise<URL | undefined> => {
  if (!signer || !mime || !isImageSource(mime) || size > 100_000_000) return
  return await signedBlobImage(url, app, sha, mime, signer)
}
