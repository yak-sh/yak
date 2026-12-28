import type { BinaryFile } from '@yaks/blob/connector-upload'
import { UPLOAD_LIMIT } from '@yaks/blob/connector-upload'
import { TooMany } from '@yaks/blob'
import { CallError } from '@yaks/tools/errors'
import { appCodes } from '@yaks/member/app-authority'
import { sandboxed } from '@yaks/platform/installs'
import type { Who } from '@yaks/platform/caller'
import { ownedPrefix } from '@yaks/blob/file-root'
// Public files (D-132641): an app publishes a file at a path of its own
// address, and from then on that address answers those bytes to anyone,
// before the app's worker runs and whatever the app's access says. A private
// blog editor publishes its posts at the paths it picks; a private notebook
// publishes one page at a fresh UUID path, a link only the people given it
// know. The platform holds the whole permission, so nobody writes auth code to
// publish.
//
// A published file is a static site's file written while the app runs: one
// `public_file{app, path, sha, mime, size}` row in the directory per address,
// its eid derived from the app and the path, and its bytes under the app's
// own prefix, where they count against the space's files, move with a rename
// and go with an erase, as uploads do. No release holds one, so a deploy or a
// rollback never moves it. The app's own row lists the paths it published
// at (`publishing{paths}`, kept by @yaks/directory/publishing-graph), so a request
// at any other path goes on to the app without asking the directory, and
// only one at a listed path reads its file's row (apps.ts `served`).
//
// The door is the app's own `/api/public`, and publishing is a member's act,
// as writing the app's files is (apps.ts decides who):
//
//   PUT    public/<path>   publish these bytes at <path>, or replace them
//   POST   public          publish at a new UUID path
//   DELETE public/<path>   unpublish
//   GET    public          every file the app published
//
// Each answers `{path, url, sha, mime, size}`, `url` being where the file
// answers for the address the request came in on.
import { bodyOf, carried, mimeOf, prefixed, stage } from '@yaks/blob'
import { identityEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { caught } from '@yaks/workerd/defects'
import type { Directory, PublicFile } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { blobBytes, type FileEnv } from './file-reads.ts'
import { r2Objects } from '@yaks/platform/bucket'

let SEGMENT = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/

/// publicPath('posts/hello') -> 'posts/hello'
/// publicPath('posts/hello/index.html') -> 'posts/hello/index.html'
/// publicPath('3f2a9c1e-0b5d-4e7a-9c2f-1a2b3c4d5e6f') -> '3f2a9c1e-0b5d-4e7a-9c2f-1a2b3c4d5e6f'
/// publicPath('/posts/hello') -> null
/// publicPath('posts/hello/') -> null
/// publicPath('posts/../secret') -> null
/// publicPath('.well-known/x') -> null
/// publicPath('api/query') -> null
/// publicPath('_web/x') -> null
/// publicPath('~token/x') -> null
/// publicPath('index.html') -> null
/// publicPath('a,b') -> null
/** A path an app may publish at, as it is kept, or null. It is from the app's
 * root with no leading or trailing `/`, made of segments of letters, digits,
 * `-`, `_` and single dots. Never under the app's own doors (`api/`), the
 * platform's (`_…`), or a page token (`~…`), and never the app's front page,
 * which would answer before the app for its own members too. */
export let publicPath = (path: string): string | null => {
  if (!path || path.length > 512 || path == 'index.html') return null
  let segments = path.split('/')
  if (!segments.every((s) => SEGMENT.test(s))) return null
  if (segments[0] == 'api' || segments[0].startsWith('_')) return null
  return path
}

/// askedFor('/posts/hello') -> 'posts/hello'
/// askedFor('/posts/hello/') -> 'posts/hello/index.html'
/// askedFor('/') -> null
/// askedFor('/%7Etoken/x') -> null
/** The published path a request path names, or null: the path itself, or its
 * folder's `index.html` for one asked with its slash, as a file is served. */
export let askedFor = (path: string): string | null => {
  let at = decoded(path.replace(/^\//, ''))
  if (at == null) return null
  return publicPath(at.endsWith('/') ? `${at}index.html` : at)
}

let decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}

/** Where an app's published bytes live: beside its uploads, under its own
 * prefix, so they are the space's and follow the app. */
export let publicPrefix = (
  space: Pick<Space, 'store'>,
  app: Pick<App, 'slug' | 'files'>,
): string => `${ownedPrefix(space, app)}/public/`

/// typeOf('text/html; charset=utf-8', 'x') -> 'text/html; charset=utf-8'
/// typeOf('', 'notes/week-1.html') -> 'text/html; charset=utf-8'
/// typeOf('application/octet-stream', 'cover.png') -> 'image/png'
/// typeOf('not a type', 'x') -> 'application/octet-stream'
/** The type a published file is served as: the one its page sent, or the one
 * its path says. */
export let typeOf = (sent: string, path: string): string => {
  let said = sent.trim().slice(0, 120)
  let bare = said.split(';')[0].trim().toLowerCase()
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(bare) &&
      bare != 'application/octet-stream'
    ? said
    : mimeOf(path)
}

/** The eid of the file an app published at a path: one row per address. */
export let publicEid = (app: Pick<App, 'eid'>, path: string): string =>
  identityEid('public_file', [app.eid, path])

/** One request for an app's published files. */
export type Ask = {
  req: Request
  env: FileEnv
  dir: Directory
  space: Space
  app: App
  // Where the app is mounted for this request (`/<app>/`, or `/` at a front
  // page or a custom domain), which a file's `url` is under.
  at: string
}

/** Why the space has no room for these bytes, or '' when it has: the host's
 * to say. */
export type Room = (
  space: Space,
  writes: { key: string; bytes: number }[],
) => Promise<string>

let said = (file: PublicFile, ask: Ask) => ({
  path: file.path,
  url: new URL(ask.at + file.path, ask.req.url).href,
  sha: file.sha,
  mime: file.mime,
  size: file.size,
})

let no = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** The `/api/public` door, for someone apps.ts has let publish. `rest` is the
 * request path after `/api/public`. */
export let door = async (
  ask: Ask & { room: Room },
  rest: string,
): Promise<Response> => {
  let { req } = ask
  if (!rest || rest == '/') {
    if (req.method == 'GET') {
      let files = await ask.dir.publicFiles(ask.app)
      return Response.json(files.map((f) => said(f, ask)))
    }
    if (req.method == 'POST') return await published(ask, crypto.randomUUID())
    return no(405, 'method_not_allowed', 'GET or POST public, or PUT a path')
  }
  let path = decoded(rest.slice(1))
  let kept = path == null ? null : publicPath(path)
  if (!kept) {
    return no(
      400,
      'invalid_path',
      'a published path is segments of letters, digits, - _ and single dots, ' +
        'not under api/ or _, and not the front page index.html',
    )
  }
  if (req.method == 'PUT') return await published(ask, kept)
  if (req.method == 'DELETE') return await unpublished(ask, kept)
  return no(405, 'method_not_allowed', 'PUT or DELETE a published path')
}

let taken = (path: string, url: string) =>
  new CallError('conflict', `${path} is already published at ${url}.`)

/** Admit a public upload, using the same standing and storage as the page door. */
export let publicUpload = async (
  ask: Omit<Ask, 'req'> & { room: Room; root: string },
  who: Who,
  path: string,
): Promise<(req: Request, file: BinaryFile) => Promise<Response>> => {
  if (!appCodes(who) || sandboxed(ask.app)) {
    throw new CallError(
      'access',
      'Only app owners and editors can publish files.',
    )
  }
  if (!publicPath(path)) {
    throw new CallError('arguments', 'Invalid published file path.')
  }
  let url = new URL(path, ask.root).href
  if (await ask.dir.publicFile(ask.app, path)) throw taken(path, url)
  return (req, file) => published({ ...ask, req }, path, { file, url })
}

let published = async (
  ask: Ask & { room: Room },
  path: string,
  linked?: { file: BinaryFile; url: string },
) => {
  let { req, env, dir, space, app, room } = ask
  let staged = await stage(
    prefixed(r2Objects(env.BLOBS), publicPrefix(space, app)),
    bodyOf(req),
    linked ? Math.min(linked.file.bytes, UPLOAD_LIMIT) : Infinity,
  ).catch((error) => {
    if (linked && error instanceof TooMany) return null
    throw error
  })
  if (!staged) {
    return no(
      400,
      'upload_changed',
      'The upload must match its SHA-256 and size.',
    )
  }
  let { sha, size } = staged
  try {
    if (linked && (sha !== linked.file.sha || size !== linked.file.bytes)) {
      return no(
        400,
        'upload_changed',
        'The upload must match its SHA-256 and size.',
      )
    }
    if (!size) return no(400, 'no_bytes', 'nothing was sent')
    let key = publicPrefix(space, app) + sha
    let stopped = await room(space, [{ key, bytes: size }])
    if (stopped) return no(413, 'space_full', stopped)
    await staged.keep()
  } finally {
    await staged.drop()
  }
  let file = {
    app: app.eid,
    path,
    sha,
    mime: typeOf(
      linked?.file.mime ?? req.headers.get('content-type') ?? '',
      path,
    ),
    size,
  }
  // The directory lists the path on the app's row as it writes the file
  // (@yaks/directory/publishing-graph), and that write purges the app's kept pages
  // (@yaks/directory/pages-graph).
  await dir.stamp({
    entities: [{
      entity: { eid: publicEid(app, path) },
      public_file: file,
      ...(linked ? { $was: { public_file: { sha: null } } } : {}),
    }],
  }).catch((error) => {
    if (linked && error instanceof Stale) throw taken(path, linked.url)
    throw error
  })
  let value = said({ eid: publicEid(app, path), ...file }, ask)
  return linked
    ? Response.json({ ...value, url: linked.url }, {
      headers: { 'cache-control': 'no-store' },
    })
    : Response.json(value)
}

let unpublished = async (ask: Ask, path: string) => {
  let { dir, app } = ask
  let was = await dir.publicFile(app, path)
  if (!was) return no(404, 'no_such_file', `nothing is published at ${path}`)
  // Taking the path off the app's row purges its kept pages, as publishing
  // does.
  await dir.stamp({ entities: [{ entity: { eid: was.eid }, $delete: true }] })
  return Response.json(said(was, ask))
}

// Replaced and unpublished bytes remain recoverable with their directory history.
// Only a person-confirmed purge of the app removes its owned bytes.

/// listed(['notes/week-1'], 'notes/week-1', false) -> true
/// listed(['notes/week-1'], 'about', false) -> false
/// listed(['notes/week-1'], 'about', true) -> true
/// listed([], 'about', true) -> false
/** Whether a request asks the directory for the file at `at`: the app's row
 * lists it, or the row is a copy a moment old (`stale`, directory-copy.ts),
 * whose list may not hold a file published since. An app that has published
 * nothing never asks. */
export let listed = (
  paths: string[],
  at: string,
  stale: boolean,
): boolean => paths.length > 0 && (stale || paths.includes(at))

/** The file an app published at the path a request asks for, as served to
 * anyone, or null where none is: the app's own turn. `path` is the request's
 * path within the app, and `stale` whether the app's row came from the
 * directory's copy. Only a listed path reads its row, fresh from the
 * directory, so a file is gone the moment it is unpublished. HTML comes back
 * unwoven; apps.ts weaves it as it does a worker's page. */
export let served = async (
  ask: Ask,
  path: string,
  stale: boolean = false,
): Promise<Response | null> => {
  let { req, env, dir, space, app } = ask
  if (req.method != 'GET' && req.method != 'HEAD') return null
  let at = askedFor(path)
  if (!at || !listed(app.publishing ?? [], at, stale)) return null
  let file = await dir.publicFile(app, at)
  if (!file) return null
  let bytes = await blobBytes(
    env,
    app,
    publicPrefix(space, app),
    file.sha,
    req.headers.get('range'),
    req.method,
  )
  if (bytes.status == 404) {
    await bytes.body?.cancel()
    caught(new Error(`published ${at} has no bytes at ${file.sha}`), {
      request: 'GET public file',
      space: space.slug,
      app: app.slug,
    })
    return null
  }
  let headers = carried(bytes, { 'accept-ranges': 'bytes' })
  headers.set('content-type', file.mime)
  headers.set('cache-control', 'public, no-cache')
  headers.set('etag', `"${file.sha}"`)
  headers.set('x-content-type-options', 'nosniff')
  return new Response(bytes.body, { status: bytes.status, headers })
}
