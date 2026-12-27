// An app's uploads on yaks.app: @yaks/blob's write half (@yaks/blob/upload)
// and its door (@yaks/blob/routes), in the app's words
// (@yaks/blob/uploads), over what only the Worker knows. That is where in
// the bucket the app keeps its bytes, the room its space has, what the
// release serving the app takes, whom its rows are written as, and Files'
// cache of what it serves. Bytes arrive by many doors (`blobDoor`, a page's
// `./api/blob`; mail-arrivals.ts, a letter's attachments; connector-tools.ts, a fetched
// document), and each keeps them through here.

import { type Line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import type { Read } from '@yaks/blob/upload'
import {
  type Accepts,
  type Blobs,
  type Bucket,
  type Multipart,
  prefixed,
  type Put,
  type Representation,
} from '@yaks/blob'
import {
  type File as Filed,
  filed as kept,
  type Upload,
  type UploadName,
} from '@yaks/blob/upload'
import { signer } from '@yaks/secrets/signed'
import type { Signer } from '@yaks/blob/signer'
import { overloaded } from '@yaks/durable-object/resets'
import { routes } from '@yaks/blob/routes'
import { FILED, type Refusal } from '@yaks/api/refuse'
import { routed } from '@yaks/api/routed'
import type { Door } from '@yaks/durable-object/door'
import { Denied, mode, stands } from '@yaks/member'
import { uploadFloor } from '@yaks/member/app-authority'
import { sandboxed } from '@yaks/platform/installs'
import { json } from '@yaks/tracker/refused'
import {
  finishUpload,
  portraitSlice,
  readUpload,
  servableUploads,
  uploads,
} from '@yaks/blob/uploads'
import {
  busyImage,
  imagePlaceholder,
  imageSource,
  imageVariant,
} from '@yaks/blob/blob-images'
import { type PosterJobs, queuePoster } from '@yaks/blob/stream-posters'
import { type Media, videoPoster } from '@yaks/blob/blob-posters'
import { blobPrefix, uploadPrefix } from '@yaks/blob/blob-prefix'
import type { App, Space } from '@yaks/platform/directory-types'
import { blobBytes, type FileEnv } from './file-reads.ts'
import { discard, r2Objects } from '@yaks/platform/bucket'
import { KERNEL, type Meta, metaOf } from '@yaks/store/meta'
import type { Who } from '@yaks/platform/caller'
import type { Declarations } from '@yaks/store/declaration'
import type { Images } from '@yaks/blob/transform'
import { Pending } from '@yaks/api/log'
import {
  background,
  filed as reportFault,
  outside,
} from '@yaks/workerd/defects'

/** What an app's uploads take of the host's bindings. */
export type UploadEnv = FileEnv & {
  BLOBS: Bucket & Multipart
  IMAGES?: Images
  MEDIA?: Media
  POSTERS?: PosterJobs
  SESSION_SECRET?: string
}

/** What a host lends an app's uploads: what each release declared, why a space
 * has no room for more bytes ('' when it has), and whether an upload is served
 * to anyone, kept a moment (./upload-permission.ts). */
export type UploadHost<E> = {
  declarationOf: (
    env: E,
    space: Space,
    app: App,
  ) => ReturnType<Declarations<never>['declarationOf']>
  room: (
    env: E,
    space: Space,
    writes: { key: string; bytes: number }[],
  ) => Promise<string>
  servable: (
    env: E,
    space: Space,
    app: App,
    sha: string,
    eid: string,
    cache?: RequestInit['cache'],
  ) => Promise<Representation | null>
}

// Where an app's uploaded bytes live: the prefix its row was born with
// (@yaks/blob/blob-prefix `blobPrefix`), which no rename moves and erasing the
// app empties only after a person confirms permanent erasure (erase.ts
// `emptied`). Deleting an upload's content row keeps its bytes available for
// restoration.
export let blobKey = (space: Space, app: App, sha: string): string =>
  blobPrefix(space, app) + sha

export let uploadBlobs = (bucket: Bucket, space: Space, app: App): Blobs =>
  prefixed(r2Objects(bucket), blobPrefix(space, app), discard)

/** Kept bytes, the rows that name them, and where the app serves them. */
export type File = Filed & { url: string }

// A store as the write half reads it.
let reading =
  (graph: Pick<Meta, 'query'>, signal?: AbortSignal): Read => (said) =>
    graph.query(said as Line, signal ? { signal } : undefined)

/** A refusal of the door's (@yaks/api `Refusal`, with the door's `code` for
 * it), in the page's envelope as the gateway's own are:
 * `{error: {code, message}}` (@yaks/tracker/refused), with its status and
 * the wait it asks for. */
export let enveloped = async (answer: Response): Promise<Response> => {
  if (answer.ok || [302, 304, 416].includes(answer.status)) return answer
  if (!answer.headers.get('content-type')?.includes('json')) return answer
  let said: Refusal & { code?: string } = await answer.json()
  let out = Response.json({
    error: {
      code: said.code ?? 'refused',
      message: said.message ?? said.code,
      ...said.error ? { name: said.error } : {},
    },
  }, { status: answer.status })
  for (let name of ['retry-after', 'cache-control', 'vary', FILED]) {
    let value = answer.headers.get(name)
    if (value) out.headers.set(name, value)
  }
  return out
}

export let blobImageSource = (
  req: Request,
  env: UploadEnv,
  space: Space,
  app: App,
  path: string,
  token: string,
): ReturnType<typeof imageSource> =>
  imageSource(
    req,
    path,
    token,
    app.eid,
    signing(env),
    (sha) => blobBytes(env, app, blobPrefix(space, app), sha),
  )

/** What this deploy's picture links are signed with, or none without a key. */
export let signing = (env: UploadEnv): Signer | undefined =>
  env.SESSION_SECRET ? signer(env.SESSION_SECRET) : undefined

// An upload's use row, naming the pass it came with (@yaks/member/pass-links).
let passed = (bundles: Bundle[], pass: string) =>
  bundles.map((b) =>
    b.attachment ? { ...b, attachment: { ...b.attachment as Comp, pass } } : b
  )

/** An app's uploads, over one host. */
export type AppUploads<E> = {
  acceptsOf(env: E, space: Space, app: App): Promise<Accepts | undefined>
  keptAt(env: E, space: Space, app: App): Upload
  uploadOf(
    env: E,
    space: Space,
    app: App,
    accepts?: Accepts,
  ): Promise<Upload>
  filed(
    env: E,
    space: Space,
    app: App,
    graph: Pick<Meta, 'query'>,
    bytes: Put,
    mime: string,
    name: UploadName,
    accepts?: Accepts,
    limits?: Pick<Upload, 'limit' | 'expected'>,
  ): Promise<File>
  belowFloor(
    env: E,
    space: Space,
    app: App,
    who: Pick<Who, 'person' | 'role'>,
  ): Promise<Denied | undefined>
  uploaded(
    env: E,
    space: Space,
    app: App,
    graph: Meta,
    bytes: Put,
    o: {
      mime: string
      name: UploadName
      source?: string
      accepts?: Accepts
      limits?: Pick<Upload, 'limit' | 'expected'>
      protect?: (rows: Bundle[], sha: string, size: number) => Bundle[]
    },
  ): Promise<File>
  servedTo(
    env: E,
    space: Space,
    app: App,
    graph: Pick<Meta, 'query'>,
    sha: string,
    eid: string,
    cache?: RequestInit['cache'],
  ): Promise<Representation | null>
  blobDoor(
    req: Request,
    env: E,
    space: Space,
    app: App,
    store: Door,
    path: string,
    as: {
      reader: Record<string, string>
      writer: () => Promise<Record<string, string>>
      owner?: string | null
      pass?: string | null
    },
  ): Promise<Response>
}

export let appUploads = <E extends UploadEnv>(
  host: UploadHost<E>,
): AppUploads<E> => {
  /** What the app takes as a blob, from the release serving it. */
  let acceptsOf = async (env: E, space: Space, app: App) =>
    (await host.declarationOf(env, space, app)).vocab.blob as
      | Accepts
      | undefined

  /** Where the app's uploads are kept: its prefix in the bucket, counted as
   * every trip to it is (@yaks/platform/bucket), in its own scope and words, held to
   * the room its space has. The bucket takes whatever Cloudflare lets through,
   * so it sets no limit of its own. */
  let keptAt = (env: E, space: Space, app: App): Upload => {
    let prefix = blobPrefix(space, app)
    return {
      store: uploadBlobs(env.BLOBS, space, app),
      scope: app.eid,
      limit: Infinity,
      // Bytes the app already holds count nothing (the host says what room is left).
      room: (sha, bytes) =>
        host.room(env, space, [{ key: prefix + sha, bytes }]),
      naming: uploads,
    }
  }

  /** {@link keptAt}, and what the app takes: `accepts`, else its release's. */
  let uploadOf = async (
    env: E,
    space: Space,
    app: App,
    accepts?: Accepts,
  ): Promise<Upload> => ({
    ...keptAt(env, space, app),
    accepts: accepts ?? await acceptsOf(env, space, app),
  })

  /**
   * Bytes into the app's bucket, and the rows that name them there — the
   * write half of an upload, without a request anywhere in it, because bytes
   * arrive by other doors too (mail-arrivals.ts: a letter's attachments). Bytes the app
   * does not take (`accepts`), or a space with no room, throw @yaks/blob/upload
   * `Untaken` before any are kept. The caller applies the bundles, as whoever
   * it decided is writing.
   */
  let filed = async (
    env: E,
    space: Space,
    app: App,
    graph: Pick<Meta, 'query'>,
    bytes: Put,
    mime: string,
    name: UploadName,
    accepts?: Accepts,
    limits?: Pick<Upload, 'limit' | 'expected'>,
  ): Promise<File> => {
    let file = await kept(
      reading(graph),
      { ...await uploadOf(env, space, app, accepts), ...limits },
      bytes,
      mime,
      name,
    )
    return { ...file, url: `/${app.slug}/api/blob/${file.path}` }
  }

  /** Whether `who` is below the app's upload floor (app-authority.ts
   * `uploadFloor`): the refusal they are given before any bytes are kept, as the
   * store's guard holds the rows that name them, or nothing. */
  let belowFloor = async (
    env: E,
    space: Space,
    app: App,
    who: Pick<Who, 'person' | 'role'>,
  ) => {
    let need = uploadFloor((await host.declarationOf(env, space, app)).vocab)
    return need && !stands(who.person, who.role, need)
      ? new Denied(who.person, app.eid, need, 'write', 'attachment')
      : undefined
  }

  /**
   * One whole upload, as whoever `graph` writes as: the bytes kept and the rows
   * that name them applied, so the app's rules (extraction among them) run on
   * it. What the connector's library tools do with a document they fetched or
   * were handed (connector-tools.ts). Bytes the app does not take, or a space
   * with no room, throw `Untaken`; a store's refusal of the rows throws as it
   * answered. A write the store's log keeps (`Pending`) lands when the app
   * recovers, so it is no failure here. `source` is the web address the file
   * came from.
   */
  let uploaded = async (
    env: E,
    space: Space,
    app: App,
    graph: Meta,
    bytes: Put,
    o: {
      mime: string
      name: UploadName
      source?: string
      accepts?: Accepts
      limits?: Pick<Upload, 'limit' | 'expected'>
      protect?: (rows: Bundle[], sha: string, size: number) => Bundle[]
    },
  ): Promise<File> => {
    let file = await filed(
      env,
      space,
      app,
      graph,
      bytes,
      o.mime,
      o.name,
      o.accepts,
      o.limits,
    )
    if (o.source) {
      file.bundles = file.bundles.map((b) =>
        b.attachment
          ? { ...b, attachment: { ...b.attachment as Comp, source: o.source } }
          : b
      )
    }
    if (o.protect) file.bundles = o.protect(file.bundles, file.sha, file.bytes)
    try {
      await graph.apply(file.bundles, KERNEL)
    } catch (e) {
      // Kept by the store's write log (@yaks/api/log): the bytes are stored and their
      // row lands when the app recovers, so the upload is not told it failed.
      if (!(e instanceof Pending)) throw e
    }
    return file
  }

  /** The representation `eid` where a row says it, which is the store's to
   * answer (@yaks/blob/uploads `servableUploads`). For an app anyone may read,
   * Files keeps a yes proven as a stranger (@yaks/serving/upload-permission
   * `servedAs`), so a burst of image reads is not a burst of store reads; a no
   * from it, and every read of a private or sandboxed app's, is asked here as
   * the reader. A store that could not say through its retries throws. */
  let servedTo = async (
    env: E,
    space: Space,
    app: App,
    graph: Pick<Meta, 'query'>,
    sha: string,
    eid: string,
    cache?: RequestInit['cache'],
  ) => {
    let read = () =>
      readUpload(
        async (signal) =>
          (await servableUploads(reading(graph, signal), app.eid, [
            { sha, eid },
          ]))[0],
        env.CLOCK,
      )
    return app.branch == null && !sandboxed(app) &&
        (mode(app.access) == 'public' || mode(app.access) == 'open')
      ? await host.servable(env, space, app, sha, eid, cache) ??
        await read()
      : await read()
  }
  /**
   * A page's file door, `./api/blob` (@yaks/blob/routes), once the gateway has
   * asked who may read and write: its rows read as `reader` and written as
   * `writer`, which is asked only when there are rows to write. `path` is the
   * request's own below the app's `./api`, so the door answers where the page
   * asked it, whatever mount that came through.
   */
  let blobDoor = async (
    req: Request,
    env: E,
    space: Space,
    app: App,
    store: Door,
    path: string,
    as: {
      reader: Record<string, string>
      writer: () => Promise<Record<string, string>>
      owner?: string | null
      /** The pass the upload came with, which its use row names. */
      pass?: string | null
    },
  ) => {
    let url = new URL(req.url)
    let at = `${url.pathname.slice(0, url.pathname.length - path.length)}/blob/`
    let reader = metaOf(store, as.reader)
    let writing = req.method == 'POST' || req.method == 'PUT'
    let { store: artifacts, ...taken } = keptAt(env, space, app)
    let prefix = blobPrefix(space, app)
    let objects = r2Objects(env.BLOBS)
    let door = routes({
      artifacts,
      graph: {
        read: (said) =>
          readUpload(
            async (signal) => await reading(reader, signal)(said as Line),
            env.CLOCK,
          ),
        // Who may write was asked at the gateway (apps.ts: the app's access and
        // its upload floor), and the store's guard holds the rows themselves,
        // so a check has nothing left to ask before the bytes are kept. A read
        // writes only the platform's own record of how it serves the bytes (a
        // `representation`), which is the platform's, not the reader's: a
        // reader whose role or pass scopes their reads would never see it
        // answered back.
        apply: async (bundles, o) =>
          o.check
            ? bundles
            : writing
            ? await metaOf(store, await as.writer()).apply(
              as.pass ? passed(bundles, as.pass) : bundles,
              KERNEL,
            )
            : await metaOf(store).apply(bundles, KERNEL),
      },
    }, {
      ...taken,
      // Only an upload is held to what the app takes.
      accepts: writing ? await acceptsOf(env, space, app) : undefined,
      at,
      finish: finishUpload(reading(reader), as.owner ?? null),
      parts: {
        objects,
        bucket: env.BLOBS,
        prefix,
        ledger: uploadPrefix(prefix),
      },
      served: (sha, eid) =>
        servedTo(env, space, app, reader, sha, eid, req.cache),
      bytes: (seek, sha) =>
        blobBytes(
          env,
          app,
          prefix,
          sha,
          seek.headers.get('range'),
          seek.method,
        ),
      slice: portraitSlice,
      variant: imageVariant(
        app.eid,
        at,
        env.IMAGES,
        signing(env),
        undefined,
        videoPoster(
          objects,
          prefix,
          env.MEDIA,
          env.IMAGES,
          queuePoster(env.POSTERS),
          outside(env.CLOCK),
        ),
        { store: objects, prefix },
        outside(env.CLOCK),
      ),
      unavailable: busyImage(overloaded),
      missing: (request, error, answer) => {
        let tags = { space: space.slug, app: app.slug, request: '/api/blob/*' }
        let filed = reportFault(error, tags, {
          fault: `blob:missing:${app.eid}:${error.sha}`,
        })
        let reply = imagePlaceholder(request, error.mime) ?? answer
        reply.headers.set('cache-control', 'private, no-store')
        reply.headers.set('vary', 'sec-fetch-dest')
        if (filed) reply.headers.set(FILED, '1')
        return reply
      },
      tags: { space: space.slug, app: app.slug },
      keep: background,
    })
    let route = door.find((r) => routed(r, req.method, url.pathname))
    return route
      ? await enveloped(await route.handle(req))
      : json(404, 'no_such_file')
  }

  return {
    acceptsOf,
    keptAt,
    uploadOf,
    filed,
    belowFloor,
    uploaded,
    servedTo,
    blobDoor,
  }
}
