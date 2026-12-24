import { type Opened, rangedOpen } from '@yaks/blob'
import { matches } from '@yaks/blob/serve'
import { type Clock } from '@yaks/fp'
import { type Shelving, type Stored, stored } from '@yaks/workerd/cache'
import { before, hedged } from '@yaks/workerd/fetch'
import type { Asset } from './fingerprint.ts'
import { immutable } from './answers.ts'

type Bytes = {
  whole: (sha: string) => Promise<
    {
      size: number
      body: ReadableStream<Uint8Array>
    } | null
  >
  open: (sha: string) => Promise<Opened | null>
}

type Shelf = Shelving & { cache?: Stored | (() => Promise<Stored>) }

// An R2 read can stop making progress without returning an error. A second
// read is safe for pinned bytes. Leave the request deadline for other work.
let GRACE = 500
let DEADLINE = 5_000
let read = (
  req: Request,
  sha: string,
  draw: (req: Request) => Promise<Response>,
  clock?: Clock,
) =>
  before(
    req,
    DEADLINE,
    new Error(`Released asset ${sha} did not open within ${DEADLINE} ms`),
    (request) => hedged({ fetch: draw }, request, GRACE, clock),
    clock,
  )

let absent = (sha: string) => new Error(`Missing released asset ${sha}`)

/** Serve an admitted asset. The private byte cache shares only immutable
 * content, while the caller supplies the release's type and access policy. */
export let assetBytes = async (
  req: Request,
  asset: Pick<Asset, 'sha' | 'type'>,
  control: string,
  bytes: Bytes,
  shelf: Shelf,
): Promise<Response> => {
  let sha = asset.sha
  let headers = {
    'content-type': asset.type,
    'cache-control': control,
    etag: `"${sha}"`,
  }
  if (matches(req.headers.get('if-none-match'), headers.etag)) {
    return new Response(null, { status: 304, headers })
  }
  if (req.method != 'GET' || req.headers.has('range')) {
    return read(req, sha, async (request) => {
      let opened = await bytes.open(sha)
      if (!opened) throw absent(sha)
      return rangedOpen(opened, request, headers)
    }, shelf.clock)
  }
  let key = new Request(`https://files.invalid/released/${sha}`, {
    cache: req.cache,
    signal: req.signal,
  })
  let draw = (request: Request) =>
    read(request, sha, async (request) => {
      let file = await bytes.whole(sha)
      if (!file) throw absent(sha)
      return rangedOpen(
        {
          size: file.size,
          version: sha,
          read: () => Promise.resolve(file.body),
        },
        request,
        immutable,
      )
    }, shelf.clock)
  let answer =
    await (shelf.cache ? stored(shelf.cache, key, draw, shelf) : draw(key))
  let out = new Headers(answer.headers)
  for (let [name, value] of Object.entries(headers)) out.set(name, value)
  out.delete('cf-cache-status')
  return new Response(answer.body, { status: answer.status, headers: out })
}
