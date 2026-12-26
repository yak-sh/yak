// Files an Operator keeps for its space, and the words read from them.
import type { OperatorStore } from './operator-store.ts'
import { attachedOf, type File } from './operator-files.ts'
import { SHOWN, shownCost } from '@yaks/session/shown'
import { isPdf, supported } from '@yaks/documents/documents'
import type { Told, ToolContext } from '@yaks/session'
import { attachmentRows } from '@yaks/blob/attachment'
import type { ChannelsHost } from './operator-channels-host.ts'
import type { Space } from '@yaks/platform/directory-types'
import { type Put, smallObject, stage } from '@yaks/blob'
import { attachments } from '@yaks/serving/space-attachments'
import { attachmentKey } from '@yaks/serving/space-file'
import { refuse } from '@yaks/tools/arguments'
import { sleep, toBase64 } from '@yaks/fp'
import { pageText } from '@yaks/documents/document-index'

type Store = OperatorStore

/** What a model is shown of a file as it is: the kinds it reads (@yaks/model
 * `Model.reads`), and whether it converts them again on every request
 * (`Model.converts`). */
export type Shown = { reads: Record<string, number>; converts?: boolean }

/** Whether the model is shown a file as it is, rather than the text drawn
 * from it: a kind it reads, at a size it takes and whose cost fits
 * {@link SHOWN}, and, for a model that converts what it is shown on every
 * request, not a document read here as its text ({@link readAsText}).
 *
 * ```ts
 * import { asIs } from './operator-kept.ts'
 * import { equal } from '@yaks/testing'
 * let reads = { 'image/png': 1e6, 'application/pdf': 1e6, 'text/csv': 1e6 }
 * let file = (name: string, mime: string) => ({ key: name, name, mime, size: 1000 })
 * let converts = { reads, converts: true }
 * equal(asIs(converts, file('page.png', 'image/png')), true)
 * equal(asIs(converts, file('minutes.pdf', 'application/pdf')), false)
 * equal(asIs(converts, file('roster.csv', 'text/csv')), false)
 * equal(asIs({ reads }, file('minutes.pdf', 'application/pdf')), true)
 * ```
 */
export let asIs = ({ reads, converts }: Shown, file: File): boolean =>
  !(converts && readAsText(file)) && file.size != null &&
  file.size <= (reads[file.mime] ?? -1) && shownCost(file.size) <= SHOWN

/** Whether a file's text is drawn here: a document (a PDF, a Word file, a
 * spreadsheet, a web page, plain text), not a picture. */
export let readAsText = (file: Pick<File, 'name' | 'mime'>): boolean =>
  !file.mime.startsWith('image/') &&
  (supported(file.name, file.mime) || file.mime.startsWith('text/'))

/** What a tool says of the files it made: its words, with each file's
 * attachment row beside the call that made it, which the conversation shows
 * under its step (operator-files.ts `filesOf`), so a person's reads of their
 * files list what the Operator made as they list what they sent. */
export let madeFiles = async (
  store: Pick<Store, 'g'>,
  ctx: Pick<ToolContext, 'call'> | undefined,
  text: string,
  files: File[],
): Promise<Told> => {
  if (!ctx) throw new Error('A tool that makes files is run beside its call')
  await store.g.apply(
    attachmentRows(ctx.call.entity.eid, files.map(attachedOf)),
    { trusted: true },
  )
  return text
}

// Reading into model context has its own budget. The attachment remains
// downloadable and can still be passed to tools that stream it.
let READ_BYTES = 16 * 1024 * 1024

let UNREAD_SIZE =
  'The original is kept. This file is too large to read into the conversation.'

export let keepFile = async (
  host: ChannelsHost,
  space: Space,
  name: string,
  mime: string,
  sent: Put,
): Promise<File> => {
  let staged = await stage(attachments(host.env.BLOBS, space), sent)
  try {
    let key = attachmentKey(space, staged.sha)
    let size = staged.size
    let full = await host.full(space, [{ key, bytes: size }])
    if (full) throw refuse('space_full', full)
    await staged.keep()
    return {
      name,
      mime: isPdf(name, mime) ? 'application/pdf' : mime,
      key,
      size,
    }
  } finally {
    await staged.drop()
  }
}

let UNREAD_PICTURE =
  'The original is kept, but this picture format cannot be read. Ask the sender for a PNG, JPEG, GIF or WebP.'

export let fileText = async (
  host: ChannelsHost,
  space: Space,
  file: File,
): Promise<string> => {
  if ((file.size ?? 0) > READ_BYTES) return UNREAD_SIZE
  let kept = await smallObject(
    host.env.BLOBS,
    file.key,
    READ_BYTES,
    (ms) => sleep(ms, undefined, host.env.CLOCK),
  )
  if (kept === undefined) return UNREAD_SIZE
  if (!kept) throw new Error('Operator attachment is missing: ' + file.name)
  let body = kept.buffer
  if (file.mime.startsWith('image/')) {
    // A picture is read by what its bytes are, not the type it was sent
    // with, and one the vision model can't take is converted first.
    let seen = await host.legible(kept)
    if (!seen) return UNREAD_PICTURE
    return host.extractor(space, seen.bytes.buffer, file.name, seen.mime)
      .ocr(toBase64(seen.bytes))
  }
  let source = host.extractor(space, body, file.name, file.mime)
  if (isPdf(file.name, file.mime)) {
    let { pages } = await source.pdf()
    let text = []
    for (let page = 1; page <= pages; page++) {
      text.push(
        `Page ${page}\n${await pageText(source, await source.pdf(page))}`,
      )
    }
    return text.join('\n\n')
  }
  if (supported(file.name, file.mime)) return source.markdown()
  if (file.mime.startsWith('text/')) return new TextDecoder().decode(body)
  return 'The original is kept, but this file format cannot be read. Ask the sender for a PDF, image, or text file.'
}
