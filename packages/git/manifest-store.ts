import type { Objects } from '@yaks/blob'
import type { Files } from './tree.ts'

let encode = new TextEncoder()
let decode = new TextDecoder()
let OID = /^[0-9a-f]{40}$/
let SHA = /^[0-9a-f]{64}$/
let ROOM = 512 * 1024

/** An immutable path-to-blob index over Git commit manifests. The index is
 * derived from the commit's tree, so a missing entry can be rebuilt from Git.
 * No blob bodies are stored here. */
export let storedManifests = (
  objects: Pick<Objects, 'read' | 'put' | 'list'>,
  prefix: string,
) => ({
  /** Every commit whose manifest is kept, in one listing of the prefix. */
  kept: async (): Promise<Set<string>> =>
    new Set(
      (await objects.list(prefix)).map((key) => key.slice(prefix.length)),
    ),
  read: async (commit: string): Promise<Files | undefined> => {
    if (!OID.test(commit)) return
    let bytes = await objects.read(prefix + commit)
    if (!bytes) return
    let invalid = () => new Error('Invalid Git manifest for ' + commit)
    if (bytes.byteLength > ROOM) throw invalid()
    let entries: unknown = JSON.parse(decode.decode(bytes))
    if (
      !entries || typeof entries != 'object' ||
      Array.isArray(entries) ||
      Object.values(entries).some((sha) =>
        typeof sha != 'string' || !SHA.test(sha)
      )
    ) throw invalid()
    return entries as Files
  },
  put: async (commit: string, files: Files): Promise<void> => {
    if (!OID.test(commit)) return
    let bytes = encode.encode(JSON.stringify(files))
    if (bytes.byteLength <= ROOM) await objects.put(prefix + commit, bytes)
  },
})
