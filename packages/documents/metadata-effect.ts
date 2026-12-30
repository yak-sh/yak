// The post-commit scan belongs to the content address, shared by every attachment.
import { fault } from '@yaks/api'
import { type Blobs, holding, type Opened } from '@yaks/blob'
import type { Handler } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import type { PdfMetadata } from './pdf-metadata.ts'

/** Parse a PDF's metadata outside the process that owns the graph. */
export type PdfReader = (
  body: ReadableStream<Uint8Array>,
) => Promise<PdfMetadata>

let prefix = async (source: Opened | Uint8Array, size: number) => {
  if (source instanceof Uint8Array) return source.subarray(0, size)
  let bytes = await holding({
    stream: await source.read({ from: 0, to: size - 1 }),
  }, size)
  if (bytes instanceof Uint8Array) return bytes
  await bytes.stream.cancel()
  throw new Error('Upload metadata read exceeded its requested range')
}

let scan = async (source: Opened | Uint8Array, pdf?: PdfReader) => {
  let bytes = source instanceof Uint8Array ? source.byteLength : source.size
  if (!bytes) return {}
  let { fileMetadata } = await import('./file-metadata.ts')
  let fields = await fileMetadata(
    bytes,
    (size) => prefix(source, size),
    pdf && !(source instanceof Uint8Array)
      ? async () => await pdf(await source.read())
      : undefined,
  )
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  )
}

export let extractMetadata = (
  store: () => Blobs | Promise<Blobs>,
  pdf?: PdfReader,
): Handler =>
async (event, tx, write) => {
  let { eid } = event.entity
  if (!/^[a-f0-9]{64}$/.test(eid)) return
  let [row] = await tx.get([eid], ['blob', 'metadata'])
  let size = (row?.blob as Comp | undefined)?.bytes
  if (typeof size != 'number' || row.metadata) return
  let blobs = await store()
  let source = blobs.open ? await blobs.open(eid) : await blobs.get(eid)
  // Rows naming bytes the store does not hold are a wrong write to find and
  // repair, so a missing object is reported; its scan settles empty, so the
  // effect does not retry it. A storage failure propagates to the effect pool.
  if (!source) fault(new Error(`missing blob ${eid}`), 'metadata_extract')
  let metadata = source ? await scan(source, pdf) : {}
  try {
    await write([{
      entity: { eid },
      metadata,
      $was: { blob: { bytes: token(size) }, metadata: { '': null } },
    }])
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}
