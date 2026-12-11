import { crc32 } from 'node:zlib'
import { unzipSync } from 'fflate'
import { equal, ok, test, throws } from '@yaks/testing'
import type { Opened } from './object.ts'
import { type Entry, KEEP, Unread, zip } from './zip.ts'

let made = (n: number, seed: number) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff)

// Files by name: their bytes and the entries naming them.
let files: Record<string, Uint8Array> = {
  'cake.jpg': made(3000, 1),
  'Ünïcödé 🎂.jpg': made(17, 2),
  'empty.txt': new Uint8Array(),
  'video.mp4': made(70_000, 3),
}
let shas = Object.keys(files)

// Stored bytes, read back a thousand at a time as a bucket's arrive.
let stored = (bytes: Uint8Array): Opened => ({
  size: bytes.length,
  version: '',
  read: ({ from, to } = { from: 0, to: bytes.length - 1 }) => {
    let at = from
    return Promise.resolve(
      new ReadableStream({
        pull: (c) => {
          if (at > to) return c.close()
          c.enqueue(bytes.slice(at, Math.min(at += 1000, to + 1)))
        },
      }),
    )
  },
})
let bucket = (sha: string) => Promise.resolve(stored(files[sha]))
let all = (crcs = false): Entry[] =>
  shas.map((name) => ({
    sha: name,
    name,
    bytes: files[name].length,
    at: '2026-06-20T17:45:31Z',
    ...crcs ? { crc: crc32(files[name]) } : {},
  }))

// What a span of an archive reads, and which files it opened.
let read = async (
  entries: Entry[],
  range?: { from: number; to: number },
  open = bucket,
) => {
  let opened: string[] = [], kept: Entry[] = [], failed: unknown[] = []
  let archive = zip(entries, {
    open: (sha) => (opened.push(sha), open(sha)),
    keep: (found) => void kept.push(...found),
    fail: (e) => void failed.push(e),
  })
  let bytes = new Uint8Array(
    await new Response(await archive.read(range)).arrayBuffer(),
  )
  return { archive, bytes, opened, kept, failed }
}

// The central directory's CRC-32s, read off the archive by hand.
let crcs = (zipped: Uint8Array) => {
  let view = new DataView(zipped.buffer), out: number[] = []
  for (let i = 0; i + 4 <= zipped.length; i++) {
    if (view.getUint32(i, true) == 0x02014b50) {
      out.push(view.getUint32(i + 16, true))
    }
  }
  return out
}

let whole = (await read(all())).bytes

test('a zip unpacks to its files, under their names, with their CRC-32s', () => {
  let out = unzipSync(whole)
  equal(Object.keys(out), shas)
  for (let name of shas) equal(out[name], files[name])
  equal(crcs(whole), shas.map((name) => crc32(files[name])))
})

test('a zip is as long as it says', async () => {
  let { archive } = await read(all())
  equal(archive.size, whole.length)
})

test('every span of a zip is that span of the whole', async () => {
  let cuts = [0, 1, 40, 3070, 3100, 3125, whole.length - 300, whole.length - 1]
  for (let from of cuts) {
    for (let given of [false, true]) {
      let { bytes } = await read(all(given), { from, to: whole.length - 1 })
      equal(bytes, whole.slice(from), `from ${from}, crcs ${given}`)
    }
    let to = Math.min(from + 50, whole.length - 1)
    equal((await read(all(), { from, to })).bytes, whole.slice(from, to + 1))
  }
})

test('a zip hands on the CRC-32s it works out, and reads none it is given', async () => {
  let { kept } = await read(all())
  equal(kept.map((e) => [e.sha, e.crc]), shas.map((s) => [s, crc32(files[s])]))
  let given = await read(all(true), {
    from: whole.length - 100,
    to: whole.length - 1,
  })
  equal([given.opened, given.kept], [[], []])
})

test('a zip hands on its CRC-32s a few at a time', async () => {
  let many = Array.from({ length: KEEP + 3 }, (_, i) => ({
    sha: 'cake.jpg',
    name: `${i}.jpg`,
    bytes: files['cake.jpg'].length,
  }))
  let batches: number[] = []
  let archive = zip(many, {
    open: bucket,
    keep: (found) => void batches.push(found.length),
  })
  await new Response(await archive.read()).arrayBuffer()
  equal(batches, [KEEP, 3])
})

test('a read that breaks off part way is sent again from where it stopped', async () => {
  let broke = 0
  let flaky = (sha: string): Promise<Opened> => {
    let object = stored(files[sha])
    return Promise.resolve({
      ...object,
      read: async (range) => {
        let stream = await object.read(range)
        if (sha != 'video.mp4' || broke++) return stream
        let reader = stream.getReader()
        return new ReadableStream({
          pull: async (c) => {
            let { value } = await reader.read()
            c.enqueue(value!.subarray(0, 1000))
            c.error(new Error('connection lost'))
          },
        })
      },
    })
  }
  equal((await read(all(), undefined, flaky)).bytes, whole)
  equal(broke, 2)
})

test('a file whose bytes are not as its rows say fails the zip', async () => {
  let short = (sha: string) =>
    Promise.resolve(
      sha == 'video.mp4' ? stored(made(10, 3)) : stored(files[sha]),
    )
  let failed: unknown[] = []
  let archive = zip(all(), {
    open: short,
    fail: (e) => void failed.push(e),
  })
  await throws(
    async () => await new Response(await archive.read()).arrayBuffer(),
    'not as their rows say',
  )
  ok(failed[0] instanceof Unread)
})

test('a file past 4 GB is written in the zip64 form', async () => {
  let big = 5 * 2 ** 30
  let entries = [
    { sha: 'big', name: 'big.mov', bytes: big, crc: 7 },
    { sha: 'cake.jpg', name: 'cake.jpg', bytes: 3000, crc: 9 },
  ]
  // Only the big file's bytes are never read.
  let archive = zip(entries, {
    open: (sha) =>
      sha == 'big' ? Promise.reject(new Error('read')) : bucket(sha),
  })
  let tail = new Uint8Array(
    await new Response(
      await archive.read({ from: archive.size - 300, to: archive.size - 1 }),
    ).arrayBuffer(),
  )
  let view = new DataView(tail.buffer)
  let at = (sig: number) =>
    tail.findIndex((_, i) =>
      i + 4 <= tail.length && view.getUint32(i, true) == sig
    )
  let record = at(0x02014b50), end64 = at(0x06064b50)
  // The big file's record: sizes in its zip64 field.
  equal(view.getUint32(record + 20, true), 0xffffffff)
  equal(Number(view.getBigUint64(record + 46 + 7 + 4, true)), big)
  // The small one after it: its header's offset in its zip64 field.
  let small = record + 46 + 7 + 20
  equal(view.getUint32(small + 42, true), 0xffffffff)
  let header = Number(view.getBigUint64(small + 46 + 8 + 4, true))
  equal(header, 30 + 7 + 20 + big + 24)
  // The zip64 end: where the directory starts.
  equal(
    Number(view.getBigUint64(end64 + 48, true)),
    header + 30 + 8 + 3000 + 16,
  )
  ok(at(0x07064b50) > end64 && at(0x06054b50) > end64)
})
