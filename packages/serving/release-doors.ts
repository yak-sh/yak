// The doors under an app's `/api/` that answer from its release: a file at the
// address of its bytes or of its release, a splash image, which release is
// live, the app's words, and a member's files written into a draft or
// published to anyone. Each is null for a path it does not serve.
import { bodyOf, type Objects, prefixed, rangedOpen, stage } from '@yaks/blob'
import { releasesPrefix } from '@yaks/blob/file-root'
import { appCodes, appReads } from '@yaks/member/app-authority'
import { immutable } from '@yaks/platform/answers'
import { r2RawObjects, releasedBytes } from '@yaks/platform/bucket'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import * as fileRules from '@yaks/platform/file-rules'
import { publicPath } from '@yaks/platform/fingerprint'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { sandboxed } from '@yaks/platform/installs'
import { ADDRESS, decodedPath } from '@yaks/platform/routes'
import { client } from '@yaks/platform/site-assets'
import {
  addressed as pinnedAsset,
  assetPath,
  fingerprintPath,
  SHA,
} from '@yaks/platform/versions'
import { offeredSource } from '@yaks/visits/visit-serving'
import type { Clock } from '@yaks/workerd/timing'
import { type Asked, rejection } from './api-answers.ts'
import { visitReads } from './app-access.ts'
import { unchanged } from './app-file.ts'
import {
  copyFor,
  releaseAssets,
  releaseServing,
  sharedFiles,
} from './app-release.ts'
import { etagOf, otherThanAsset } from './asset-response.ts'
import { apiOut } from './asset-url.ts'
import * as files from './file-reads.ts'
import { browserImmutable } from './kept.ts'
import { copyHeaders } from './page-copy.ts'
import { door as publicDoor } from './public-files.ts'
import { releaseAsset, versionedAsset } from './release-asset.ts'
import { splashAsked, splashPrefix } from './splash.ts'

/** What these doors read of a host's env. */
export type ReleaseDoorEnv = Host & files.FileEnv

/** What a host lends an app's release doors. */
export type ReleaseDoorHost<E> = {
  /** a file an earlier release held, by the address of its bytes */
  keptAsset: (
    raw: Objects,
    root: string,
    path: string,
    sha: string,
  ) => Promise<
    (Parameters<typeof releasedBytes>[2] & { source: string }) | null
  >
  /** the live release, as a page of `version` is told of it */
  releaseStatus: (
    env: E,
    dir: Directory,
    app: App,
    version: number,
    publishedOnly: boolean,
  ) => Promise<{ version: number; reload?: unknown } | null>
  /** the name of the page scripts this host weaves */
  scriptsName: (env: E) => Promise<string | null>
  /** why a space has no room for these bytes, '' when it has */
  room: (
    env: E,
    space: Space,
    writes: { key: string; bytes: number }[],
  ) => Promise<string>
  /** files whose bytes are kept, written into the app's draft */
  draft: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    sent: { path: string; sha: string; size: number }[],
  ) => Promise<unknown>
  /** the page for an address that holds nothing */
  nothingHere: (env: E) => Response
}

/** An app's release doors. `worker` asks the app's own worker, which decides
 * who may read a private app's files. */
export type ReleaseDoor<E> = (
  asked: Asked<E>,
  dir: Directory,
  c: Clock,
  mount: string,
  worker: (req: Request) => Promise<Response | null>,
) => Promise<Response | null>

// Why a page a private app's worker gave a stranger loads without one of its
// files: the platform asked the worker for the file, and it answered 404.
let passedOn = (path: string) =>
  `this app is private: its worker answered 404 for ${path}, and ` +
  'assets.public in its Wrangler config does not list it'

/** An app's release doors, over what `host` lends. */
export let releaseDoors = <E extends ReleaseDoorEnv>(
  host: ReleaseDoorHost<E>,
): ReleaseDoor<E> =>
async (asked, dir, c, mount, worker) => {
  let { env, req, path, space, app, who, refuse, json } = asked
  let mayUse = appReads(app.access, who)
  let fingerprint = fingerprintPath(path)
  if (fingerprint) {
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    let decoded = fileRules.decoded(fingerprint.path)
    if (!decoded || fileRules.inside(decoded)) return json(404, 'no_such_file')
    let name = decoded.slice(1)
    let raw = r2RawObjects(env.BLOBS)
    let sha = fingerprint.sha
    let inRelease = async (source: string | null | undefined) => {
      let asset = releaseAsset(
        await releaseAssets(env, source),
        fingerprint.path,
      )
      // A module loads by its own name; no object holds its own address's.
      return asset?.sha == sha && !asset.module ? asset : null
    }
    let current = await inRelease(app.source)
    // A route this isolate remembered (@yaks/store/route-memory) can name
    // the release before one made elsewhere, and only what a release dropped
    // is kept apart from it (release.ts `departed`): a file it added is in
    // the release the directory says is live.
    if (!current && app.remembered) {
      app = await dir.app(space, app.slug) ?? app
      current = await inRelease(app.source)
    }
    let cache = sharedFiles(app) ? immutable['cache-control'] : browserImmutable
    if (current?.public) return releasedBytes(req, env, current, cache)
    if (mayUse) {
      if (current) return releasedBytes(req, env, current, cache)
      let asset = await host.keptAsset(
        raw,
        releasesPrefix(space, app),
        name,
        sha,
      )
      return asset && await dir.released(app, asset.source)
        ? releasedBytes(req, env, asset, cache)
        : json(404, 'no_such_file')
    }
    let offered = await inRelease(await offeredSource(dir, app, visitReads))
    if (offered) return releasedBytes(req, env, offered, cache)
    if (!current || app.worker === '') return refuse('not_a_reader')
    let url = new URL(req.url)
    url.pathname = url.pathname.slice(0, -`/api${path}`.length) +
      fingerprint.path
    let grant = new Headers(req.headers)
    for (
      let name of ['range', 'if-range', 'if-none-match', 'if-modified-since']
    ) {
      grant.delete(name)
    }
    let own = await c.time(
      'worker',
      () => worker(new Request(url, { method: req.method, headers: grant })),
    )
    if (own && own.status != 200 && own.status != 404) return own
    if (own?.status != 200) {
      await own?.body?.cancel()
      return refuse(
        'not_a_reader',
        own ? passedOn(fingerprint.path) : undefined,
      )
    }
    let other = await otherThanAsset(
      own,
      current,
      () => raw.open(pinnedAsset(current.original)),
    )
    if (other) {
      await other.body?.cancel()
      // A worker may use this pathname for a response of its own.
      return new Response(null, {
        status: 302,
        headers: {
          location: `${mount}${fingerprint.path.slice(1)}${url.search}`,
          'cache-control': 'private, no-store',
        },
      })
    }
    return releasedBytes(req, env, current, cache)
  }
  let versioned = assetPath(path)
  if (versioned) {
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    // A release's module asking for `./api/client.js` is sent back out to the
    // app's API. Where it is sent never changes for that address, so the
    // browser keeps the hop instead of asking again on every load.
    let out = apiOut(versioned.path)
    if (out) {
      return new Response(null, {
        status: 302,
        headers: {
          location: out + new URL(req.url).search,
          'cache-control': browserImmutable,
        },
      })
    }
    let source = releasesPrefix(space, app) + versioned.release
    // On a private app the worker is the gatekeeper (T-34303): a page it
    // serves to someone who may not read the app was woven these addresses,
    // and its files are the worker's to give or refuse at their own path, as
    // that page would have asked before its addresses were the release's.
    // The release a published app offers is anyone's, as installing it hands
    // it out (`offered`), so Site can keep it (@yaks/serving/kept
    // `keepable`). Every other release is its own people's, a stranger's
    // sample visit included, but for the files the live release's config
    // makes public (wrangler's `assets.public`), here as at their hashes: a
    // module that could not be named by its hash (it resolves paths as it
    // runs) is loaded only here, and has no hash's entry to say so.
    let open = async () => {
      let name = fileRules.decoded(versioned.path)?.slice(1)
      return source == app.source && !!name &&
        publicPath(await releaseServing(env, source), name)
    }
    if (
      !mayUse && source != await offeredSource(dir, app, visitReads) &&
      !await open()
    ) {
      let url = new URL(req.url)
      url.pathname = url.pathname.slice(0, -`/api${path}`.length) +
        versioned.path
      let own = await c.time('worker', () => worker(new Request(url, req)))
      // What the worker gives of the live release is that release's file,
      // so the browser keeps it, privately: the worker decides who may.
      if (own?.status == 200 && source == app.source) {
        let headers = new Headers(own.headers)
        headers.set('cache-control', browserImmutable)
        let etag = own.headers.get('etag')
        if (etag && unchanged(req, etag)) {
          await own.body?.cancel()
          headers.delete('content-length')
          return new Response(null, { status: 304, headers })
        }
        return new Response(own.body, { status: 200, headers })
      }
      if (own && own.status != 404) return own
      await own?.body?.cancel()
      return refuse(
        'not_a_reader',
        own && source == app.source ? passedOn(versioned.path) : undefined,
      )
    }
    if (mayUse && source != app.source && !await dir.released(app, source)) {
      return json(404, 'no_such_file')
    }
    let asked = new URL(req.headers.get(ADDRESS) ?? req.url).pathname
    let mount = asked.slice(0, asked.indexOf('/api/assets/') + 1)
    return versionedAsset(
      req,
      source,
      versioned.path,
      c,
      mount,
      (path, range, method) =>
        files.fileBytes(env, app.eid, source, path, source, range, method),
      sharedFiles(app) ? immutable['cache-control'] : browserImmutable,
    )
  }
  // An image of the app's splash (@yaks/serving/splash), named by its set's
  // key it was drawn from. It carries the app's icon and uses its access.
  let splash = splashAsked(path)
  if (splash) {
    if (!mayUse) return refuse('not_a_reader')
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    let object = await r2RawObjects(env.BLOBS).open(
      `${splashPrefix(space, app)}${splash.key}/${splash.name}.png`,
    )
    if (!object) return json(404, 'no_such_file')
    return rangedOpen(object, req, {
      'content-type': 'image/png',
      'cache-control': sharedFiles(app)
        ? immutable['cache-control']
        : browserImmutable,
      etag: etagOf(splash.key),
    })
  }
  if (path == '/release') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!mayUse && !app.published) return refuse('not_a_reader')
    let value = new URL(req.url).searchParams.get('version')
    let version = value == null || !/^[0-9]+$/.test(value) ? NaN : Number(value)
    if (!Number.isSafeInteger(version)) return json(400, 'invalid_version')
    let said = await host.releaseStatus(env, dir, app, version, !mayUse)
    if (!said) return json(404, 'no_such_release')
    let { version: live, reload } = said
    let hot = new URL(req.url).searchParams.get('hot') == '1'
    // The store client and the page scripts this deploy serves, each by the
    // name of its bytes, so a page that loaded older ones knows it is behind
    // (release-browser.js).
    let named = client()
    let scripts = hot ? await host.scriptsName(env) : null
    return Response.json(
      hot
        ? {
          ...said,
          ...named ? { client: named } : {},
          ...scripts ? { scripts } : {},
        }
        : { version: live, ...reload ? { reload } : {} },
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  // Where an app sends the person using it to allow it what they connected:
  // their own connections page at the platform's address, which asks them
  // at its top, since the app's own address may not grant itself anything.
  // It names no hash: that page's hash is the address of a dialog.
  if (path == '/allow') {
    let to = new URL(hostUrl(env, '/manage/connections'))
    to.searchParams.set('grant', app.eid)
    to.searchParams.set(
      'at',
      new URL(req.url).searchParams.get('at') ?? 'mcp:',
    )
    return Response.redirect(to.href, 303)
  }
  if (path.startsWith('/files/')) {
    if (req.method != 'PUT') return json(405, 'method_not_allowed')
    // The file door is never widened (public/docs/sharing.md): a guest of
    // this app writes its data and never its bytes, whatever level the grant
    // gave them. An app takes a guest's rows and never a guest's deploy.
    //
    // Nor is a sandboxed app's (installed.ts): its API hears only its page
    // token, and that token is the page's — writing the app's code stays a
    // member's act through the tools, never something its own page does.
    if (!appCodes(who) || sandboxed(app)) return refuse()
    // Into the draft as app_files writes: a file the draft already holds as
    // sent is not sent again.
    let file = decodedPath(path.slice('/files/'.length))
    if (file == null) return host.nothingHere(env)
    try {
      // Streamed to the file's content address as it arrives, never held.
      let staged = await stage(
        prefixed(r2RawObjects(env.BLOBS), SHA),
        bodyOf(req),
      )
      let sent = [{
        path: file.replace(/^\/+/, ''),
        sha: staged.sha,
        size: staged.size,
      }]
      try {
        let stopped = await host.room(
          env,
          space,
          staged.size
            ? [{ key: pinnedAsset(staged.sha), bytes: staged.size }]
            : [],
        )
        if (stopped) return json(413, 'space_full', stopped)
        await staged.keep()
      } finally {
        await staged.drop()
      }
      await host.draft(env, space, app, who, sent)
    } catch (e) {
      return rejection(e, {
        request: 'PUT /api/files',
        space: space.slug,
        app: app.slug,
      })
    }
    return Response.json({ ok: true, key: file })
  }
  if (path == '/copy') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!appReads(app.access, who)) return refuse('not_a_reader')
    let words = await copyFor(env, space, app, req, mount)
    return Response.json(words?.copy ?? {}, {
      headers: {
        'cache-control': 'private, no-cache',
        vary: 'Accept-Language, Cookie',
        'x-yak-copy-version': String(app.version ?? 0),
        ...copyHeaders(words),
      },
    })
  }
  // Publishing a file to anyone (@yaks/serving/public-files) is the same member's act as
  // writing the app's files, and listing them is too: what this app put on
  // the public web is its members' business.
  if (path == '/public' || path.startsWith('/public/')) {
    if (!appCodes(who) || sandboxed(app)) return refuse()
    return await publicDoor(
      {
        req,
        env,
        dir,
        space,
        app,
        at: mount,
        room: (space, writes) => host.room(env, space, writes),
      },
      path.slice('/public'.length),
    )
  }
  return null
}
