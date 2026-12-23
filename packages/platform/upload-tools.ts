// The tools that keep an original file among an app's uploads: `app_upload`
// takes one attached in ChatGPT, and `app_upload_link` answers a link the
// bytes are sent to, redeemed at ./upload-door.ts.
import type { Put } from '@yaks/blob'
import { Untaken } from '@yaks/blob/upload'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse, rejected, text } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import {
  type BinaryFile,
  type ChatFile,
  downloadChatFile,
  UPLOAD_LIMIT,
  uploadMime,
  uploadName,
} from './connector-upload.ts'
import {
  type AppAt,
  type Keep,
  type Reach,
  type Reaching,
  saying,
} from './tool-reach.ts'

/** Keep one file's bytes in an app the caller was admitted to, and say where
 * they are. `expected` holds them to the file a link was signed for. */
export let save = async (
  reach: Pick<Reach, 'address'>,
  { space, app }: Pick<AppAt, 'space' | 'app'>,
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
export let runs = (_host: unknown, { reach }: Reaching): Runs => ({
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
    let { space, app, who, uploads } = await reach.rows(args, true)
    await uploads()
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
    })
    return saying('', {
      url,
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      expires_at: new Date(until).toISOString(),
    })
  },
})
