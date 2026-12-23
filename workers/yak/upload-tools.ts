import { bodyOf, type Put } from '@yaks/blob'
import { Untaken } from '@yaks/blob/upload'
import { system } from '@yaks/fp'
import {
  type BinaryFile,
  type ChatFile,
  downloadChatFile,
  openUpload,
  signUpload,
  UPLOAD_LIFETIME,
  UPLOAD_LIMIT,
  UPLOAD_PATH,
  uploadMime,
  uploadName,
} from '@yaks/platform/connector-upload'
import { url as hostUrl } from '@yaks/platform/host'
import { json } from '@yaks/platform/refused'
import { CallError } from '@yaks/tools/errors'
import { refusing } from '@yaks/workerd/defects'
import * as directory from './directory.ts'
import { copyOf } from '@yaks/platform/directory-copy'
import { bound, type Env } from './env.ts'
import { metaOf } from '@yaks/platform/meta'
import { APP, byCaller, type Ctx, inAppRows, SPACE } from './tool.ts'
import { integerIn, refuse, rejected, str, text } from '@yaks/tools/arguments'
import type { Row } from './tool-words.ts'
import { belowFloor, uploaded } from './uploads.ts'

type Target = Awaited<ReturnType<typeof inAppRows>>
let SIZE = { minimum: 0, maximum: UPLOAD_LIMIT }

let mayUpload = async (env: Env, { space, app, who }: Target) => {
  let denied = await belowFloor(env, space, app, who)
  if (denied) throw refuse('access', denied.message)
}

let save = async (
  ctx: Ctx,
  { space, app, who, store }: Target,
  body: Put,
  file: Pick<BinaryFile, 'name' | 'mime'>,
  expected?: BinaryFile,
) => {
  let graph = metaOf(store, await byCaller(ctx, who))
  let kept = await uploaded(ctx.env, space, app, graph, body, {
    ...file,
    limits: { limit: expected?.bytes ?? UPLOAD_LIMIT, expected },
  })
  return {
    blob: kept.sha,
    sha256: kept.sha,
    attachment: kept.use,
    name: kept.name,
    mime: kept.mime,
    bytes: kept.bytes,
    url: `${directory.url(space, app, ctx.env)}api/blob/${kept.path}`,
  }
}

let blobRefusal = (error: unknown) => {
  if (error instanceof Untaken) return refuse(error.code, error.message)
  let status = (error as { status?: number } | null)?.status
  return status && status < 500 && !(error instanceof CallError)
    ? rejected(status, (error as Error).message)
    : error
}

export let uploadTools: Row[] = [{
  name: 'app_upload',
  destructive: false,
  openWorld: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      file: {
        type: 'object',
        description: 'the original file attached in this ChatGPT conversation',
        properties: {
          download_url: str('the temporary URL supplied by ChatGPT'),
          file_id: str('the native file ID supplied by ChatGPT'),
          mime_type: str('the MIME type supplied by ChatGPT'),
          file_name: str('the original filename supplied by ChatGPT'),
        },
        required: ['download_url', 'file_id'],
        additionalProperties: false,
      },
      name: str('the original filename, if ChatGPT omitted it'),
    },
    required: ['app', 'file'],
  },
  meta: { 'openai/fileParams': ['file'] },
  run: async (ctx, args) => {
    let target = await inAppRows(ctx, args, true, false)
    await mayUpload(ctx.env, target)
    let file = args.file as ChatFile | undefined
    if (!file?.download_url || !file.file_id) {
      throw refuse('arguments', 'Select a native ChatGPT attachment for file.')
    }
    let got = await downloadChatFile(
      file,
      args.name == null ? undefined : uploadName(args.name),
      ctx.env.CHAT_FILE_FETCH,
    )
    try {
      return {
        space: target.space,
        text: '',
        value: await save(ctx, target, got.body, got),
      }
    } catch (error) {
      throw blobRefusal(error)
    } finally {
      if (!got.body.stream.locked) await got.body.stream.cancel()
    }
  },
}, {
  name: 'app_upload_link',
  destructive: false,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      name: str('the original filename'),
      mime: str('the MIME type, if known'),
      sha256: str('the SHA-256 of the original bytes, in hexadecimal'),
      bytes: {
        type: 'integer',
        ...SIZE,
        description: 'the size of the original, in bytes',
      },
    },
    required: ['app', 'name', 'sha256', 'bytes'],
  },
  run: async (ctx, args) => {
    let target = await inAppRows(ctx, args, true, false)
    await mayUpload(ctx.env, target)
    let secret = ctx.env.SESSION_SECRET
    if (!secret) throw refuse('unavailable', 'Upload links are unavailable.')
    let sha = text(args.sha256, 'sha256').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      throw refuse('arguments', 'sha256 must be a 64-digit hexadecimal digest.')
    }
    let { space, app, who } = target
    let name = uploadName(args.name)
    let mime = uploadMime(typeof args.mime == 'string' ? args.mime : null, name)
    let bytes = args.bytes
    if (!integerIn(bytes, SIZE)) {
      throw refuse(
        'arguments',
        'bytes must be a file size between 0 and 100 MiB.',
      )
    }
    let now = (ctx.env.CLOCK ?? system).now()
    let until = Math.min(
      now + UPLOAD_LIFETIME,
      (ctx.who?.until ?? Infinity) * 1000,
    )
    let ticket = await signUpload(secret, {
      space: space.eid,
      app: app.eid,
      person: ctx.person,
      actor: who.actor,
      instrument: who.via,
      until,
      file: { name, mime, bytes, sha },
    })
    return {
      space,
      text: '',
      value: {
        url: hostUrl(ctx.env, UPLOAD_PATH),
        method: 'PUT',
        headers: { authorization: `Bearer ${ticket}` },
        expires_at: new Date(until).toISOString(),
      },
    }
  },
}]

/** Redeem a grant only at this door, as a current writer of its original app. */
export let receiveUpload = async (request: Request, env: Env) => {
  if (request.method != 'PUT') {
    return new Response(null, { status: 405, headers: { allow: 'PUT' } })
  }
  let token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)
    ?.[1]
  let ticket = token && env.SESSION_SECRET && await openUpload(
    env.SESSION_SECRET,
    token,
    (env.CLOCK ?? system).now(),
  )
  if (!ticket) {
    return json(401, 'invalid_upload_link', 'Request a new upload link.')
  }
  let dir = directory.directory(bound(env.DIRECTORY, directory.fetch, env), {
    git: env,
    copy: copyOf(env),
    time: env.CLOCK,
  })
  let { person, actor, instrument, file } = ticket
  let ctx: Ctx = {
    env,
    dir,
    person,
    who: { person, actor, instrument, via: 'grant' },
  }
  try {
    let target = await inAppRows(
      ctx,
      { space: ticket.space, app: ticket.app },
      true,
      false,
    )
    await mayUpload(env, target)
    let value = await save(ctx, target, bodyOf(request), file, file)
    return Response.json(value, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof Untaken) {
      return json(error.status, error.code, error.message)
    }
    let status = refusing(error, { request: 'PUT /api/upload' })
    return json(
      status,
      error instanceof CallError ? error.code : 'refused',
      (error as Error).message,
    )
  }
}
