// The files a letter carries. Each is a @yaks/blob `attachment` naming the
// letter as its `message` and the kept bytes as its `artifact`, so a letter's
// files are found, drawn and downloaded as any message's are. The tools write
// those rows with the letter (./tools.ts) and the sending effect reads the
// bytes back as the letter leaves (./effects.ts).
//
// A provider takes a letter whole, its files as base64 in one JSON body, so
// this is a place bytes are held whole, to the bound below.

import type { Bundle, Comp, Eid, Graph, ReadTx } from '@yaks/graph'
import { artifactBytes, type Blobs, extensionOf, useOf } from '@yaks/blob'
import {
  type Attached,
  attachedTo,
  attachmentRows,
} from '@yaks/blob/attachment'
import { type MailSource, Undeliverable } from '@yaks/host/senders'
import { CallError } from '@yaks/tools/errors'
import type { Vocab } from '@yaks/vocab'

/** The most bytes one letter's files may be together: what fits, as base64
 * beside the words, in the 25 MiB Cloudflare takes as one message. Resend
 * takes more. */
export let MOST = 18 * 1024 * 1024

/** Whether a graph's words can say which letter a file came with. */
export let carries = (vocab?: Vocab): boolean =>
  !!vocab?.prop('attachment', 'message')

/// addressIn('/blob/' + 'a'.repeat(64) + '/' + 'b'.repeat(64)) -> 'a'.repeat(64)
/// addressIn('a'.repeat(64)) -> 'a'.repeat(64)
/// addressIn('form.pdf') -> ''
/** The address of the bytes a blob link, or an address alone, names. */
export let addressIn = (said: string): string =>
  /(?:^|\/)([0-9a-f]{64})(?:\/[0-9a-f]{64})?$/.exec(said)?.[1] ?? ''

/// sized(812) -> '812 B'
/// sized(340 * 1024) -> '340 KB'
/// sized(1.5 * 1024 ** 2) -> '1.5 MB'
/** A file's size as a person reads it. */
export let sized = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
    ? `${Math.round(n / 1024)} KB`
    : `${(n / 1024 ** 2).toFixed(1)} MB`

let total = (files: { size?: number }[]) =>
  files.reduce((n, f) => n + (f.size ?? 0), 0)

let tooMany = `a letter carries at most ${sized(MOST)} of files`

/** The files an `attachments` argument names, each as it was uploaded: its
 * name, media type and size. */
export let filesIn = async (
  graph: Pick<Graph, 'get' | 'vocab'>,
  said: unknown,
): Promise<Attached[]> => {
  let given = (Array.isArray(said) ? said : said ? [said] : []).map(String)
  if (!given.length) return []
  let no = (why: string) => new CallError('attachments', why)
  if (!carries(graph.vocab)) throw no('letters here cannot carry files')
  let files = await Promise.all(given.map(async (link) => {
    let address = addressIn(link)
    let rows = address ? await graph.get([address, await useOf(address)]) : []
    let kept = rows.find((b) => b?.artifact)?.artifact as Comp | undefined
    if (!kept) {
      throw no(`no file is kept at ${link}: give @path, or its blob link`)
    }
    let use = rows.find((b) => b?.attachment)?.attachment as Comp | undefined
    let media_type = String(use?.media_type ?? kept.media_type)
    let ext = extensionOf(media_type)
    return {
      name: String(use?.name ?? `file-${address.slice(0, 8)}`) +
        (use?.name || !ext ? '' : `.${ext}`),
      media_type,
      address,
      ...kept.size == null ? {} : { size: Number(kept.size) },
    }
  }))
  if (total(files) > MOST) throw no(tooMany)
  return files
}

/** The rows by which `letter` carries `files`, whose bytes are kept already. */
export let carrying = (letter: Eid, files: Attached[]): Bundle[] =>
  attachmentRows(letter, files).filter((b) => b.attachment)

/** Read a letter's files whole, to go with it. A file that is gone, or more
 * than one letter carries, is {@link Undeliverable}: no later try cures it. */
export type Files = (
  tx: Pick<ReadTx, 'read' | 'get'>,
  letter: Eid,
) => Promise<MailSource[]>

/** {@link Files} out of the store a host keeps its files in. */
export let filesFrom = (blobs: Blobs): Files => async (tx, letter) => {
  let files = (await attachedTo(tx as Pick<Graph, 'read' | 'get'>, [letter]))
    .get(letter) ?? []
  if (total(files) > MOST) throw new Undeliverable(tooMany)
  return await Promise.all(files.map(async (file) => {
    let bytes = await artifactBytes(blobs, file)
    if (!bytes) {
      throw new Undeliverable(`the attached file ${file.name} is gone`)
    }
    return {
      name: file.name,
      type: file.media_type,
      bytes: bytes as Uint8Array<ArrayBuffer>,
    }
  }))
}
