// The post-commit scan belongs to the content address, shared by every attachment.
import type { Blobs } from '@yaks/blob'
import type { Handler } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'

export let extractMetadata = (
  store: () => Blobs | Promise<Blobs>,
): Handler =>
async (event, tx, write) => {
  let { eid } = event.entity
  if (!/^[a-f0-9]{64}$/.test(eid)) return
  let [row] = await tx.get([eid], ['blob', 'metadata'])
  let size = (row?.blob as Comp | undefined)?.bytes
  if (typeof size != 'number' || row.metadata) return
  let blobs = await store()
  let object = await blobs.open?.(eid)
  let read = async (to: number) => {
    if (!to) return new Uint8Array()
    if (object) {
      return new Uint8Array(
        await new Response(
          await object.read({ from: 0, to }),
        ).arrayBuffer(),
      )
    }
    let data = blobs.open ? undefined : await blobs.get(eid)
    if (!data) throw new Error('Upload bytes are missing: ' + eid)
    return data.subarray(0, to)
  }
  let { fileMetadata } = await import('./file-metadata.ts')
  let fields = await fileMetadata(size, read)
  let metadata = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  )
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
