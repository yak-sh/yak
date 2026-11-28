// An app's uploads in its own words, on yaks.app and on a box alike: the
// content, `blob{bytes}` at the bytes' address with what a picture measures
// as `image{w, h}`, and the use of it, `attachment{blob, mime, name}`
// (./app-vocab.ts). Its pages read both (files.md), so these are the words
// every host's file door writes for an app (@yaks/blob/routes `naming`). A
// model's media is an `artifact` (@yaks/blob), which an attachment may name
// instead.
import { type Bundle, type Comp, minted } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { type File, type Naming, type Read, Untaken } from '@yaks/blob/upload'
import type { Slice } from '@yaks/blob/routes'
import { json } from './refused.ts'
import { UPLOAD_OWNER, UPLOAD_ROW } from './upload-client-path.ts'

/** Where an app's file door answers, beside its pages. */
export let UPLOADS = '/api/blob/'

// An open tab can outlast its sign-in. Check ownership on the request that
// carries bytes, so switching accounts during a queue never sends their files.
export let uploadRefusal = (
  request: Request,
  person: string | null,
): Response | null => {
  let owner = request.headers.get(UPLOAD_OWNER)
  return owner == null || owner == (person ?? 'anonymous') ? null : json(
    403,
    'upload_owner_changed',
    'Sign back in as the person who queued this file to finish uploading it.',
  )
}

let comp = (rows: Bundle[], eid: string, name: string) =>
  rows.find((r) => r.entity.eid == eid)?.[name] as Comp | undefined

let text = (v: unknown) => typeof v == 'string' ? v : ''

/** Convert the caller's pending row in the same transaction as the blob. */
export let finishUpload =
  (read: Read, owner: string | null) =>
  async (request: Request, file: File): Promise<File> => {
    let eid = request.headers.get(UPLOAD_ROW)
    if (!eid) return file
    if (!owner || !minted(eid) || !eid.includes('-')) {
      throw new Untaken(
        403,
        'upload_owner_changed',
        'This upload belongs to another person.',
      )
    }
    let [row] = await read(line`.entity.eid=${eid}&*`)
    let pending = row?.pending_upload as Comp | undefined
    let attachment = row?.attachment as Comp | undefined
    let created = row?.created as Comp | undefined
    let rest = file.bundles.filter((b) => b.entity.eid != file.use)
    if (attachment?.blob == file.sha && created?.by == owner) {
      return { ...file, use: eid, bundles: rest }
    }
    if (pending?.by != owner) {
      throw new Untaken(
        409,
        'pending_upload_gone',
        'This file is no longer queued.',
      )
    }
    if (pending.bytes != file.bytes) {
      throw new Untaken(
        400,
        'upload_size_changed',
        'Choose the original file again.',
      )
    }
    return {
      ...file,
      use: eid,
      bundles: [...rest, {
        entity: { eid },
        attachment: {
          blob: file.sha,
          mime: file.mime,
          name: file.name,
          ...typeof pending.group == 'string' && pending.group
            ? { group: pending.group }
            : {},
        },
        pending_upload: null,
        pending_upload_failed: null,
        $was: {
          pending_upload: {
            by: token(owner),
            at: token(pending.at),
            group: token(pending.group),
          },
          tombstone: { '': null },
        },
      }],
    }
  }

/** The rows naming an app's uploads, and what they say. Bytes none of
 * `names` answers for are served no more, and retained for recovery from trash. */
export let uploads: Naming = {
  rows: ({ sha, use, mime, name, bytes, size }) => [
    { entity: { eid: sha }, blob: { bytes }, ...size ? { image: size } : {} },
    {
      entity: { eid: use },
      attachment: { blob: sha, mime, ...name ? { name } : {} },
    },
  ],
  said: (rows, { sha, use }) => {
    let file = comp(rows, use, 'attachment')
    if (file) {
      return {
        mime: text(file.mime),
        name: text(file.name),
        fix: (mime) => [{
          entity: { eid: use },
          attachment: { mime },
          $was: {
            attachment: {
              blob: token(file.blob),
              mime: token(file.mime),
              name: token(file.name),
            },
          },
        }],
      }
    }
    let artifact = comp(rows, sha, 'artifact')
    return artifact
      ? {
        mime: text(artifact.media_type),
        name: '',
        fix: (mime) => [{
          entity: { eid: sha },
          artifact: { media_type: mime },
          $was: { artifact: { media_type: token(artifact.media_type) } },
        }],
      }
      : null
  },
  current: async (read, sha) => {
    let rows = await read(line`.attachment.blob=${sha}&.limit=1`)
    let use = rows[0]?.entity.eid
    return use ? uploads.said(rows, { sha, use }) : null
  },
  // The content row while it carries the bytes (an upload's `blob`, a
  // model's `artifact`), and any attachment pointing at them.
  names: (sha) =>
    line`.entity.eid=${sha} .blob|.entity.eid=${sha} .artifact|.attachment.blob=${sha}|.attachment.artifact=${sha}`,
}

/** The JPEG at a portrait's address, held within its photo's crop batch. */
export let portraitSlice = async (
  read: Read,
  sha: string,
): Promise<Slice | null> => {
  let [row] = await read(
    line`.portrait.artifact=${sha} .portrait.batch .limit=1`,
  )
  let portrait = row?.portrait as Comp | undefined
  if (!portrait) return null
  let { batch, offset, bytes } = portrait
  if (
    typeof batch != 'string' || !/^[0-9a-f]{64}$/.test(batch) ||
    typeof offset != 'number' || !Number.isSafeInteger(offset) || offset < 0 ||
    typeof bytes != 'number' || !Number.isSafeInteger(bytes) || bytes < 1
  ) throw new Error(`invalid portrait location for ${sha}`)
  return { object: batch, offset, size: bytes, mime: 'image/jpeg' }
}
