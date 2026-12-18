import type { Objects } from '@yaks/blob'
import type { CommitTree } from './refs.ts'
import type { Files } from './tree.ts'

let encode = new TextEncoder()
let decode = new TextDecoder()
let OID = /^[0-9a-f]{40}$/
let SHA = /^[0-9a-f]{64}$/
let ROOM = 512 * 1024
// Where a commit's root ids are kept: beside its manifest, under a name no
// manifest's key has.
let ROOT = '.root'

let oids = (v: unknown) =>
  !!v && typeof v == 'object' &&
  OID.test(String((v as { oid?: unknown }).oid)) &&
  SHA.test(String((v as { oid256?: unknown }).oid256))

/** An immutable path-to-blob index over Git commit manifests. The index is
 * derived from the commit's tree, so a missing entry can be rebuilt from Git.
 * No blob bodies are stored here. Beside a manifest it keeps the commit's
 * root: the commit's and its tree's ids in both formats, which a commit made
 * on it names its parent by (refs.ts `buildCommit`) without asking the
 * object graph. */
export let storedManifests = (
  objects: Pick<Objects, 'read' | 'put' | 'list'>,
  prefix: string,
) => ({
  /** Every commit whose manifest is kept, and every one whose root is, in
   * one listing of the prefix. */
  kept: async (): Promise<{ manifests: Set<string>; roots: Set<string> }> => {
    let names = (await objects.list(prefix)).map((key) =>
      key.slice(prefix.length)
    )
    return {
      manifests: new Set(names.filter((name) => OID.test(name))),
      roots: new Set(
        names.filter((name) => name.endsWith(ROOT))
          .map((name) => name.slice(0, -ROOT.length))
          .filter((name) => OID.test(name)),
      ),
    }
  },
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
  /** The commit's root as kept, none where it is not. */
  root: async (commit: string): Promise<CommitTree | undefined> => {
    if (!OID.test(commit)) return
    let bytes = await objects.read(prefix + commit + ROOT)
    if (!bytes) return
    let root: unknown = JSON.parse(decode.decode(bytes))
    let { commit: c, tree } = (root ?? {}) as Partial<CommitTree>
    if (!oids(c) || !oids(tree) || c!.oid != commit) {
      throw new Error('Invalid Git commit root for ' + commit)
    }
    return { commit: c!, tree: tree! }
  },
  putRoot: async (root: CommitTree): Promise<void> => {
    let commit = root.commit.oid
    if (!OID.test(commit)) return
    await objects.put(
      prefix + commit + ROOT,
      encode.encode(
        JSON.stringify({ commit: root.commit, tree: root.tree }),
      ),
    )
  },
})
