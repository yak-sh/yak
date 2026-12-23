import { type Line } from '@yaks/query'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
// The cached half of serving an app's files and blobs: bytes out of R2, and
// whether the app's rows still name an upload's bytes. This part knows an
// app's eid, the R2 prefix its bytes live under, its store, and their address.
//
// The access decision stays in apps.ts `served()`, in front, on the uncached
// gateway, run on every single request. What is cached here is the same for
// everyone who is allowed to see it at all, so a private app's file is as
// cacheable as a public one: the cache holds the bytes, and the gateway holds
// the question of who may have them.
//
// Its requests use internal addresses from @yaks/platform/kept. Both the
// gateway and the named Files entrypoint use the same local cache.
import {
  r2RawObjects,
  releaseIndex,
  servedObjects,
} from '@yaks/platform/bucket'
import { filesIn } from '@yaks/platform/release-files'
import { MODULES_AT, servedAppModule, servedModule } from '@yaks/esbuild/file'
import { rangedOpen, type Representation } from '@yaks/blob'
import { servable } from '@yaks/blob/upload'
import {
  readUpload,
  SERVABLE,
  UPLOAD_PERMISSIONS,
  type UploadAddress,
  uploadAddress,
  uploadPermissions,
  uploads,
} from '@yaks/platform/uploads'
import { inside, rootOf, servedAt } from '@yaks/platform/files'
import {
  blobAt,
  immutable,
  keptAt,
  moduleAsked,
  SERVABILITY_AGE,
  servableAt,
} from '@yaks/platform/kept'
import { stored, through } from '@yaks/workerd/cache'
import { elapsed, hop } from '@yaks/workerd/hops'
import { placed, type Served } from '@yaks/platform/door'
import { storeOf } from './speaks.ts'
import { answered, KERNEL, metaOf } from '@yaks/platform/meta'
import {
  background,
  caught,
  failing,
  relayed,
  responding,
} from '@yaks/workerd/defects'
import type { Env, Fetcher } from './env.ts'
import { drawn } from '@yaks/platform/raster'
import type { Config } from '@yaks/platform/app-worker-config'
import * as shared from '@yaks/platform/package-files'
import { inFlight } from '@yaks/workerd/shared'
import { system } from '@yaks/fp'
import {
  jittered,
  opaque,
  retried,
  unserved,
} from '@yaks/durable-object/resets'

import {
  fileRequest,
  PREFIX,
  releaseFile,
  STORE,
} from '@yaks/platform/release-file'
export {
  CLEAN_PAGE,
  FILE,
  keyed,
  PREFIX,
  prefixOf,
  STORE,
  VERSION,
} from '@yaks/platform/release-file'
export { mimeOf } from '@yaks/blob'

import { releaseReads } from '@yaks/platform/release-reads'
import { releaseId } from '@yaks/platform/versions'
import { sharing } from '@yaks/workerd/shared'
export let { configOf, ofRelease } = releaseReads(sharing)

export type StoreAt = { name: string; app: Served }

/** Which served paths (decoded, below the app's address) a release holds a
 * file at, its index and config read once per isolate: what a worker's page
 * may name by the release's address (apps.ts `released`). Compiled packages
 * are the release's too. Nothing, for a source with no index. */
export let holding = async (
  env: Env,
  source: string,
): Promise<(path: string) => boolean> => {
  let view = env.RELEASE_VIEWS?.get(source)
  let [files, config] = await Promise.all([
    filesIn(r2RawObjects(env.BLOBS), source, releaseIndex(env), view),
    view?.config ?? configOf(servedObjects(env), source),
  ])
  let root = rootOf('', config).slice(1)
  let at = root ? `${root}/` : ''
  return (path) =>
    !!files && (path.startsWith('__packages/') || `${at}${path}` in files)
}

/** Where a file of an app answers, in a sentence: its address under `at`, or
 * that it is source only, when the app's wrangler config serves a folder
 * (T-124473). `dir` is that folder. */
export let whereIn = (at: string, config: Config) => {
  let dir = config.assets?.directory
  let where = (path: string) => {
    let addr = servedAt(config, path)
    return addr == null
      ? `source only, not on the web (the app serves ${dir}/)`
      : `${at}${addr}`
  }
  return Object.assign(where, { dir })
}

/** The folder an app serves, if its config names one, and which of `paths`
 * are outside it: source only, never on the web (T-124474). */
export let sourceOnly = (config: Config, paths: string[]) => {
  let dir = config.assets?.directory
  return {
    dir,
    source: dir ? paths.filter((path) => servedAt(config, path) == null) : [],
  }
}

/** What a deploy says of the folder its app serves, if it serves one. */
export let servesSaid = (dir?: string) =>
  dir
    ? `\nserves ${dir}/ — its front page is ${dir}/index.html; ` +
      'files outside it are source only, not on the web'
    : ''

// Each read is counted as `files` and timed as `files_wait`. A cache hit
// never reaches the bucket.
type FileRoutes = Pick<
  Env,
  'FILE_CACHE' | 'RELEASE_VIEWS' | 'FILES' | 'PUBLIC_FILES' | 'CLOCK'
>

let fileDoor = (env: FileRoutes, draw: Fetcher['fetch']): Fetcher => ({
  fetch: (req) => {
    hop('files')
    return elapsed('files_wait', () => trip(env, req, draw))
  },
})

export let door = (env: Env): Fetcher => fileDoor(env, (req) => fetch(req, env))

// Bound the lookup itself. If the cache is slow, draw once from the origin
// in this invocation. A second deadline on the whole answer used to abandon
// an R2 read already in flight and start it again (T-1112).
let trip = async (env: FileRoutes, req: Request, draw: Fetcher['fetch']) => {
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
// (@yaks/platform/kept `fileAt`). The gateway checks access before asking
// for the file, so public and private apps use the same cache.
//
// A seek or HEAD goes to the same file door without that cache; ordinary
// GETs fill and read the shared full-file cache.
export let fileBytes = (
  env: Env,
  eid: string,
  prefix: string,
  path: string,
  source: string,
  range?: string | null,
  method = 'GET',
  asset = false,
) => {
  let req = fileRequest(eid, prefix, path, source, { method, range, asset })
  return range || method == 'HEAD'
    ? fetch(req, env).then(relayed)
    : door(env).fetch(req)
}

/** Text at an exact path in the served files, or null when absent. */
export let fileText = async (
  env: Env,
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
export let warmed = (paths: string[]) => {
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
  env: Env,
  eid: string,
  source: string,
  paths: string[],
  dir: string | undefined,
  wait = WAIT,
) => {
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
  env: Env,
  app: { eid: string },
  prefix: string,
  sha: string,
  range?: string | null,
  method = 'GET',
) =>
  door(env).fetch(
    new Request(blobAt(app.eid, sha), {
      method,
      headers: { [PREFIX]: prefix, ...(range ? { range } : {}) },
    }),
  )

/** What the platform keeps about an app at `prefix` + `name`, a name written
 * once (@yaks/platform/kept `keptAt`), through the cache, or null where
 * nothing is. */
export let keptBytes = async (
  env: FileRoutes & Pick<Env, 'BLOBS'>,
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

// Files' last positive answer can satisfy the same scoped read directly,
// including when the regional cache is slow. Keep its origin deadline:
// reading it out of the cache never renews the Store's permission.
let asking = {}
let heard = new Map<string, { rep: Representation; until: number }>()
let HEARD = 4096
let UNTIL = 'x-yak-servable-until'
let nowOf = (env: Pick<Env, 'CLOCK'>) => (env.CLOCK ?? system).now()

/** An anonymous upload's representation under this app's withdrawal mark
 * and served declaration. Explicit fresh reads bypass both caches. */
export let servableOf = async (
  env: Env,
  app: { eid: string; withdrawn?: string | null },
  store: StoreAt,
  sha: string,
  rep: string,
  cache?: RequestInit['cache'],
): Promise<Representation | null> => {
  let view = JSON.stringify([store.name, store.app.access, store.app.release])
  let url = servableAt(app.eid, sha, rep, app.withdrawn, view)
  let fresh = cache == 'no-store'
  let last = fresh ? undefined : heard.get(url)
  if (last && nowOf(env) < last.until) return last.rep
  if (!fresh) heard.delete(url)
  let ask = inFlight(asking, `${cache ?? ''} ${url}`, async () => {
    let said = await readUpload(
      (signal) => askedServable(env, url, store, signal, cache),
      env.CLOCK,
    )
    if (!fresh && said && nowOf(env) < said.until) {
      heard.set(url, said)
      for (let old of heard.keys()) {
        if (heard.size <= HEARD) break
        heard.delete(old)
      }
    }
    return said?.rep ?? null
  })
  hop('files')
  return await elapsed('files_wait', () => ask)
}

let askedServable = async (
  env: Env,
  url: string,
  store: StoreAt,
  signal: AbortSignal,
  cache?: RequestInit['cache'],
): Promise<{ rep: Representation; until: number } | null> => {
  let r = await trip(
    env,
    new Request(url, {
      cache,
      signal,
      headers: { [STORE]: JSON.stringify(store) },
    }),
    (req) => fetch(req, env),
  )
  if (r.ok) {
    let until = Number(r.headers.get(UNTIL))
    // A fill may have waited on the store before it entered the Cache API.
    // Use the original deadline even if the cache still holds its response.
    if (until && until <= nowOf(env) && cache != 'no-store') {
      await r.body?.cancel()
      return await askedServable(env, url, store, signal, 'no-store')
    }
    return {
      rep: await r.json() as Representation,
      until,
    }
  }
  if (r.status == 404) {
    await r.body?.cancel()
    return null
  }
  throw await answered(r)
}

// Only a positive proof may be reused across callers. An anonymous miss
// still lets the gateway ask as its reader, whose standing may show more.
let SERVED = `public, max-age=${SERVABILITY_AGE}, must-revalidate`

let individual = (
  env: Env,
  store: StoreAt,
  { sha, eid }: UploadAddress,
  signal?: AbortSignal,
) => {
  let { name, app } = store
  let door = storeOf(env.STORE, name, app, jittered(env.CLOCK))
  let path = SERVABLE + '?' + new URLSearchParams({ sha, rep: eid })
  return door.consume(
    path,
    async (answer) => {
      if (answer.status == 404) {
        await answer.body?.cancel()
        return await servable(
          (q) => metaOf(door).query(q as Line, { signal }),
          { scope: app.eid, naming: uploads },
          sha,
          eid,
        )
      }
      if (!answer.ok) throw await answered(answer)
      return await answer.json() as Representation | null
    },
    { signal },
    KERNEL,
  )
}

let batch = (env: Env, { name, app }: StoreAt, asks: UploadAddress[]) =>
  storeOf(env.STORE, name, app, jittered(env.CLOCK)).consume(
    UPLOAD_PERMISSIONS,
    async (answer) => {
      // During promotion a Store can still be serving the preceding version.
      if (answer.status == 404 || answer.status == 405) {
        await answer.body?.cancel()
        return await Promise.all(
          asks.map((ask) => individual(env, { name, app }, ask)),
        )
      }
      if (!answer.ok) throw await answered(answer)
      return await answer.json() as (Representation | null)[]
    },
    { method: 'POST', body: JSON.stringify(asks) },
    KERNEL,
    { replayable: true },
  )

/** The independently placed object collects misses from different isolates. */
export let permissions = (env: Env): Fetcher => {
  let read = uploadPermissions(
    (at: StoreAt, asks) => batch(env, at, asks),
    env.CLOCK,
  )
  return {
    fetch: async (req) => {
      let { pathname, searchParams } = new URL(req.url)
      let store = told(req.headers.get(STORE))
      let address = {
        sha: searchParams.get('sha'),
        eid: searchParams.get('rep'),
      }
      if (
        pathname != UPLOAD_PERMISSIONS || req.method != 'GET' || !store ||
        !uploadAddress(address)
      ) {
        return no(400)
      }
      try {
        return Response.json(
          await read(req.headers.get(STORE)!, store, address),
        )
      } catch (error) {
        return unservedUpload(error)
      }
    },
  }
}

let permission = async (
  req: Request,
  env: Env,
  store: StoreAt,
  address: UploadAddress,
) => {
  if (!env.UPLOAD_PERMISSIONS || req.cache == 'no-store') {
    return await individual(env, store, address, req.signal)
  }
  let query = new URLSearchParams({ sha: address.sha, rep: address.eid })
  let asked = new Request(
    `https://files.invalid${UPLOAD_PERMISSIONS}?${query}`,
    {
      headers: { [STORE]: JSON.stringify(store) },
      signal: req.signal,
    },
  )
  let ns = env.UPLOAD_PERMISSIONS
  let answer = await retried(
    () => {
      asked.signal.throwIfAborted()
      return placed(ns, store.name).fetch(new Request(asked))
    },
    true,
    (error) => unserved(error) || opaque(error),
    jittered(env.CLOCK),
  )
  if (!answer.ok) throw await answered(answer)
  return await answer.json() as Representation | null
}

let serves = (req: Request, env: Env, path: string) => {
  let match = /^\/servable\/([^/]+)\/([0-9a-f]{64})\/([0-9a-f]{64})$/.exec(path)
  let store = told(req.headers.get(STORE))
  if (!match || !store) return Promise.resolve(no(400))
  let [, app, sha, rep] = match
  if (app != store.app.eid) return Promise.resolve(no(400))
  return servedAs(
    () => permission(req, env, store, { sha, eid: rep }),
    nowOf(env),
  )
}

let no = (status: number, body: unknown = null) =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })

let unservedUpload = (error: unknown) => {
  let { name, message } = error instanceof Error
    ? error
    : new Error(String(error))
  return no(503, { error: name, message })
}

/** Files' answer to whether bytes are served, given the store's: a yes the
 * cache may keep, a no or a failure it may not. */
export let servedAs = async (
  ask: () => Promise<Representation | null>,
  at = Date.now(),
): Promise<Response> => {
  let found
  try {
    found = await ask()
  } catch (error) {
    return unservedUpload(error)
  }
  return found
    ? Response.json(found, {
      headers: {
        'cache-control': SERVED,
        [UNTIL]: String(at + SERVABILITY_AGE * 1000),
      },
    })
    : no(404)
}

let told = (said: string | null): StoreAt | null => {
  try {
    let at = JSON.parse(said ?? '')
    return typeof at?.name == 'string' && typeof at?.app?.eid == 'string'
      ? at
      : null
  } catch {
    return null
  }
}

// The inner door. The gateway has already decided this request may be served;
// everything here is about which bytes.
//
let fileResponse = (
  run: (c: Clock) => Promise<Response>,
): Promise<Response> => {
  let c = clock()
  return responding(
    () => c.counting(async () => timed(await run(c), c, 'file_')),
    { request: 'Files fetch' },
  )
}

export let fetch = (req: Request, env: Env): Promise<Response> =>
  fileResponse((c) => fileFetch(req, env, c))

let fileFetch = (req: Request, env: Env, c: Clock): Promise<Response> => {
  let url = new URL(req.url)
  if (url.pathname.startsWith('/' + shared.PREFIX)) {
    return shared.fetch(req, env)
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
  if (url.pathname.startsWith('/servable/')) {
    return serves(req, env, url.pathname)
  }
  let blobs = servedObjects(env)
  return releaseFile(req, {
    blobs,
    configOf: (prefix) =>
      env.RELEASE_VIEWS?.get(prefix)?.config ?? configOf(blobs, prefix),
    draw: (svg, eid) => drawn(env, svg, eid),
  }, c)
}

// An app's compiled module, from its batch or alone, as `moduleAt` names it.
let appModule = async (env: Env, url: URL) => {
  let module = moduleAsked(url)
  return (module && await servedAppModule(r2RawObjects(env.BLOBS), module)) ??
    new Response('not found', { status: 404 })
}

// Only content-addressed bytes cross this cached door. The gateway already
// checked access and keeps the MIME, name and response fence; a missing object
// is not immutable and must never be cached ahead of its upload.
let blob = async (req: Request, env: Env, path: string) => {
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

// `/kept/<app eid>/<name>` (@yaks/platform/kept `keptAt`): the object at the
// told prefix and the name, kept whole. Nothing kept is not kept either, so the object
// written moments later is found.
let kept = async (req: Request, env: Pick<Env, 'BLOBS'>, path: string) => {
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
