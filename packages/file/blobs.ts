// Directory-backed blobs live at the filesystem boundary. Workers and
// browsers can use @yaks/blob without importing any filesystem APIs.
import type { FileNames } from '@yaks/blob/backend'
import { type Blobs, memoryBlobs } from '@yaks/blob/store'
import { fromChunks, hashing, type Streamed, streamOf } from '@yaks/blob/stream'
import { Refused } from '@yaks/graph/errors'
import {
  isAlreadyExists,
  isNotFound,
  join,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readFileSync,
  remove,
  rename,
  SeekMode,
} from './io.ts'
import { type LocalFile, source } from './source.ts'

export { type FileVersion, type LocalFile, source } from './source.ts'

export type FileBlobs =
  & Blobs
  & Required<Pick<Blobs, 'stage' | 'publish' | 'open'>>
  & {
    /** The local version a service that needs a filename can use. */
    file: (sha: string) => Promise<LocalFile>
  }

let chunks = async function* (path: string, from: number, to: number) {
  using file = await open(path)
  if (from) await file.seek(from, SeekMode.Start)
  while (from <= to) {
    let bytes = new Uint8Array(Math.min(64 * 1024, to - from + 1))
    let n = await file.read(bytes)
    if (!n) throw new Error('blob ended before the requested range')
    yield bytes.subarray(0, n)
    from += n
  }
}

let reading =
  (path: string, size: number) => ({ from, to } = { from: 0, to: size - 1 }) =>
    Promise.resolve(fromChunks(chunks(path, from, to)))

let found = async (path: string) => {
  try {
    let info = await lstat(path)
    if (!info.isFile) throw new Refused('blob must be a regular file')
    return info
  } catch (e) {
    if (!isNotFound(e)) throw e
  }
}

// A hard link publishes the completed file atomically. The winner retains
// its mtime. A damaged copy left by an earlier writer can still be repaired.
let publish = async (temp: string, path: string, sha: string) => {
  try {
    await link(temp, path)
  } catch (e) {
    if (!isAlreadyExists(e)) throw e
    let prior = await found(path)
    if (!prior) throw e
    let { through, seen } = hashing(prior.size)
    await (await reading(path, prior.size)()).pipeThrough(through).pipeTo(
      new WritableStream(),
    )
    if ((await seen).sha != sha) await rename(temp, path)
  }
}

let waiting = async (dir: string, stream: ReadableStream<Uint8Array>) => {
  await mkdir(dir, { recursive: true })
  let temp = join(dir, crypto.randomUUID())
  using file = await open(temp, { createNew: true, write: true, mode: 0o600 })
  let drop = () => remove(temp, { force: true })
  try {
    await stream.pipeTo(
      new WritableStream({
        async write(chunk) {
          let at = 0
          while (at < chunk.length) at += await file.write(chunk.subarray(at))
        },
      }),
    )
    return { temp, drop }
  } catch (error) {
    await drop()
    throw error
  }
}

/**
 * A {@link Blobs} over a directory created on the first write. Names are
 * `<prefix><sha><suffix>`, with both fixed parts empty by default.
 *
 * ```ts
 * import { fileBlobs } from '@yaks/file/blobs'
 * import { env } from '@yaks/process/env'
 *
 * let store = fileBlobs(`${env.get('HOME')}/.blobs`)
 * ```
 */
export let fileBlobs = (
  dir: string,
  { prefix = '', suffix = '' }: FileNames = {},
): FileBlobs => {
  let name = (sha: string) => {
    if (!/^[0-9a-f]{64}$/.test(sha) || /[/\\\0:]/.test(prefix + suffix)) {
      throw new Refused('invalid blob filename')
    }
    return prefix + sha + suffix
  }
  let at = (sha: string) => join(dir, name(sha))
  let save: FileBlobs['publish'] = async (sha, sent, check) => {
    let { temp, drop } = await waiting(dir, sent.stream)
    try {
      let result = await check()
      await publish(temp, at(sha), sha)
      return result
    } finally {
      await drop()
    }
  }
  return {
    exact: true,
    has: async (sha) => !!await found(at(sha)),
    get: async (sha) => await found(at(sha)) ? readFile(at(sha)) : undefined,
    now: (sha) => {
      try {
        return readFileSync(at(sha))
      } catch (e) {
        if (!isNotFound(e)) throw e
      }
    },
    file: (sha) => source(dir, name(sha)),
    open: async (sha) => {
      let path = at(sha), info = await found(path)
      if (!info) return null
      return { size: info.size, version: sha, read: reading(path, info.size) }
    },
    remove: (sha) => remove(at(sha), { force: true }),
    publish: save,
    put: (sha, bytes) => save(sha, streamOf(bytes), () => Promise.resolve()),
    stage: async (sent: Streamed, most) => {
      let { through, seen } = hashing(sent.size, most)
      let { temp, drop } = await waiting(dir, sent.stream.pipeThrough(through))
      let got = await seen
      return {
        ...got,
        read: reading(temp, got.size),
        keep: () => publish(temp, at(got.sha), got.sha),
        drop,
      }
    },
  }
}

/** The default binary store: beside a file-backed graph, or in memory. */
export let artifactsAt = (path: string): Blobs =>
  path == ':memory:'
    ? memoryBlobs()
    : fileBlobs(path.slice(0, path.lastIndexOf('/') + 1) + 'images')
