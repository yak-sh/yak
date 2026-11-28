import type { Uploaded } from '@yaks/blob/browser'
import type { Bundle, Eid } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { FileInfo, UploadRow } from './upload-rows.ts'

/** The app client that owns the pending list. */
export type UploadStore = {
  by: string
  group?: string
  blobUrl?: (eid: Eid) => string
  readOnce: (query: string) => Promise<Bundle[]>
  apply: (bundles: Bundle[], opts?: { key?: string }) => Promise<unknown>
}

type Pending = Bundle & {
  pending_upload: FileInfo & { by: string; at: string }
  pending_upload_failed?: { reason: string }
}

type Attachment = Bundle & { attachment: { blob: Eid; mime: string } }
type Image = Bundle & { image?: { w: number; h: number } }

let alive = { tombstone: { '': null } }

export let uploadStore = (
  { by, group, blobUrl = (eid) => './api/blob/' + eid, readOnce, apply }:
    UploadStore,
) => {
  let current = { ...alive, pending_upload: { by: token(by) } }
  let listed = group
    ? line`.pending_upload.group=${group} ?pending_upload_failed`
    : '.pending_upload !pending_upload.group ?pending_upload_failed'
  return {
    list: async (queue: string): Promise<UploadRow[]> =>
      (await readOnce(listed) as Pending[])
        .map(({ entity, pending_upload, pending_upload_failed }) => ({
          eid: entity.eid,
          registered: true,
          upload: {
            name: pending_upload.name,
            path: pending_upload.path,
            bytes: pending_upload.bytes,
            mime: pending_upload.mime,
            at: pending_upload.at,
            queue,
          },
          upload_failed: pending_upload_failed,
        })),
    completed: async (rows: UploadRow[]): Promise<Map<Eid, Uploaded>> => {
      let completed = new Map<Eid, Uploaded>()
      for (let start = 0; start < rows.length; start += 100) {
        let batch = rows.slice(start, start + 100)
        let pending = new Map(batch.map((row) => [row.eid, row.upload]))
        let attachments = await readOnce(
          line`.entity.eid=${[...pending.keys()]} .attachment.blob`,
        ) as Attachment[]
        if (!attachments.length) continue
        let images = await readOnce(
          line`.entity.eid=${attachments.map((a) => a.attachment.blob)} .image`,
        ) as Image[]
        let sizes = new Map(
          images.map(({ entity, image }) => [entity.eid, image]),
        )
        for (let { entity, attachment } of attachments) {
          let upload = pending.get(entity.eid)
          if (!upload) continue
          let { blob, mime } = attachment
          completed.set(entity.eid, {
            eid: blob,
            attachment: entity.eid,
            url: blobUrl(blob),
            mime,
            bytes: upload.bytes,
            ...sizes.get(blob),
          })
        }
      }
      return completed
    },
    add: (rows: UploadRow[]) =>
      apply(
        rows.map(({ eid, upload: { queue: _queue, ...file } }) => ({
          entity: { eid },
          pending_upload: { ...file, by, ...group ? { group } : {} },
          $was: { ...alive, attachment: { '': null } },
        })),
        { key: `upload:${token(rows.map(({ eid }) => eid))}` },
      ),
    failed: (eid: Eid, failure: { reason: string } | null) =>
      apply([{
        entity: { eid },
        pending_upload_failed: failure && { reason: failure.reason },
        $was: current,
      }]),
    cancel: (eid: Eid) =>
      apply([{
        entity: { eid },
        $delete: true,
        $was: { attachment: { '': null } },
      }]),
  }
}
