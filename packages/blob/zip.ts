// Many stored files as one zip, streamed: each file's bytes as they are kept,
// stored without compression (a JPEG or a video is already as small as it
// gets), in the zip64 form past 4 GB. The whole length and every file's
// place in it follow from the files' names and sizes alone, so any span of
// the archive is answered on its own: a download cut off part way asks for
// the rest (`Range`) and gets the bytes the whole would have had there.
//
// A file's CRC-32 is the one thing that can't be known before its bytes
// pass, so a file's header leaves it out and a data descriptor after its
// bytes carries it (general purpose bit 3), and the central directory at the
// end repeats it. That keeps every file's place the same whether its CRC-32
// is known yet or not. A span reaching either reads the file's bytes for it,
// unless the file came with one (`crc`); `keep` hears each one worked out,
// so the next span can be given it.
//
// The archive is an `Opened`, the shape a stored object has, so it is served
// as one is (./serve.ts `servedOpen`): ranges, `If-Range`, a HEAD that reads
// nothing.

import { crc32 } from 'node:zlib'
import { sha256 } from '@yaks/graph/sha256'
import type { Opened } from './object.ts'
import { fromChunks } from './stream.ts'

/** A file in the archive: its bytes' address, its path there, how many bytes
 * it is, its CRC-32 where that is known, and when it was made. */
export type Entry = {
  sha: string
  name: string
  bytes: number
  crc?: number
  at?: string
}

/** The archive, served as a stored object is, and its strong validator,
 * which names every file's address, path, size and time. */
export type Zip = Opened & { etag: string }

/** Where the archive's files' bytes are read. */
export type Open = (sha: string) => Promise<Opened | null>

/** What a zip is read with: where its files are, what hears the CRC-32s it
 * works out, a few at a time, and what hears a read that failed part way. */
export type Reads<E extends Entry = Entry> = {
  open: Open
  keep?: (found: E[]) => void | Promise<void>
  fail?: (error: unknown) => void
}

/** How many CRC-32s worked out are handed to `keep` at once. */
export let KEEP = 32

/** How many times a file's read is sent again from where it broke off. */
export let RETRIES = 3

/** A file whose bytes are not where its rows say, or not as many. */
export class Unread extends Error {
  constructor(public sha: string) {
    super(`the bytes at ${sha} are not as their rows say`)
    this.name = 'Unread'
  }
}

let MAX16 = 0xffff
let MAX32 = 0xffffffff
// Bit 3: sizes and CRC-32 follow the bytes. Bit 11: the path is UTF-8.
let FLAGS = 0x0808
let utf8 = new TextEncoder()

type Field = [2 | 4 | 8, number] | Uint8Array

// Little-endian fields, one after another.
let pack = (...fields: Field[]): Uint8Array => {
  let size = fields.reduce(
    (n, f) => n + (Array.isArray(f) ? f[0] : f.length),
    0,
  )
  let out = new Uint8Array(size), view = new DataView(out.buffer), at = 0
  for (let f of fields) {
    if (!Array.isArray(f)) out.set(f, at)
    else if (f[0] == 2) view.setUint16(at, f[1], true)
    else if (f[0] == 4) view.setUint32(at, f[1], true)
    else view.setBigUint64(at, BigInt(f[1]), true)
    at += Array.isArray(f) ? f[0] : f.length
  }
  return out
}

/// dos('2026-06-20T17:45:31Z') -> [36271, 23764]
/// dos(undefined) -> [0, 33]
/// dos('1970-01-01T00:00:00Z') -> [0, 33]
/** A moment as MS-DOS keeps it, time then date, read in UTC: two seconds
 * apart, 1980 to 2107. Anything else is the first day of 1980. */
export let dos = (at?: string): [number, number] => {
  let d = new Date(at ?? NaN), year = d.getUTCFullYear()
  if (!(year >= 1980 && year <= 2107)) return [0, 33]
  return [
    (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) |
    (d.getUTCSeconds() >> 1),
    ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  ]
}

// A file's place: its header, bytes and descriptor, end to end.
type Placed = Entry & {
  path: Uint8Array
  big: boolean
  head: number
  data: number
  tail: number
  end: number
}

let place = (entries: Entry[]) => {
  let at = 0
  let placed = entries.map((e): Placed => {
    let path = utf8.encode(e.name), big = e.bytes >= MAX32
    let head = at, data = head + 30 + path.length + (big ? 20 : 0)
    let tail = data + e.bytes, end = tail + (big ? 24 : 16)
    at = end
    return { ...e, path, big, head, data, tail, end }
  })
  return { placed, directory: at }
}

let header = (p: Placed) => {
  let [time, date] = dos(p.at)
  let size = p.big ? MAX32 : 0
  return pack(
    [4, 0x04034b50],
    [2, p.big ? 45 : 20],
    [2, FLAGS],
    [2, 0],
    [2, time],
    [2, date],
    [4, 0],
    [4, size],
    [4, size],
    [2, p.path.length],
    [2, p.big ? 20 : 0],
    p.path,
    ...p.big ? [[2, 1], [2, 16], [8, 0], [8, 0]] as Field[] : [],
  )
}

let descriptor = (p: Placed, crc: number) =>
  pack(
    [4, 0x08074b50],
    [4, crc],
    ...p.big
      ? [[8, p.bytes], [8, p.bytes]] as Field[]
      : [[4, p.bytes], [4, p.bytes]] as Field[],
  )

// What a file's record holds in the zip64 extra field: its sizes past 4 GB,
// its header's offset past 4 GB.
let wideOf = (p: Placed): Field[] => [
  ...p.big ? [[8, p.bytes], [8, p.bytes]] as Field[] : [],
  ...p.head >= MAX32 ? [[8, p.head]] as Field[] : [],
]

let record = (p: Placed, crc: number) => {
  let [time, date] = dos(p.at)
  let far = p.head >= MAX32
  let wide = wideOf(p)
  let size = p.big ? MAX32 : p.bytes
  return pack(
    [4, 0x02014b50],
    [2, 45],
    [2, wide.length ? 45 : 20],
    [2, FLAGS],
    [2, 0],
    [2, time],
    [2, date],
    [4, crc],
    [4, size],
    [4, size],
    [2, p.path.length],
    [2, wide.length ? 4 + 8 * wide.length : 0],
    [2, 0],
    [2, 0],
    [2, 0],
    [4, 0],
    [4, far ? MAX32 : p.head],
    p.path,
    ...wide.length ? [[2, 1], [2, 8 * wide.length], ...wide] as Field[] : [],
  )
}

// The end of the central directory, in the zip64 form when a count, size or
// offset there doesn't fit the old one.
let ending = (count: number, size: number, start: number) => {
  let old = pack(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, Math.min(count, MAX16)],
    [2, Math.min(count, MAX16)],
    [4, Math.min(size, MAX32)],
    [4, Math.min(start, MAX32)],
    [2, 0],
  )
  if (count < MAX16 && size < MAX32 && start < MAX32) return old
  let at = start + size
  return pack(
    pack(
      [4, 0x06064b50],
      [8, 44],
      [2, 45],
      [2, 45],
      [4, 0],
      [4, 0],
      [8, count],
      [8, count],
      [8, size],
      [8, start],
    ),
    pack([4, 0x07064b50], [4, 0], [8, at], [4, 1]),
    old,
  )
}

let recordSize = (p: Placed) => {
  let wide = wideOf(p).length
  return 46 + p.path.length + (wide && 4 + 8 * wide)
}

/** The files as one zip, each named by its `name` as it stands (./names.ts
 * makes them safe and unique), read as asked. */
export let zip = <E extends Entry>(entries: E[], reads: Reads<E>): Zip => {
  let { placed, directory } = place(entries)
  let listed = placed.reduce((n, p) => n + recordSize(p), 0)
  let count = placed.length
  let size = directory + listed + ending(count, listed, directory).length
  let etag = `"zip-${
    sha256(JSON.stringify(entries.map((e) => [e.sha, e.name, e.bytes, e.at])))
      .slice(0, 32)
  }"`
  let { open, keep = () => {}, fail = () => {} } = reads

  // Each file is opened once a span reaches it, and the next one beside it,
  // so a file's first bytes don't wait on its open.
  let opening = new Map<number, Promise<Opened | null>>()
  let opened = (i: number) => {
    let at = opening.get(i) ?? open(placed[i].sha)
    opening.delete(i)
    let next = placed[i + 1]
    if (next?.bytes && !opening.has(i + 1)) {
      let ahead = open(next.sha)
      ahead.catch(() => {})
      opening.set(i + 1, ahead)
    }
    return at
  }

  // Bytes `from` to `to` (exclusive) of file `i`, sent again from where a
  // read broke off.
  async function* bytes(i: number, from: number, to: number) {
    let p = placed[i], at = from, tries = 0
    while (at < to) {
      let object = await opened(i)
      if (!object || object.size != p.bytes) throw new Unread(p.sha)
      try {
        for await (let chunk of await object.read({ from: at, to: to - 1 })) {
          let piece = chunk.subarray(0, to - at)
          at += piece.length
          if (piece.length) yield piece
          if (at >= to) break
        }
        if (at < to) throw new Error(`the bytes at ${p.sha} ended at ${at}`)
      } catch (e) {
        if (++tries > RETRIES) throw e
      }
    }
  }

  let found: E[] = []
  let flush = async () => {
    if (found.length) await keep(found.splice(0))
  }
  let settle = async (i: number, crc: number) => {
    placed[i].crc = crc
    found.push({ ...entries[i], crc })
    if (found.length >= KEEP) await flush()
  }

  // File `i`'s bytes `a` to `b`. A span through its last byte works out its
  // CRC-32 where none came with it, reading from its first.
  async function* data(i: number, a: number, b: number) {
    let p = placed[i]
    if (p.crc != null || b < p.bytes) return yield* bytes(i, a, b)
    let crc = 0, at = 0
    for await (let chunk of bytes(i, 0, b)) {
      crc = crc32(chunk, crc)
      let piece = chunk.subarray(Math.max(0, a - at))
      at += chunk.length
      if (piece.length) yield piece
    }
    await settle(i, crc)
  }

  let crcOf = async (i: number) => {
    let p = placed[i]
    if (p.crc == null) { for await (let _ of data(i, p.bytes, p.bytes)); }
    return p.crc!
  }

  async function* span(from: number, to: number) {
    let next = to + 1
    let cut = (piece: Uint8Array, at: number) =>
      piece.subarray(Math.max(0, from - at), Math.max(0, next - at))
    for (let [i, p] of placed.entries()) {
      if (p.end <= from) continue
      if (p.head > to) return
      if (p.data > from) yield cut(header(p), p.head)
      if (p.tail > from && p.data <= to && p.bytes) {
        yield* data(
          i,
          Math.max(from, p.data) - p.data,
          Math.min(next, p.tail) - p.data,
        )
      }
      if (p.tail <= to) yield cut(descriptor(p, await crcOf(i)), p.tail)
    }
    if (next <= directory) return
    let records: Uint8Array[] = []
    for (let [i, p] of placed.entries()) {
      records.push(record(p, await crcOf(i)))
    }
    yield cut(pack(...records, ending(count, listed, directory)), directory)
  }

  async function* read(from: number, to: number) {
    try {
      for await (let piece of span(from, to)) if (piece.length) yield piece
    } catch (e) {
      fail(e)
      throw e
    } finally {
      await flush()
    }
  }

  return {
    size,
    version: etag,
    etag,
    read: ({ from, to } = { from: 0, to: size - 1 }) =>
      Promise.resolve(fromChunks(read(from, to))),
  }
}
