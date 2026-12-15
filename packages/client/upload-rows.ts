import type { FileHash, Uploaded } from '@yaks/blob/browser'
import { type Progress, progress } from '@yaks/effects/progress'
import type { Bundle, Eid } from '@yaks/graph'
import type { PropSchema, VocabDoc } from '@yaks/vocab'

export type FileInfo = {
  name: string
  path: string
  bytes: number
  mime: string
}
export type Parts = { size: number; sent: number[] }
export type UploadRow = {
  eid: Eid
  upload: FileInfo & { queue: string; at: string }
  registered?: true
  hash?: FileHash
  upload_parts?: Parts
  upload_result?: Omit<Uploaded, 'eid'> & { blob: string }
  upload_failed?: { reason: string; missing?: boolean }
}

/** The rows of a queue restored from IndexedDB into the page's graph. */
export type UploadBundle =
  & Bundle
  & Omit<UploadRow, 'eid' | 'hash' | 'upload' | 'registered'>
  & {
    upload: UploadRow['upload'] & {
      status: 'queued' | 'sending' | 'waiting' | 'done' | 'failed'
    }
    upload_sending?: Record<string, never>
    upload_waiting?: { reason?: string }
  }

let string = { type: 'string' }
let integer = { type: 'integer' }
let comp = (properties: Record<string, PropSchema>) => ({
  component: true,
  sync: 'none',
  durable: 'connection',
  journal: false,
  properties,
})

export let uploadWords: VocabDoc = {
  $defs: {
    upload: {
      ...comp({
        name: string,
        path: string,
        mime: string,
        bytes: integer,
        queue: string,
        at: { type: 'string', format: 'date-time' },
      }),
      status: {
        upload_result: 'done',
        upload_failed: 'failed',
        upload_waiting: 'waiting',
        upload_sending: 'sending',
        default: 'queued',
      },
    },
    upload_parts: comp({
      size: integer,
      sent: { type: 'array', items: integer },
    }),
    upload_sending: comp({}),
    upload_waiting: comp({ reason: string }),
    upload_failed: comp({ reason: string, missing: { type: 'boolean' } }),
    upload_result: comp({
      blob: string,
      attachment: string,
      url: string,
      mime: string,
      bytes: integer,
      w: integer,
      h: integer,
    }),
  },
}

export let missingFile = (path: string) => ({
  reason: `Choose ${path} again. The browser no longer has this file.`,
  missing: true,
})

export let missingUpload = (row: UploadRow): UploadRow => ({
  ...row,
  upload_failed: missingFile(row.upload.path),
})

/** Why a file waits to be sent again, when it is not the connection. */
export type Wait = { reason?: string }

export let showUpload = (
  { eid, ...row }: UploadRow,
  phase?: 'sending' | 'waiting',
  wait: Wait = {},
): Bundle => ({
  entity: { eid },
  upload: row.upload,
  upload_parts: row.upload_parts ?? null,
  upload_result: row.upload_result ?? null,
  upload_failed: row.upload_failed ?? null,
  upload_sending: phase == 'sending' ? {} : null,
  upload_waiting: phase == 'waiting' ? wait : null,
})

/** A file's accepted byte count, as far as the blob door has acknowledged. */
export let uploadedBytes = (
  { upload, upload_parts, upload_result }: UploadBundle,
): number =>
  upload_result ? upload.bytes : (upload_parts?.sent ?? []).reduce(
    (sum, n) =>
      sum +
      Math.min(upload_parts!.size, upload.bytes - (n - 1) * upload_parts!.size),
    0,
  )

/** A queue row only appears after the browser commits the file. A receipt
 * replaces the bytes, and a missing file must be picked again. */
export let uploadProgress = (
  row: UploadBundle,
  online: boolean,
): Progress => {
  let { upload_failed: failure, upload_waiting: wait } = row
  let kept = !online || failure || wait
  return progress({
    state: row.upload_result
      ? 'done'
      : failure
      ? 'failed'
      : wait
      ? 'retry'
      : 'pending',
    waiting: !online,
  }, {
    kept: kept && !failure?.missing ? 'Saved on this device.' : undefined,
    pending: row.upload_sending ? 'Uploading' : 'Waiting its turn',
    waiting: 'Upload resumes when you reconnect.',
    retrying:
      (wait?.reason ?? 'The upload service hasn’t confirmed this file.') +
      ' We’ll retry automatically.',
    failed: failure && !failure.missing
      ? `${failure.reason} You can retry this upload.`
      : failure?.reason ?? '',
    done: 'Uploaded',
  })
}
