// A bucket's objects as backup entries. A large object is an entry of its own.
// Small ones share a pack, one entry of at most one part.
//
// A changed member resends its whole pack, so a pack holds objects uploaded on
// one day, cut where a key's mark says: a day's new files make new packs, and
// one file's death moves no other pack's edges. Over yak-blobs (414,285 objects,
// 549 MB of them new in the day measured), that night reads 15,293 objects and
// sends 684 MB, in a backup of 25,732 entries. Packs cut by key alone would send
// about 1.9 GB.
import { lanes } from '@yaks/fp'
import {
  ObjectChanged,
  ObjectGone,
  readVersion,
  type Version,
  type Versions,
} from '@yaks/blob/version'
import { mark } from './marks.ts'
import { digest, encode, PART_BYTES } from './objects.ts'
import { collect } from './streams.ts'
import { Superseded } from './superseded.ts'
import type { Json, RestoredEntry, SourceEntry } from './types.ts'

/** The largest object a pack takes. */
export let SMALL = 256 * 1024
let PACK_BYTES = 4_000_000
let PACK_MOST = 400
let CUT = 64n
let DAY = 86_400_000
// The connections a Worker's request holds at once.
let LANES = 6

export type Member = {
  key: string
  size: number
  etag: string
  uploaded: string
}
export let memberOf = ({ key, size, etag, uploaded }: Version): Member => ({
  key,
  size,
  etag,
  uploaded: uploaded.toISOString(),
})
export let versionOf = (member: Member): Version => ({
  ...member,
  uploaded: new Date(member.uploaded),
})

/** What tells one version of one key from every other. */
export let identity = ({ key, etag, uploaded }: Version): string =>
  `${key}\n${etag}\n${uploaded.getTime()}`

let gone = (e: unknown) => e instanceof ObjectChanged || e instanceof ObjectGone

/** One bucket under the name its files are restored by, and who hears of a
 * version that was replaced or deleted before it was copied. */
export type From = {
  name: string
  bucket: Pick<Versions, 'get'>
  lost(version: Version): unknown
}

/** An object as an entry of its own, streamed. */
export let fileEntry = async (
  from: From,
  version: Version,
): Promise<SourceEntry> => {
  let member = memberOf(version)
  let revision = await digest(encode(member))
  let lose = async (e: unknown) => {
    if (!gone(e)) return e
    await from.lost(version)
    return new Superseded()
  }
  return {
    name: `files/${from.name}/${revision}`,
    revision,
    metadata: { bucket: from.name, file: member },
    open: async () => {
      let reader = (await readVersion(from.bucket, version).catch(async (e) => {
        throw await lose(e)
      })).getReader()
      return new ReadableStream<Uint8Array>({
        pull: async (out) => {
          let chunk = await reader.read().catch(async (e) => {
            throw await lose(e)
          })
          if (chunk.done) out.close()
          else out.enqueue(chunk.value)
        },
        cancel: (why) => reader.cancel(why),
      }, { highWaterMark: 0 })
    },
  }
}

let packed = (members: Member[], bodies: Uint8Array[]) => {
  let head = encode(members)
  let size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, head.length)
  return new Blob([size, head, ...bodies] as BlobPart[]).stream()
}

// Every member is read before the first byte leaves, so a pack that lost some
// is offered again as the rest, its bytes in hand.
let packEntry = async (
  from: From,
  versions: Version[],
  held?: Uint8Array[],
): Promise<SourceEntry> => {
  let members = versions.map(memberOf)
  let revision = await digest(encode(members))
  return {
    name: `files/${from.name}/${revision}`,
    revision,
    compression: 'gzip',
    metadata: { bucket: from.name, pack: members.length },
    open: async () => {
      if (held) return packed(members, held)
      let bodies: (Uint8Array | undefined)[] = versions.map(() => undefined)
      await lanes(LANES)([...versions.entries()], async ([i, version]) => {
        try {
          let body = await readVersion(from.bucket, version)
          bodies[i] = new Uint8Array(await new Response(body).arrayBuffer())
        } catch (e) {
          if (!gone(e)) throw e
          await from.lost(version)
        }
      })
      let read = bodies.filter((body) => body != undefined)
      if (read.length == bodies.length) return packed(members, read)
      throw new Superseded(
        read.length
          ? await packEntry(from, versions.filter((_, i) => bodies[i]), read)
          : undefined,
      )
    },
  }
}

type Open = { versions: Version[]; bytes: number }

/** Objects in key order as entries. */
export let entriesOf = async function* (
  from: From,
  versions: AsyncIterable<Version>,
): AsyncGenerator<SourceEntry> {
  let days = new Map<number, Open>()
  for await (let version of versions) {
    if (version.size > SMALL) {
      yield await fileEntry(from, version)
      continue
    }
    let day = Math.floor(version.uploaded.getTime() / DAY)
    let pack = days.get(day)
    if (pack && pack.bytes + version.size > PACK_BYTES) {
      yield await packEntry(from, pack.versions)
      pack = undefined
    }
    if (!pack) days.set(day, pack = { versions: [], bytes: 0 })
    pack.versions.push(version)
    pack.bytes += version.size
    if (
      mark(version.key) % CUT == 0n || pack.versions.length >= PACK_MOST
    ) {
      days.delete(day)
      yield await packEntry(from, pack.versions)
    }
  }
  for (let { versions } of days.values()) yield await packEntry(from, versions)
}

/** A file out of a backup, under the key it had in the bucket of that name. */
export type RestoredFile = {
  bucket: string
  version: Version
  body: ReadableStream<Uint8Array>
}

type About = { bucket?: string; file?: Member; pack?: number }

let checkedMember = (member: Member): Version => {
  if (
    !member || typeof member.key !== 'string' || !member.key ||
    typeof member.etag !== 'string' || !Number.isSafeInteger(member.size) ||
    member.size < 0 ||
    typeof member.uploaded !== 'string' ||
    !Number.isFinite(Date.parse(member.uploaded))
  ) {
    throw new Error('invalid backup file metadata')
  }
  return versionOf(member)
}

/** The files in a restored entry; none where it is something else. Read each
 * body before the next. */
export let filesOf = async function* (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
): AsyncGenerator<RestoredFile> {
  let { bucket, file, pack } = (entry.metadata ?? {}) as About
  if (!bucket) return
  if (file && pack === undefined) {
    return yield { bucket, version: checkedMember(file), body: entry.body }
  }
  if (pack === undefined && !file) return
  if (file || !Number.isSafeInteger(pack) || pack! < 1 || pack! > PACK_MOST) {
    throw new Error('invalid backup pack metadata')
  }
  let bytes = await collect(entry.body, PART_BYTES + 1024 * 1024)
  if (bytes.length < 4) throw new Error('truncated backup pack')
  let start = 4 +
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  if (start > bytes.length) throw new Error('truncated backup pack header')
  let members: Member[] = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, start)),
  )
  if (!Array.isArray(members) || members.length !== pack) {
    throw new Error('invalid backup pack header')
  }
  let versions = members.map(checkedMember)
  let total = versions.reduce((sum, { size }) => sum + size, start)
  if (total != bytes.length || versions.some(({ size }) => size > SMALL)) {
    throw new Error('backup pack does not hold the files it lists')
  }
  for (let version of versions) {
    let body = new Blob([
      new Uint8Array(bytes.subarray(start, start += version.size)),
    ]).stream()
    yield { bucket, version, body }
  }
}
