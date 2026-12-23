// Erasing, the one removal an app's owners may not undo: the entities named
// are deleted if they still stand, every saved copy of them leaves the trash
// and their history, and an upload's bytes go with its content row, along
// with every attachment that named it. Deleting (files.md, Deleting an
// upload) keeps all of that recoverable; erasing is how an app keeps a
// promise that a photo is gone, as an expired album or a removal on request
// asks.
import { type Bundle, dead, type Graph } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import type { Objects } from '@yaks/blob'
import { line } from '@yaks/query'
import { posterKey } from './blob-posters.ts'
import { sizesPrefix } from './blob-images.ts'

/** What an erase answers the app: every entity it erased, which of them were
 * uploads, and the uploads' files and the bytes they freed in the space's
 * storage. */
export type Freed = {
  erased: string[]
  uploads: string[]
  files: number
  bytes: number
}

/** Writes the deletes as the caller, so the app's rules and the platform's
 * effects on a delete (`delete_upload`) run as for any delete. */
export type Write = (bundles: Bundle[]) => unknown

let PAGE = 100

// Every retained transaction that touched these entities.
let saved = async (graph: Graph, eids: string[]): Promise<Bundle[]> => {
  let out: Bundle[] = []
  if (!graph.storage.trash || !eids.length) return out
  for (let after: string | undefined;;) {
    let page = await graph.storage.trash(eids, { limit: PAGE, after })
    out.push(...page.flatMap((t) => t.bundles))
    if (page.length < PAGE) return out
    after = page.at(-1)!.id
  }
}

let blobOf = (b: Bundle) =>
  (b.attachment as { blob?: unknown } | undefined)?.blob

/** Erase `eids` for good, refusing nothing the caller may delete: the ones
 * still standing are deleted through `write`, then they and every attachment
 * naming an upload among them leave the trash and history
 * (@yaks/graph/trash `purgeEntities`). Unrelated rows deleted beside them stay
 * recoverable. The uploads' bytes are the host's to `drop` ({@link dropUploads}),
 * answering how many that freed. They go while the trash still names the
 * uploads, so an erase cut off there finds them again when it is retried. */
export let erase = async (
  graph: Graph,
  eids: string[],
  write: Write,
  drop: (shas: string[]) => number | Promise<number> = () => 0,
): Promise<Freed> => {
  let ids = [...new Set(eids)]
  if (!ids.length) return { erased: [], uploads: [], files: 0, bytes: 0 }
  let standing = (await graph.get(ids)).filter((b) => !dead(b))
  let naming = graph.vocab.comp('attachment')
    ? await graph.read(line`.attachment.blob=${ids}`)
    : []
  let doomed = [...standing, ...naming]
  if (doomed.length) {
    await write(
      [...new Set(doomed.map((b) => b.entity.eid))]
        .map((eid) => ({ entity: { eid }, $delete: true })),
    )
  }
  let copies = await saved(graph, [...ids, ...naming.map((b) => b.entity.eid)])
  let all = [...standing, ...copies]
  let uploads = ids.filter((eid) =>
    all.some((b) => b.entity.eid == eid && b.blob != null)
  )
  let erased = [
    ...new Set([
      ...ids,
      ...[...naming, ...copies]
        .filter((b) => uploads.includes(String(blobOf(b))))
        .map((b) => b.entity.eid),
    ]),
  ]
  let bytes = uploads.length ? await drop(uploads) : 0
  await purgeEntities(graph, erased)
  return { erased, uploads, files: uploads.length, bytes }
}

/** Remove each upload's bytes from `objects` under the app's `prefix`, and
 * the sizes and posters made of them, answering how many bytes that freed.
 * Bytes already gone free nothing, so dropping again is safe. */
export let dropUploads = async (
  objects: Objects,
  prefix: string,
  shas: string[],
): Promise<number> => {
  let bytes = 0
  for (let sha of shas) {
    let keys = [
      prefix + sha,
      ...await objects.list(sizesPrefix(prefix, sha)),
      // A poster, and the frame it was cut from beneath it.
      ...await objects.list(posterKey(prefix, sha)),
    ]
    for (let key of keys) bytes += (await objects.open(key))?.size ?? 0
    await objects.delete(keys)
  }
  return bytes
}
