// The tools that keep an original file among an app's uploads: `app_upload`
// takes one attached in ChatGPT, and `app_upload_link` answers a link the
// bytes are sent to, redeemed at ./upload-door.ts.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse, rejected, text } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import {
  type BinaryFile,
  type ChatFile,
  downloadChatFile,
  UPLOAD_LIMIT,
  uploadMime,
  uploadName,
} from './connector-upload.ts'
import type { Put } from './stream.ts'
import { type File, Untaken, type Upload, type UploadName } from './upload.ts'
import type { UploadTicket } from './connector-upload.ts'

/** Keep one file among an app's uploads, as the caller: the bytes, and the
 * rows naming them. `source` is the web address it came from, and `limits`
 * the size it may have and the file it must be. */
export type Keep = (
  bytes: Put,
  o: {
    mime: string
    name: UploadName
    source?: string
    limits?: Pick<Upload, 'limit' | 'expected'>
  },
) => Promise<File & { url: string }>

type Named = { eid: string }

/** An app a call named, as far as keeping a file in it goes. */
export type At = {
  space: Named
  app: Named
  who: { actor?: string; via?: string }
  /** the app's uploads, refused where the caller is below its floor */
  uploads: () => Promise<Keep>
  publishing?: (
    path: string,
  ) => Promise<(request: Request, file: BinaryFile) => Promise<Response>>
}

/** What these take of the reach a host lends the tools that work across a
 * person's spaces: the app a call names, admitted as the caller, and where
 * people open it. */
export type Reach = {
  rows(args: Comp, write?: boolean): Promise<At>
  address(space: Named, app: Named): string
  /** how a file attached in ChatGPT is fetched, the global fetch by default */
  chatFiles?: typeof fetch
  /** sign a link this caller may send one file to, where the host can */
  uploadLink?: (
    ticket: Omit<UploadTicket, 'person' | 'until'>,
  ) => Promise<{ url: string; token: string; until: number }>
}

/** Admit a caller to publish at a path, both when signing and when redeeming. */
export let publishing = (
  at: At,
  path: string,
): Promise<(request: Request, file: BinaryFile) => Promise<Response>> => {
  if (!at.publishing) {
    throw refuse('unavailable', 'Public upload links are unavailable.')
  }
  return at.publishing(path)
}

/** Keep one file's bytes in an app the caller was admitted to, and say where
 * they are. `expected` holds them to the file a link was signed for. */
export let save = async (
  reach: Pick<Reach, 'address'>,
  { space, app }: Pick<At, 'space' | 'app'>,
  keep: Keep,
  body: Put,
  file: Pick<BinaryFile, 'name' | 'mime'>,
  expected?: BinaryFile,
): Promise<Record<string, unknown>> => {
  let kept = await keep(body, {
    name: file.name,
    mime: file.mime,
    limits: { limit: expected?.bytes ?? UPLOAD_LIMIT, expected },
  })
  return {
    blob: kept.sha,
    sha256: kept.sha,
    attachment: kept.use,
    name: kept.name,
    mime: kept.mime,
    bytes: kept.bytes,
    url: `${reach.address(space, app)}api/blob/${kept.path}`,
  }
}

/** A store's no as the call's refusal, naming the file at `path` where a call
 * sends several; anything else is ours, thrown on. */
export let refusal = (error: unknown, path?: string): unknown => {
  if (error instanceof Untaken) {
    return refuse(
      error.code,
      path ? `${path}: ${error.message}` : error.message,
    )
  }
  let status = (error as { status?: number } | null)?.status
  return status && status < 500 && !(error instanceof CallError)
    ? rejected(status, (error as Error).message)
    : error
}

/** The implementations of the tools ./vocab/upload-tools.vocab.json
 * declares. */
export let runs = (
  _host: unknown,
  { reach }: { reach: Reach },
): Runs => ({
  app_upload: async (call) => {
    let args = argsOf(call)
    let at = await reach.rows(args, true)
    let keep = await at.uploads()
    let file = args.file as ChatFile | undefined
    if (!file?.download_url || !file.file_id) {
      throw refuse('arguments', 'Select a native ChatGPT attachment for file.')
    }
    let got = await downloadChatFile(
      file,
      args.name == null ? undefined : uploadName(args.name),
      reach.chatFiles,
    )
    try {
      return saying('', await save(reach, at, keep, got.body, got))
    } catch (error) {
      throw refusal(error)
    } finally {
      if (!got.body.stream.locked) await got.body.stream.cancel()
    }
  },

  app_upload_link: async (call) => {
    let args = argsOf(call)
    let at = await reach.rows(args, true)
    let { space, app, who } = at
    let path = args.path === undefined ? undefined : text(args.path, 'path')
    if (path === undefined) await at.uploads()
    else await publishing(at, path)
    if (!reach.uploadLink) {
      throw refuse('unavailable', 'Upload links are unavailable.')
    }
    let sha = text(args.sha256, 'sha256').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      throw refuse('arguments', 'sha256 must be a 64-digit hexadecimal digest.')
    }
    let name = uploadName(args.name)
    let mime = uploadMime(typeof args.mime == 'string' ? args.mime : null, name)
    let { url, token, until } = await reach.uploadLink({
      space: space.eid,
      app: app.eid,
      actor: who.actor,
      instrument: who.via,
      file: { name, mime, bytes: Number(args.bytes), sha },
      ...(path === undefined ? {} : { path }),
    })
    return saying('', {
      url,
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      expires_at: new Date(until).toISOString(),
    })
  },
})
