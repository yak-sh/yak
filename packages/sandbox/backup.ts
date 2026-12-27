// Every workbench's current files as backup entries, and back into an account
// whose objects have other ids. A container's archives sit under its Durable
// Object's id, which means nothing outside the account that made it. So an
// entry names whom the container is lent to, which finds the new id.
//
// The current archive is the one whose receipt landed last. A receipt is
// written once its archive is whole and before the object's head moves to it,
// so this wakes no object, and is never older than the head.
import { bucketObjects } from '@yaks/blob'
import type { Bucket } from '@yaks/blob/object'
import { type Version, type Versions, versions } from '@yaks/blob/version'
import { fileEntry } from '@yaks/backup/bucket'
import type { Json, RestoredEntry, SourceEntry } from '@yaks/backup'
import {
  type Box,
  everyLent,
  type Lending,
  named,
  type Sandboxes,
} from './cloudflare.ts'
import { type Head, workbenchPrefix } from './recovery.ts'

/** Whom a workbench is lent to, in which group, and its container's class. */
export type Owner = { within: string; to: string; coder: boolean }

/** The two classes of container a host binds. */
export type Classes = { WORKBENCH: Sandboxes; CODER?: Sandboxes }

let ROOT = workbenchPrefix('').slice(0, -1)
let classes = ({ WORKBENCH, CODER }: Classes) =>
  [[false, WORKBENCH], ...CODER ? [[true, CODER]] : []] as [
    boolean,
    Sandboxes,
  ][]

type Kept = { archives: Map<string, Version>; receipt?: Version }

let keptIn = async (bucket: Pick<Versions, 'list'>) => {
  let by = new Map<string, Kept>()
  for await (let version of versions(bucket, ROOT)) {
    let id = version.key.slice(ROOT.length).split('/')[0]
    let kept = by.get(id)
    if (!kept) by.set(id, kept = { archives: new Map() })
    if (!version.key.endsWith('.json')) kept.archives.set(version.key, version)
    else if (!kept.receipt || kept.receipt.uploaded < version.uploaded) {
      kept.receipt = version
    }
  }
  return by
}

/** Each lent workbench's current archive, then the ids holding archives that
 * no row says are lent to anyone, which no restore could place. */
export let workbenchEntries = async function* (
  bucket: Versions,
  lent: Pick<Lending, 'read'>,
  host: Classes,
): AsyncGenerator<SourceEntry> {
  let kept = await keptIn(bucket)
  // Read after the listing, so a workbench in it already has its row.
  for (let { within, to } of await everyLent(lent)) {
    if (!within) continue
    for (let [coder, sandboxes] of classes(host)) {
      let id = String(sandboxes.idFromName(named(within, to)))
      let { receipt, archives } = kept.get(id) ?? {}
      let archive = receipt &&
        archives?.get(receipt.key.replace(/\.json$/, '.tar.gz'))
      if (!archive) continue
      kept.delete(id)
      let entry = await fileEntry(
        { name: 'workbenches', bucket, lost: () => {} },
        archive,
      )
      let owner: Owner = { within, to, coder }
      yield {
        ...entry,
        name: `workbenches/${coder ? 'coder' : 'workbench'}/${within}/${to}`,
        metadata: {
          workbench: {
            ...owner,
            size: archive.size,
            at: archive.uploaded.toISOString(),
          },
        },
      }
    }
  }
  let unowned = [...kept.keys()]
  yield {
    name: 'workbenches/unowned',
    count: unowned.length,
    open: () => new Blob([JSON.stringify(unowned)]).stream(),
  }
}

/** Put a restored entry's archive where its owner's container finds it in this
 * account, and make it that container's current one. Answers whose it was, or
 * nothing: an entry that is no workbench is left unread, and one `omit` names
 * is read through and not kept. */
export let restoreWorkbench = async (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
  bucket: Bucket,
  host: Classes,
  omit: (owner: Owner) => boolean = () => false,
): Promise<Owner | undefined> => {
  let { workbench } = (entry.metadata ?? {}) as {
    workbench?: Owner & { size: number; at: string }
  }
  if (!workbench) return
  let { within, to, coder, size, at } = workbench
  if (omit({ within, to, coder })) {
    await entry.body.pipeTo(new WritableStream())
    return
  }
  let sandboxes = coder ? host.CODER : host.WORKBENCH
  if (!sandboxes) throw new Error('no containers of the class this one was')
  // Awaited: a namespace in another account answers over the wire.
  let id = await sandboxes.idFromName(named(within, to))
  let key = `${workbenchPrefix(String(id))}${crypto.randomUUID()}.tar.gz`
  let head: Head = { key, size, at }
  let objects = bucketObjects(bucket)
  await objects.put(key, { stream: entry.body, size })
  await objects.put(
    key.replace(/\.tar\.gz$/, '.json'),
    new TextEncoder().encode(JSON.stringify(head)),
  )
  await (sandboxes.get(id) as Box & { adopt(head: Head): Promise<void> })
    .adopt(head)
  return { within, to, coder }
}
