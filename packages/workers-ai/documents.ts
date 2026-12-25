import { mediaTypeOf } from '@yaks/blob'
import { call, type Observe, original } from '@yaks/outside'
import { converting } from './outside.ts'
import { faultCode, imaged } from '@yaks/blob/transform'
import { outside } from '@yaks/workerd/defects'

export type Conversion = { format: string; data?: string; error?: string }
export type Markdown = (
  file: { name: string; blob: Blob },
) => Promise<Conversion>
export type VisionImages = {
  input(stream: ReadableStream<Uint8Array>): {
    output(options: { format: string }): Promise<{ response(): Response }>
  }
}

// Cloudflare Images' code for a format it can't read.
let UNSUPPORTED = 9520

/**
 * A picture as bytes the vision model reads: PNG, JPEG, GIF and WebP as they
 * are, anything Cloudflare Images reads (an iPhone's HEIC photo, say)
 * converted to JPEG, and undefined for what neither reads.
 */
export let legible = async (
  images: VisionImages | undefined,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | undefined> => {
  let mime = mediaTypeOf(bytes)
  if (mime) return { bytes, mime }
  if (!images) return
  try {
    let picture = await imaged(
      'transform',
      () => new Blob([bytes]).stream(),
      async (stream) =>
        (await images.input(stream).output({ format: 'image/jpeg' }))
          .response(),
      outside(),
    )
    return {
      bytes: new Uint8Array(await picture.arrayBuffer()),
      mime: 'image/jpeg',
    }
  } catch (e) {
    if (faultCode(e) == UNSUPPORTED) return
    throw e
  }
}

/**
 * Format the binding's conversion answer. A transport failure still throws;
 * an unreadable format returns the reason its host records on the upload.
 * `observe` hears how the call fares.
 */
export let markdown = async (
  binding: { toMarkdown?: Markdown } | undefined,
  name: string,
  file: Response,
  observe?: Observe,
): Promise<{ text: string } | { reason: string }> => {
  if (!binding?.toMarkdown) throw new Error('No document converter bound')
  let sent = { name: name || 'document', blob: await file.blob() }
  let converted = await call(
    converting,
    () => binding.toMarkdown!(sent),
    { observe },
  ).catch((e) => {
    throw original(e)
  })
  return converted.format == 'error' || converted.data == null
    ? { reason: 'Document conversion failed: ' + converted.error }
    : { text: converted.data }
}
