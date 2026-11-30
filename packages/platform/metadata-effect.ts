// The post-commit scan belongs to the content address, shared by every attachment.
import type { Blobs, Opened } from '@yaks/blob'
import type { Handler } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import type { Lent } from './lent.ts'

let scan = async (source: Opened | Uint8Array, pdf?: Lent['pdfMetadata']) => {
  let bytes = source instanceof Uint8Array ? source.byteLength : source.size
  if (!bytes) return {}
  let { fileMetadata } = await import('./file-metadata.ts')
  let fields = await fileMetadata(
    bytes,
    async (to) =>
      source instanceof Uint8Array ? source.subarray(0, to) : new Uint8Array(
        await new Response(
          await source.read({ from: 0, to }),
        ).arrayBuffer(),
      ),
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
  pdf?: Lent['pdfMetadata'],
): Handler =>
async (event, tx, write) => {
  let { eid } = event.entity
  if (!/^[a-f0-9]{64}$/.test(eid)) return
  let [row] = await tx.get([eid], ['blob', 'metadata'])
  let size = (row?.blob as Comp | undefined)?.bytes
  if (typeof size != 'number' || row.metadata) return
  let blobs = await store()
  let source = blobs.open ? await blobs.open(eid) : await blobs.get(eid)
  // Historical graph rows can outlive their objects. A missing object has
  // no metadata. A storage failure still propagates to the effect pool.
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
