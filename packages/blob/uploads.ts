// An app's uploads in its own words, on yaks.app and on a box alike: the
// content, `blob{bytes}` at the bytes' address with what a picture measures
// as `image{w, h}`, and the use of it, `attachment{blob, mime, name}`
// (@yaks/platform/app-vocab). Its pages read both (files.md), so these are the words
// every host's file door writes for an app (@yaks/blob/routes `naming`). A
// model's media is an `artifact` (@yaks/blob), which an attachment may name
// instead.
import { type Bundle, type Comp, minted } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { type Representation, representation } from './representation.ts'
import { type Clock, resolvers, system, within } from '@yaks/fp'
import {
  arrived,
  type File,
  type Naming,
  type Read,
  Untaken,
} from './upload.ts'
import type { Slice } from './routes.ts'
import { contentType } from './identify.ts'
import { json } from './answer.ts'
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

// The content row and any attachment naming it, for one address or a set.
let names = (sha: string | string[]) =>
  line`.entity.eid=${sha} .blob|.entity.eid=${sha} .artifact|.attachment.blob=${sha}|.attachment.artifact=${sha}`

/** The rows naming an app's uploads, and what they say. Bytes none of
 * `names` answers for are served no more, and retained for recovery from trash. */
export let uploads: Naming = {
  apart: true,
  seen: (...asked) => seen!(...asked),
  served: async (read, scope, sha, eid) =>
    (await servableUploads(read, scope, [{ sha, eid }]))[0],
  rows: ({ sha, use, mime, name, bytes, size }) => [
    { entity: { eid: sha }, blob: { bytes }, ...size ? { image: size } : {} },
    {
      entity: { eid: use },
      attachment: { blob: sha, mime, ...name ? { name } : {} },
    },
  ],
  said: (rows, { sha, use }) => {
    let file = comp(rows, use, 'attachment')
    if (file && (file.blob == sha || file.artifact == sha)) {
      return {
        mime: text(file.mime) || text(file.media_type),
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
  names,
  // An upload's content is `blob{bytes}`; a model's media an attachment
  // names is `artifact{size}`.
  listing: {
    named: (row) => {
      let file = row.attachment as Comp | undefined
      let sha = text(file?.blob) || text(file?.artifact)
      return sha
        ? { sha, name: text(file!.name), mime: text(file!.mime) }
        : null
    },
    chosen: (eids) =>
      line`.entity.eid=${eids} .attachment|.attachment.blob=${eids}|.attachment.artifact=${eids}`,
    content: (shas) => line`.entity.eid=${shas} ?blob ?artifact ?created`,
    measured: (row) => {
      let [name, size] = row.blob ? ['blob', 'bytes'] : ['artifact', 'size']
      let content = row[name] as Comp | undefined
      let bytes = content?.[size], crc = content?.crc32
      return typeof bytes == 'number'
        ? {
          bytes,
          ...typeof crc == 'number' ? { crc } : {},
          ...arrived(row),
          kept: (crc) => [{
            entity: { eid: row.entity.eid },
            [name]: { crc32: crc },
            $was: { [name]: { [size]: token(bytes) } },
          }],
        }
        : null
    },
  },
}

/** An internal store read for the immutable representations of uploads. */
export let SERVABLE = '/uploads/servable'
export let UPLOAD_PERMISSIONS = '/uploads/permissions'
export let UPLOAD_BATCH = 64

export type UploadAddress = { sha: string; eid: string }
export type UploadRead = (
  asks: UploadAddress[],
) => Promise<(Representation | null)[]>

let digest = /^[0-9a-f]{64}$/
export let uploadAddress = (value: unknown): value is UploadAddress =>
  !!value && typeof value == 'object' && 'sha' in value && 'eid' in value &&
  typeof value.sha == 'string' && digest.test(value.sha) &&
  typeof value.eid == 'string' && digest.test(value.eid)

let uses = (sha: string) =>
  line`(.attachment.blob=${sha}|.attachment.artifact=${sha}) .limit=1`

let typeOf = (row?: Bundle) =>
  text((row?.artifact as Comp | undefined)?.media_type)

// What one use says of its bytes. A model's media leaves its type to the
// artifact it names.
let sayingOf = (row: Bundle | undefined, type = '') => {
  let file = row?.attachment as Comp | undefined
  return {
    mime: text(file?.mime) || text(file?.media_type) || type,
    name: text(file?.name),
  }
}

/** What the rows `read` answers say of the bytes at `sha`, its type read off
 * the bytes where no row says one; null where no row names them. */
let seen: Naming['seen'] = async (read, scope, sha, head) => {
  let [use] = await read(uses(sha))
  let { mime, name } = sayingOf(use)
  if (!mime) {
    let [content] = await read(line`.entity.eid=${sha} (.blob|.artifact)`)
    if (!use && !content) return null
    mime = typeOf(content)
  }
  if (!mime || mime == 'application/octet-stream') {
    let first = await head(sha)
    if (first) mime = await contentType(first.bytes, mime, first.whole)
  }
  return representation(scope, sha, mime, name)
}

/** Several representations in one read, each answered only where a row the
 * reader sees says it. The `representation` row kept for an address was
 * written for whoever uploaded, so it is no proof for this reader. */
export let servableUploads = async (
  read: Read,
  scope: string,
  asks: UploadAddress[],
): Promise<(Representation | null)[]> => {
  if (!asks.length) return []
  let rows = await read(names([...new Set(asks.map(({ sha }) => sha))]))
  let types = new Map(rows.map((row) => [row.entity.eid, typeOf(row)]))
  let said = new Map<string, Representation>()
  for (let row of rows) {
    let file = row.attachment as Comp | undefined
    let sha = file ? text(file.blob) || text(file.artifact) : row.entity.eid
    let { mime, name } = sayingOf(row, types.get(sha))
    if (!sha || !mime) continue
    let rep = representation(scope, sha, mime, name)
    said.set(rep.eid, rep.row)
  }
  return asks.map(({ sha, eid }) => {
    let rep = said.get(eid)
    return rep?.address == sha ? rep : null
  })
}

/** Gather nearby reads from callers that share an object and standing. */
export let uploadReads = (
  read: UploadRead,
  clock: Clock = system,
  delay = 4,
): (address: UploadAddress) => Promise<Representation | null> => {
  type Ask =
    & { address: UploadAddress }
    & ReturnType<typeof resolvers<Representation | null>>
  let pending = new Map<string, Ask>()
  let stop = () => {}
  let flush = async () => {
    stop()
    let asks = [...pending.values()]
    pending.clear()
    try {
      let answers = await read(asks.map((ask) => ask.address))
      asks.forEach((ask, i) => ask.resolve(answers[i]))
    } catch (error) {
      asks.forEach((ask) => ask.reject(error))
    }
  }
  return (address: UploadAddress) => {
    let key = address.sha + address.eid
    let held = pending.get(key)
    if (held) return held.promise
    let ask = { address, ...resolvers<Representation | null>() }
    if (!pending.size) stop = clock.after(delay, () => void flush())
    pending.set(key, ask)
    if (pending.size == UPLOAD_BATCH) void flush()
    return ask.promise
  }
}

/** An anonymous read joins the requests from other Files isolates before
 * reaching the app Store. A group holds one view of the app's standing. */
export let uploadPermissions = <At>(
  read: (at: At, asks: UploadAddress[]) => ReturnType<UploadRead>,
  clock: Clock = system,
): (
  key: string,
  at: At,
  ask: UploadAddress,
) => Promise<Representation | null> => {
  type Group = { read: ReturnType<typeof uploadReads>; waiting: number }
  let groups = new Map<string, Group>()
  return async (key, at, ask) => {
    let group = groups.get(key)
    if (!group) {
      group = {
        read: uploadReads((asks) => read(at, asks), clock, 20),
        waiting: 0,
      }
      groups.set(key, group)
    }
    group.waiting++
    try {
      return await group.read(ask)
    } finally {
      if (!--group.waiting) groups.delete(key)
    }
  }
}

export class UploadReadTimeout extends Error {
  constructor(ms: number) {
    super(
      `the app's store did not say within ${
        ms / 1000
      } s whether an upload is served`,
    )
    this.name = 'UploadReadTimeout'
  }
}

/** Let the Store transport finish its overload backoff, then send a read
 * again if it went silent. Cancel the old caller before resending. */
export let readUpload = async <T>(
  read: (signal: AbortSignal) => Promise<T>,
  clock?: Clock,
): Promise<T> => {
  let waits = [16_000, 5_000]
  for (let wait of waits) {
    let stop = new AbortController()
    let answer = await within(
      read(stop.signal).then((value) => ({ value })),
      wait,
      clock,
    )
    if (answer) return answer.value
    stop.abort()
  }
  throw new UploadReadTimeout(waits[0] + waits[1])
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
