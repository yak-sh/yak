// A file on this machine, sent through an app's binary upload link.
import { openAsBlob } from 'node:fs'
import { hashing, mimeOf } from '@yaks/blob'
import { UPLOAD_LIMIT } from '@yaks/blob/connector-upload'
import { basename } from '@yaks/file/io'
import { CallError } from '@yaks/tools/errors'
import { valueIn } from '@yaks/tools/value'
import type { Bundle } from '@yaks/graph'
import { Usage } from './args.ts'
import type { Ctx } from './run.ts'
import { type Result, saidBy } from './roster.ts'

/** Ask for one upload link and stream the file to it. */
export let appUpload = async (
  args: Record<string, unknown>,
  c: Pick<Ctx, 'ask' | 'out' | 'json'>,
  open: (path: string) => Promise<Blob> = openAsBlob,
  send: typeof fetch = fetch,
): Promise<number> => {
  let { local, file, ...rest } = args
  if (file != null) {
    throw new Usage('Give either a local file or --file, not both.')
  }
  let path = String(local)
  let blob = await open(path).catch((error: Error) => {
    throw new Usage(`Cannot open ${path}: ${error.message}`)
  })
  if (blob.size > UPLOAD_LIMIT) throw new Usage('The upload limit is 100 MiB.')
  let { through, seen } = hashing(blob.size, UPLOAD_LIMIT)
  await blob.stream().pipeThrough(through).pipeTo(new WritableStream())
  let { sha, size } = await seen
  let name = String(rest.name ?? basename(path))
  let reply: Result = await c.ask('tools/call', {
    name: 'app_upload_link',
    arguments: { ...rest, name, mime: mimeOf(name), sha256: sha, bytes: size },
  })
  if (reply.isError) throw new CallError('upload', saidBy(reply).text)
  let link = valueIn(
    (reply.structuredContent as { result?: Bundle[] })?.result ?? [],
  )
  let auth = (link?.headers as Record<string, string> | undefined)
    ?.authorization
  if (
    typeof link?.url != 'string' || !link.url.startsWith('https://') || !auth
  ) {
    throw new CallError(
      'upload',
      'The server did not return a usable upload link.',
    )
  }
  let response = await send(link.url, {
    method: 'PUT',
    headers: { authorization: auth, 'content-length': String(size) },
    body: blob.stream(),
    redirect: 'error',
  })
  let value = await response.json().catch(() => null)
  if (!response.ok || typeof value?.url != 'string') {
    throw new CallError(
      'upload',
      value?.error?.message ?? `Upload returned HTTP ${response.status}.`,
    )
  }
  if (rest.path != null && value.path !== rest.path) {
    throw new CallError(
      'upload',
      'The server did not publish the file at the requested path.',
    )
  }
  c.out(c.json ? JSON.stringify(value, null, 2) : value.url)
  return 0
}
