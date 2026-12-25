// The cached half of serving an app's files and blobs: bytes out of the bucket.
// This part knows an app's eid, the prefix its bytes live under and their
// address, and no store: whether an upload may be served is
// ./upload-permission's.
//
// The access decision stays in front, on the uncached gateway, run on every
// single request. What is cached here is the same for everyone who is allowed
// to see it at all, so a private app's file is as cacheable as a public one:
// the cache holds the bytes, and the gateway holds the question of who may
// have them.
//
// Its requests use internal addresses from ./kept.ts. Both the gateway and the
// named Files entrypoint use the same local cache.
import { rangedOpen } from '@yaks/blob'
import { MODULES_AT, servedAppModule, servedModule } from '@yaks/esbuild/file'
import * as shared from '@yaks/esbuild/package-files'
import { drawn } from '@yaks/model/raster'
import { immutable } from '@yaks/platform/answers'
import {
  r2RawObjects,
  type ReleaseEnv,
  releaseIndex,
  servedObjects,
} from '@yaks/platform/bucket'
import { inside, rootOf } from '@yaks/platform/file-rules'
import { indexAt } from '@yaks/platform/release-objects'
import { releaseId } from '@yaks/platform/versions'
import { answered } from '@yaks/store/meta'
import { stored, through } from '@yaks/workerd/cache'
import {
  background,
  caught,
  failing,
  relayed,
  responding,
} from '@yaks/workerd/defects'
import type { Bound } from '@yaks/workerd/fetch'
import { elapsed, hop } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { servedAt } from './files.ts'
import { blobAt, keptAt, moduleAsked } from './kept.ts'
import { fileRequest, PREFIX, releaseFile } from './release-file.ts'
import { type Reads, releaseReads } from './release-reads.ts'

/** What reading an app's bytes takes of the host: the bucket, and the caches
 * and drawing Worker it has. */
export type FileEnv = ReleaseEnv & {
  FILES?: Bound
  PUBLIC_FILES?: Bound
  RASTER?: Bound
}

let reads: Reads = releaseReads(sharing)
export let configOf: Reads['configOf'] = reads.configOf
export let ofRelease: Reads['ofRelease'] = reads.ofRelease

/** Which served paths (decoded, below the app's address) a release holds a
 * file at, its index and config read once per isolate: what a worker's page
 * may name by the release's address (`released`). Compiled packages
 * are the release's too. Nothing, for a source with no index. */
export let holding = async (
  env: FileEnv,
  source: string,
): Promise<(path: string) => boolean> => {
  let view = env.RELEASE_VIEWS?.get(source)
  let [index, config] = await Promise.all([
    view?.index ??
      indexAt(r2RawObjects(env.BLOBS), `${source}/`, releaseIndex(env)),
    view?.config ?? configOf(servedObjects(env), source),
  ])
  let root = rootOf('', config).slice(1)
  let at = root ? `${root}/` : ''
  return (path) =>
    !!index && (path.startsWith('__packages/') || `${at}${path}` in index)
}

// Each read is counted as `files` and timed as `files_wait`. A cache hit
// never reaches the bucket.
let fileDoor = (env: FileEnv, draw: Bound['fetch']): Bound => ({
  fetch: (req) => {
    hop('files')
    return elapsed('files_wait', () => trip(env, req, draw))
  },
})

/** The files door: a read answered by the cache, or drawn once from the
 * bucket. */
export let door = (env: FileEnv): Bound =>
  fileDoor(env, (req) => fetch(req, env))

// Bound the lookup itself. If the cache is slow, draw once from the origin
// in this invocation. A second deadline on the whole answer used to abandon
// an R2 read already in flight and start it again (T-1112).
export let trip = async (
  env: FileEnv,
  req: Request,
  draw: Bound['fetch'],
): Promise<Response> => {
  let legacy = (req: Request) =>
    env.FILE_CACHE
      ? stored(env.FILE_CACHE, req, draw, {
        hold: background,
        failed: failing('Files cache'),
        clock: env.CLOCK,
      })
      : through(
        req.cache == 'no-store' ||
          env.RELEASE_VIEWS?.has(req.headers.get(PREFIX) ?? '')
          ? undefined
          : env.FILES,
        req,
        draw,
        { clock: env.CLOCK, failed: unanswered, patience: Infinity },
      )
  let source = req.headers.get(PREFIX) ?? ''
  if (
    env.PUBLIC_FILES && req.cache != 'no-store' && releaseId(source) &&
    !env.RELEASE_VIEWS?.has(source)
  ) {
    try {
      let answer = await through(env.PUBLIC_FILES, req, legacy, {
        clock: env.CLOCK,
        failed: unanswered,
      })
      return await relayed(answer)
    } catch (error) {
      if (req.signal.aborted) throw error
      caught(error, { request: 'public Files' })
    }
  }
  return relayed(await legacy(req))
}

// A files cache that answered for want of an answer from Files.
let unanswered = (cached: Response, req: Request) =>
  caught(new Error(`the files cache answered ${cached.status}`), {
    request: `${req.method} files`,
    cache_url: req.url,
    cache_status: cached.headers.get('cf-cache-status'),
    cache_error: cached.headers.get('cf-error-type'),
    cache_origin: cached.headers.get('cf-error-origin'),
    cache_ray: cached.headers.get('cf-ray'),
  })

// The local cache keys an app file by eid, path and release
// (@yaks/serving/kept `fileAt`). The gateway checks access before asking
// for the file, so public and private apps use the same cache.
//
// A seek or HEAD goes to the same file door without that cache; ordinary
// GETs fill and read the shared full-file cache.
export let fileBytes = (
  env: FileEnv,
  eid: string,
  prefix: string,
  path: string,
  source: string,
  range?: string | null,
  method: string = 'GET',
  asset: boolean = false,
): Promise<Response> => {
  let req = fileRequest(eid, prefix, path, source, { method, range, asset })
  return range || method == 'HEAD'
    ? fetch(req, env).then(relayed)
    : door(env).fetch(req)
}

/** Text at an exact path in the served files, or null when absent. */
export let fileText = async (
  env: FileEnv,
  eid: string,
  prefix: string,
  source: string,
  path: string,
): Promise<string | null> => {
  let got = await fileBytes(
    env,
    eid,
    prefix,
    `/${path}`,
    source,
    null,
    'GET',
    true,
  )
  if (!got.ok) {
    await got.body?.cancel()
    if (got.status == 404) return null
    throw new Error(`${path} answered ${got.status}`)
  }
  return await got.text()
}

// The addresses a browser opens for a release's files, pages first: a page
// at its clean address, the rest at their own encoded paths, never the app's
// inside, and WARMED of them at most.
///
/// warmed(['index.html', 'sub/index.html']) -> ['/', '/sub/']
/// warmed(['a b.css', 'index.html']) -> ['/', '/a%20b.css']
/// warmed(['worker.js', 'vocab.json', 'seed.json']) -> []
let WARMED = 64
export let warmed = (paths: string[]): string[] => {
  let page = (path: string) => /\.html$/i.test(path)
  let address = (path: string) =>
    new URL(path, 'https://files.invalid/').pathname
  return [
    ...paths.filter(page).map((p) => address(servedAt({}, p)!)),
    ...paths.filter((p) => !page(p)).map(address).filter((p) => !inside(p)),
  ].slice(0, WARMED)
}

// A release's first view comes moments after its deploy: the person opens
// what they changed. Every address of a new release misses the cache, and a
// miss goes the long way round (both tiers, this entrypoint, the bucket: most
// of a second, T-124006). So the deploy asks for the release's files once, as
// a view would, through the same door at the same addresses (`fileBytes`),
// and the view finds them cached. A few at a time, and only where the cache
// is (`FILES`): in-process there is nothing to fill.
//
// A warm is a guess at the next view, not a view: it asks the cache alone,
// never `door`. When the cache fails it (a 520, a throw, no answer within
// `wait`), the file is left for its view, which asks the same address
// through `door`, reads the bucket and reports a cache that still fails.
// Read through `door`, a warm reported a failure no person met and then read
// the bucket to fill nothing, and a cache that held an answer back held the
// store's alarm with it, for two minutes once (T-152883).
let AT_ONCE = 8
let WAIT = 10_000
export let warm = async (
  env: FileEnv,
  eid: string,
  source: string,
  paths: string[],
  dir: string | undefined,
  wait: number = WAIT,
): Promise<void> => {
  let cache = env.FILES
  if (!cache) return
  // A file's address is its path inside the served folder, and a file
  // outside that folder has none.
  let asked = warmed(
    dir
      ? paths.filter((p) => p.startsWith(`${dir}/`))
        .map((p) => p.slice(dir.length + 1))
      : paths,
  )
  if (!asked.length) return
  let next = 0
  let run = async () => {
    while (next < asked.length) {
      let signal = AbortSignal.timeout(wait)
      let req = fileRequest(eid, source, asked[next++], source, { signal })
      // Read through, never held: the cache keeps what passes it whole.
      await cache.fetch(req)
        .then((got) => got.body?.pipeTo(new WritableStream(), { signal }))
        .catch(() => {})
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, asked.length) }, run),
  )
}

// The gateway calls this only after checking access and resolving the blob's
// metadata. Range stays a request header: the Cache API slices a 206 from a
// cached full response, and on a miss the bucket answers the bounded range.
export let blobBytes = (
  env: FileEnv,
  app: { eid: string },
  prefix: string,
  sha: string,
  range?: string | null,
  method: string = 'GET',
): Promise<Response> =>
  door(env).fetch(
    new Request(blobAt(app.eid, sha), {
      method,
      headers: { [PREFIX]: prefix, ...(range ? { range } : {}) },
    }),
  )

/** What the platform keeps about an app at `prefix` + `name`, a name written
 * once (@yaks/serving/kept `keptAt`), through the cache, or null where
 * nothing is. */
export let keptBytes = async (
  env: FileEnv,
  app: { eid: string },
  prefix: string,
  name: string,
): Promise<Uint8Array | null> => {
  let r = await fileDoor(
    env,
    (req) => fileResponse(() => kept(req, env, new URL(req.url).pathname)),
  ).fetch(
    new Request(keptAt(app.eid, name), { headers: { [PREFIX]: prefix } }),
  )
  if (r.ok) return new Uint8Array(await r.arrayBuffer())
  if (r.status == 404) {
    await r.body?.cancel()
    return null
  }
  throw await answered(r)
}

export let no = (status: number, body: unknown = null): Response =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })

// The inner door. The gateway has already decided this request may be served;
// everything here is about which bytes.
export let fileResponse = (
  run: (c: Clock) => Promise<Response>,
): Promise<Response> => {
  let c = clock()
  return responding(
    () => c.counting(async () => timed(await run(c), c, 'file_')),
    { request: 'Files fetch' },
  )
}

export let fetch = (req: Request, env: FileEnv): Promise<Response> =>
  fileResponse((c) => fileFetch(req, env, c))

let fileFetch = (req: Request, env: FileEnv, c: Clock): Promise<Response> => {
  let url = new URL(req.url)
  if (url.pathname.startsWith('/' + shared.PREFIX)) {
    return shared.fetch(req, r2RawObjects(env.BLOBS))
  }
  if (url.pathname.startsWith('/blob/')) return blob(req, env, url.pathname)
  if (url.pathname.startsWith('/kept/')) return kept(req, env, url.pathname)
  if (url.pathname.startsWith('/modules/')) return appModule(env, url)
  if (url.pathname.startsWith(MODULES_AT)) {
    return servedModule(
      r2RawObjects(env.BLOBS),
      url.pathname.slice(MODULES_AT.length),
    ).then((r) => r ?? new Response('not found', { status: 404 }))
  }
  let blobs = servedObjects(env)
  return releaseFile(req, {
    blobs,
    configOf: (prefix) =>
      env.RELEASE_VIEWS?.get(prefix)?.config ?? configOf(blobs, prefix),
    draw: (svg, eid) => drawn(env, svg, eid, caught),
  }, c)
}

// An app's compiled module, from its batch or alone, as `moduleAt` names it.
let appModule = async (env: FileEnv, url: URL) => {
  let module = moduleAsked(url)
  return (module && await servedAppModule(r2RawObjects(env.BLOBS), module)) ??
    new Response('not found', { status: 404 })
}

// Only content-addressed bytes cross this cached door. The gateway already
// checked access and keeps the MIME, name and response fence; a missing object
// is not immutable and must never be cached ahead of its upload.
let blob = async (req: Request, env: FileEnv, path: string) => {
  let match = /^\/blob\/[^/]+\/([0-9a-f]{64})$/.exec(path)
  let prefix = req.headers.get(PREFIX)
  let missing = () =>
    new Response('not found', {
      status: 404,
      headers: { 'cache-control': 'private, no-store' },
    })
  if (req.method != 'GET' && req.method != 'HEAD') {
    return new Response(null, {
      status: 405,
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  if (!match || !prefix || !prefix.endsWith('/')) return missing()
  let [, sha] = match
  let object = await r2RawObjects(env.BLOBS).open(prefix + sha)
  if (!object) return missing()
  return rangedOpen(object, req, {
    'content-type': 'application/octet-stream',
    etag: `"${sha}"`,
    ...immutable,
  })
}

// `/kept/<app eid>/<name>` (@yaks/serving/kept `keptAt`): the object at the
// told prefix and the name, kept whole. Nothing kept is not kept either, so the object
// written moments later is found.
let kept = async (req: Request, env: FileEnv, path: string) => {
  let match = /^\/kept\/[^/]+\/(.+)$/.exec(path)
  let prefix = req.headers.get(PREFIX)
  if (req.method != 'GET') return no(405)
  if (!match || !prefix?.endsWith('/')) return no(404)
  let bytes = await r2RawObjects(env.BLOBS).read(prefix + match[1])
  if (!bytes) return no(404)
  return new Response(bytes, {
    headers: { 'content-type': 'application/octet-stream', ...immutable },
  })
}
