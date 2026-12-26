// The files of a chat, for any host whose page sends and shows them: a sent
// form read as it arrives, each file kept as its bytes stream past, and a kept
// file answered to the page that shows it.
import { fromChunks, holding, type Streamed } from '@yaks/blob'
import type { Attached } from '@yaks/blob/attachment'
import { type Part, parts } from '@yaks/blob/form'
import { capped } from '@yaks/blob/reader'
import { PICTURES, textual } from '@yaks/session/conversation-data'
import { refuse } from '@yaks/tools/arguments'
import { wordsPage } from '@yaks/ui/parts'
import { COUNT } from './chat-page.ts'
import { emptied } from './operator-box.ts'
import type { File as Kept } from './operator-files.ts'

/** The most bytes one field of the form holds. */
let FIELD = 1024 * 1024

/** The most bytes of words drawn in place as a page (`wordsPage`), which
 * reads them whole. */
let WORDS = 1024 * 1024

/** The form a chat's box sends: its fields, and its files as `keep` kept them.
 * A file's bytes stream from the request, so each is kept before the next part
 * is read. `takes` is asked of each part first, and answers whether it was
 * the host's own to read. */
export let formSent = async (
  req: Request,
  keep: (name: string, type: string, sent: Streamed) => Promise<Kept>,
  takes?: (part: Part) => Promise<boolean>,
): Promise<{ form: FormData; files: Kept[] }> => {
  let form = new FormData()
  let files: Kept[] = [], empty: string[] = []
  for await (let part of parts(req)) {
    if (await takes?.(part)) continue
    if (part.filename && files.length == COUNT) {
      throw refuse('arguments', `Send up to ${COUNT} files at a time.`)
    }
    if (part.name == 'file' && part.filename) {
      let sent = await holding({ stream: fromChunks(part.body) }, 0)
      if (sent instanceof Uint8Array) empty.push(part.filename)
      else {
        files.push(
          await keep(
            part.filename,
            part.type || 'application/octet-stream',
            sent,
          ),
        )
      }
    } else if (!part.filename) {
      let bytes = await capped(
        part.body,
        FIELD,
        () => refuse('arguments', 'The message is too long.'),
      )
      form.set(part.name, new TextDecoder().decode(bytes))
    }
  }
  // The page's box never holds an empty file; a form sent where no script
  // runs can, and one with nothing else to send is told which it was.
  if (
    empty.length && !files.length && !form.has('connect_domain') &&
    !String(form.get('say') ?? '').trim()
  ) {
    throw refuse(
      'arguments',
      `${emptied(empty)} Say what you want done or attach another document.`,
    )
  }
  return { form, files }
}

/** A kept file as the page shows it. A picture opens in place, as the
 * conversation draws it, and words as plain text; anything else is saved. None
 * is ever read as a page of the host's own. Words drawn in place (`shown`) come
 * as a page of their own in the colors of the conversation around them
 * (@yaks/ui `wordsPage`), read whole to be, so only up to `WORDS`; longer ones
 * stream as plain text. */
export let fileAnswer = async (
  file: Pick<Attached, 'name' | 'media_type'>,
  kept: { size: number; body: ReadableStream<Uint8Array> },
  shown: boolean,
): Promise<Response> => {
  let shows = PICTURES.includes(file.media_type)
  let reads = textual(file.media_type)
  let framing = reads && shown && kept.size <= WORDS
  return new Response(
    framing
      ? wordsPage(await new Response(kept.body as BodyInit).text())
      : kept.body as BodyInit,
    {
      headers: {
        'content-type': shows
          ? file.media_type
          : framing
          ? 'text/html; charset=utf-8'
          : reads
          ? 'text/plain; charset=utf-8'
          : 'application/octet-stream',
        'content-disposition': `${
          shows || reads ? 'inline' : 'attachment'
        }; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': framing
          ? "sandbox; default-src 'none'; style-src 'unsafe-inline'"
          : "sandbox; default-src 'none'",
        'cache-control': 'private, no-store',
      },
    },
  )
}
