import { type Loaded, mimeOf, type Objects, rangedOpen } from '@yaks/blob'
import { ICON_SVG } from './app-icon.ts'
import { ownedPrefix } from './file-root.ts'
import {
  aliasLocation,
  missingOf,
  pageAlias,
  pretty,
  resolve,
  rootOf,
  script,
  type Serving,
  WORKER,
} from './files.ts'
import { fileAt, immutable } from './kept.ts'
import { BUILT } from './versions.ts'

// What the gateway tells this part, in headers rather than the path, because
// the path is the cache key and these two are not part of what distinguishes
// one answer from another. Relocating legacy bytes keeps their identity,
// so changing a prefix preserves the cached answer.
export let PREFIX = 'x-yak-prefix'

// The store that holds an app's rows and what it is told of the app
// (directory.ts `storeAt`), as JSON, so this part opens it as the gateway
// does. The same answer whatever it says: told, like the prefix, not keyed.
export let STORE = 'x-yak-store'

// The bytes' version, handed back so the gateway can build an ETag without
// hashing a response body. A release index carries its SHA; older files use
// the object store's ETag. The full and partial doors use the same version.
export let VERSION = 'x-yak-version'

// A file's key in the blob store: the app's prefix then its path, a directory
// answering with its index. Decoded, so the key is the name the file was put
// under. Request paths are checked before a key is constructed.
export let keyed = (prefix: string, path: string) =>
  `${prefix}${
    decodeURIComponent(path.endsWith('/') ? `${path}index.html` : path)
  }`

export let prefixOf = (
  space: { store: string },
  app: { slug: string; source?: string | null; files?: string | null },
) => app.source ?? ownedPrefix(space, app)

// Which file answered, told back to the gateway: its path inside the served
// folder (`about/index.html`, `404.html`), which is where the page's own
// relative URLs start from. Encoded as a URL path, since a header carries no
// other characters and the gateway writes it into a base href
// (@yaks/platform/woven `baseOf`).
export let FILE = 'x-yak-file'
export let CLEAN_PAGE = 'x-yak-clean-page'
let encoded = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/')

// A release never gains a file after its source is selected. A later release
// gets a different key, so its file can answer after this 404 was cached.
let missing = () =>
  new Response('not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...immutable },
  })

// Request paths are untrusted: incomplete escapes and invalid UTF-8 name no
// file. Keep valid decoding strict and single-pass, including a literal %25.
export let decodedPath = (path: string): string | null => {
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}

// The request for one of an app's files at the Files door. A folder's
// redirect is the browser's to follow (apps.ts `asset`): the binding would
// follow it here and answer the folder's page at the address without its
// slash.
export let fileRequest = (
  eid: string,
  prefix: string,
  path: string,
  source: string,
  { method = 'GET', range, signal, asset }: {
    method?: string
    range?: string | null
    signal?: AbortSignal
    asset?: boolean
  } = {},
) =>
  new Request(fileAt(eid, path, source, asset), {
    method,
    headers: { [PREFIX]: prefix, ...(range ? { range } : {}) },
    redirect: 'manual',
    signal,
  })

export type FileSource = {
  blobs: Objects
  configOf(prefix: string): Serving | Promise<Serving>
  draw(
    svg: string,
    app: string,
  ): Promise<Uint8Array<ArrayBuffer> | string | null>
}

export let releaseFile = async (
  req: Request,
  { blobs, configOf, draw }: FileSource,
  c: { time<T>(stage: string, run: () => Promise<T>): Promise<T> },
) => {
  let url = new URL(req.url)
  // `/<app eid>/<the app's own path>` (@yaks/platform/kept `fileAt`): the
  // eid is the cache key's tenant discriminator and is not part of the
  // file's name.
  let eid = url.pathname.slice(1).split('/')[0] ?? ''
  let path = url.pathname.replace(/^\/[^/]+/, '') || '/'
  let prefix = req.headers.get(PREFIX)
  if (!prefix || !eid) return missing()
  // An undecodable path is absent, not a failure of the file service.
  let at = decodedPath(path)
  if (at == null) return missing()
  let config = await c.time(
    'config',
    () =>
      Promise.resolve(
        configOf(prefix),
      ),
  )
  let root = rootOf(prefix, config)
  let key = keyed(root, path)
  // Server source is not a public asset, even when `main` names a nested build
  // output. apps.ts `MANIFEST` already refuses the default `/worker.js` at the
  // gateway; this covers the configured path, which only the config names.
  if (key == keyed(prefix, `/${config.main ?? WORKER}`)) return missing()
  let type = mimeOf(key)
  let resource = path.startsWith('/__packages/')
  // A compiled page script is kept by its source's path from the app's root
  // (app-compiler.ts), whatever folder is served.
  let built = script.test(key)
    ? `${prefix}/${BUILT}${key.slice(prefix.length + 1)}`
    : resource
    ? keyed(prefix, `/${BUILT}${path.slice(1)}`)
    : null
  if (
    (req.method == 'HEAD' || req.headers.has('range')) &&
    !pretty(path) && !type.startsWith('text/html')
  ) {
    let compiled = built ? await blobs.open(built) : null
    let object = compiled ?? await blobs.open(key)
    if (!object) return path == ICON ? icon(blobs, root, eid, draw) : missing()
    return rangedOpen(object, req, {
      'content-type': compiled && !resource ? mimeOf('compiled.js') : type,
      [VERSION]: object.version,
      ...immutable,
    })
  }
  // A page script the deploy compiled serves in its source's place, as
  // JavaScript whatever its extension (app-compiler.ts): `<script type="module"
  // src="main.ts">` gets main.ts compiled. Asked for beside the source, in the
  // same round trip. One read, not a stat and then a read (T-33176): the
  // bucket is a round trip away.
  if (built) {
    let [compiled, file] = await Promise.all([
      blobs.load(built),
      blobs.load(key),
    ])
    if (compiled) {
      return served(compiled, resource ? type : mimeOf('compiled.js'))
    }
    return file ? served(file, type, at.slice(1)) : missing()
  }
  let found = await c.time('resolve', () =>
    resolve(
      at,
      (p) => blobs.load(`${root}${p}`),
      missingOf(config.assets),
      url.searchParams.get('asset') == '1',
    ))
  if (found && 'to' in found) {
    return new Response(null, {
      status: 307,
      headers: { location: found.to, ...immutable },
    })
  }
  if (!found) return path == ICON ? icon(blobs, root, eid, draw) : missing()
  let response = served(
    found.file,
    mimeOf(found.path),
    found.path,
    found.status,
  )
  let clean = found.status == 200 && `/${found.path}` == at &&
    pageAlias(at, config.assets)
  if (clean && !await blobs.has(root + clean)) {
    response.headers.set(CLEAN_PAGE, aliasLocation(clean))
  }
  return response
}

// An app's icon.png, where it wrote none, is its icon.svg drawn (raster.ts).
// The drawing belongs to the release as much as the SVG does, so it is cached
// with it. One that failed for a reason of ours answers uncached: the gateway
// serves the platform's tile meanwhile (apps.ts `unwritten`), and the next
// request draws again.
let ICON = '/icon.png'
let icon = async (
  blobs: Objects,
  prefix: string,
  eid: string,
  draw: FileSource['draw'],
) => {
  let svg = await blobs.load(keyed(prefix, `/${ICON_SVG}`))
  if (!svg) return missing()
  let png = await draw(new TextDecoder().decode(svg.bytes), eid)
  if (typeof png == 'string') return missing()
  if (!png) {
    return new Response('not drawn', {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    })
  }
  return served({ bytes: png, version: svg.version }, 'image/png')
}

let served = (
  file: Loaded,
  type: string,
  path?: string,
  status = 200,
) =>
  new Response(file.bytes, {
    status,
    headers: {
      'content-type': type,
      'content-length': String(file.bytes.byteLength),
      [VERSION]: file.version,
      ...(path == null ? {} : { [FILE]: encoded(path) }),
      ...immutable,
    },
  })
