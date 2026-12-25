// The private release's path-to-byte index. Its key sits beside the release
// prefix, leaving every path inside that prefix available to the app. A file
// a first view reads may carry its `text` (release.ts `packed`), so a reader
// holding no index reads one object for it, not the index and then the bytes.

import type { Asset } from './fingerprint.ts'
import { inside, rootOf, type Serving, WORKER } from './file-rules.ts'
import { holding, type Objects } from '@yaks/blob'
import { fromBase64, lanes, toBase64 } from '@yaks/fp'
import { CallError } from '@yaks/tools'

export let META = '.json'
export type File = {
  key: string
  sha: string
  text?: string
  asset?: Asset & { path: string }
  conflictFree?: true
}
export type Index = Record<string, File>

export let encode = (index: Index): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(JSON.stringify(index))

export let decode = (bytes: Uint8Array): Index =>
  JSON.parse(new TextDecoder().decode(bytes))

// A Git conflict has an opening line, a divider, and a closing line, all
// with the same marker width. Keep only the line prefix even for a minified
// file or binary asset with no newline for megabytes.
let marker = /^(([<=>])\2{6,})(?:[ \t\r]|$)/
let PREFIX = 128

/** The opening line of an unresolved Git merge block, if the file has one. */
/// conflictLine(['first\r\n<<<', '<<<< Buttons\r\na\r\n||||||| Original\r\nb\r\n=======\r\nc\r\n>>>>>>> Current release']) ~> 2
/// conflictLine(['Title\n=======\nAn ordinary Markdown heading.\n']) ~> null
export let conflictLine = async (
  chunks: Iterable<string> | AsyncIterable<string>,
): Promise<number | null> => {
  let prefix = ''
  let line = 1
  let opening = 0
  let width = 0
  let divided = false
  let endLine = () => {
    let found = marker.exec(line == 1 ? prefix.replace(/^\uFEFF/, '') : prefix)
    if (found?.[2] == '<') {
      opening = line
      width = found[1].length
      divided = false
    } else if (opening && found?.[1].length == width) {
      if (found[2] == '=') divided = true
      if (found[2] == '>' && divided) return opening
    }
    prefix = ''
    line++
    return null
  }
  for await (let chunk of chunks) {
    for (let at = 0; at < chunk.length;) {
      let newline = chunk.indexOf('\n', at)
      let end = newline < 0 ? chunk.length : newline
      prefix += chunk.slice(at, Math.min(end, at + PREFIX - prefix.length))
      if (newline < 0) break
      let found = endLine()
      if (found) return found
      at = newline + 1
    }
  }
  return endLine()
}

let decoded = async function* (stream: ReadableStream<Uint8Array>) {
  let decoder = new TextDecoder()
  for await (let bytes of stream) yield decoder.decode(bytes, { stream: true })
  yield decoder.decode()
}

/** Check a candidate's bytes before its index is written or selected. A
 * content address already checked on the previous release needs no read. */
export let checkedIndex = async (
  raw: Objects,
  index: Index,
  previous: Index | null = null,
  scans: Map<string, Promise<number | null>> = new Map<
    string,
    Promise<number | null>
  >(),
): Promise<Index> => {
  let known = new Set(
    Object.values(previous ?? {}).filter((file) => file.conflictFree)
      .map((file) => file.key),
  )
  let checked: Index = { ...index }
  let scan = async (file: File) => {
    if (file.text != null) return await conflictLine([file.text])
    let object = await raw.open(file.key)
    if (!object) throw new Error(`Missing release bytes ${file.key}`)
    return await conflictLine(decoded(await object.read()))
  }
  await lanes(6)(Object.entries(index), async ([path, file]) => {
    if (file.conflictFree) return
    if (!known.has(file.key)) {
      let pending = scans.get(file.key) ?? scan(file)
      scans.set(file.key, pending)
      let line = await pending
      if (line != null) {
        throw new CallError(
          'conflict',
          `${path}:${line} has an unresolved Git merge. Resolve it and deploy again.`,
        )
      }
    }
    checked[path] = { ...file, conflictFree: true }
  })
  return checked
}

export type ReleaseView = { source: string; body: string }
export type ServingIndex = { config: Serving; index: Index }

// Two views can ride along with a route, for the app and the space's home.
// Bound the compressed payload so there is room for the rest of the route
// in the directory's serving copy. Large releases still have their R2 index.
let VIEW_BYTES = 16 * 1024
let INDEX_BYTES = 96 * 1024
export let releaseView = async (
  source: string,
  index: Index,
  { main, assets }: Serving,
): Promise<ReleaseView | null> => {
  let config = { main, assets }
  let root = rootOf('', config).slice(1)
  let prefix = root ? root + '/' : ''
  let files = Object.fromEntries(
    Object.entries(index).map(([name, { text, ...file }]) => [
      name,
      text != null && name.startsWith(prefix) && name != (main ?? WORKER) &&
        !inside('/' + name.slice(prefix.length))
        ? { ...file, text }
        : file,
    ]),
  )
  let body = new Blob([
    JSON.stringify({ config, index: files } satisfies ServingIndex),
  ])
  if (body.size > INDEX_BYTES) return null
  let stream = body.stream().pipeThrough(new CompressionStream('gzip'))
  let bytes = await holding({ stream }, VIEW_BYTES * 3 / 4)
  if (bytes instanceof Uint8Array) return { source, body: toBase64(bytes) }
  await bytes.stream.cancel()
  return null
}

export let readView = async ({ body }: ReleaseView): Promise<ServingIndex> => {
  let stream = new Blob([fromBase64(body)]).stream()
    .pipeThrough(new DecompressionStream('gzip'))
  let bytes = await holding({ stream }, INDEX_BYTES)
  if (bytes instanceof Uint8Array) {
    return JSON.parse(new TextDecoder().decode(bytes))
  }
  await bytes.stream.cancel()
  throw new Error('release view exceeds its uncompressed size limit')
}
