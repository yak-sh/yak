// What the release an app serves holds: its files, its config, the addresses
// its pages link by, and the copy and partials they are filled from.
import { type FileEnv } from './file-reads.ts'
import { appCopy } from './page-copy.ts'
import { prefixOf } from '@yaks/blob/file-root'
import { mode, reads } from '@yaks/member'
import { r2RawObjects, releaseIndex } from '@yaks/platform/bucket'
import { type App, type Space } from '@yaks/platform/directory-types'
import * as fileRules from '@yaks/platform/file-rules'
import { type Assets } from '@yaks/platform/fingerprint'
import { sandboxed } from '@yaks/platform/installs'
import { assetsIn, servingIn } from '@yaks/platform/release-objects'
import { decodedPath } from '@yaks/platform/routes'
import { releaseId } from '@yaks/platform/versions'
import * as files from './file-reads.ts'
import * as fence from './files.ts'
import { type PageCopy } from './page-copy.ts'
import { type ReadPartial } from './partials.ts'
import { defect } from '@yaks/workerd/defects'

export let sharedFiles = (app: App): boolean =>
  reads(mode(app.access), null) && !sandboxed(app)

export let releaseAssets = (
  env: FileEnv,
  source: string | null | undefined,
): Promise<Assets> =>
  releaseId(source)
    ? assetsIn(
      r2RawObjects(env.BLOBS),
      source!,
      releaseIndex(env),
      env.RELEASE_VIEWS?.get(source!),
    )
    : Promise.resolve({})

// The config a release was made with, read from its index.
export let releaseServing = (
  env: FileEnv,
  source: string,
): Promise<fileRules.Serving> =>
  servingIn(
    r2RawObjects(env.BLOBS),
    source,
    releaseIndex(env),
    env.RELEASE_VIEWS?.get(source),
  )

export let pageLinksAt = async (
  env: FileEnv,
  app: Pick<App, 'source'>,
  mount: string,
  address: string,
  assets?: Assets,
): Promise<fence.PageHref> => {
  let [serving, files] = await Promise.all([
    app.source ? releaseServing(env, app.source) : {} as fileRules.Serving,
    assets ??
      (app.source
        ? assetsIn(
          r2RawObjects(env.BLOBS),
          app.source,
          releaseIndex(env),
          env.RELEASE_VIEWS?.get(app.source),
        )
        : {}),
  ])
  return fence.pageHrefs(
    address,
    mount,
    serving.assets,
    (name) => Object.hasOwn(files, name),
  )
}

/** What an app's release says of the paths its worker is asked about
 * (@yaks/serving/files `workerFirst`): read only for an app with a worker,
 * from the index its release's files are read by. */
export let declaredOf = async (
  env: FileEnv,
  app: App,
): Promise<fileRules.Serving['assets'] | undefined> =>
  app.worker !== '' && releaseId(app.source)
    ? (await releaseServing(env, app.source!)).assets
    : undefined

// Whether the app's files hold `path` — a file, or a folder to send it to —
// asked of the bucket without reading the bytes. The app's own 404.html is
// not a page at the address asked.
export let held = async (
  env: FileEnv,
  space: Space,
  app: App,
  path: string,
): Promise<boolean> => {
  let decoded = decodedPath(path)
  if (decoded == null || fileRules.inside(decoded)) return false
  let got = await files.fileBytes(
    env,
    app.eid,
    prefixOf(space, app),
    path,
    app.source ?? '',
    null,
    'HEAD',
  )
  await got.body?.cancel()
  return got.status != 404
}

// The copy an app's pages are filled from: the copy.json of the files it
// serves, its release's, or in a preview its draft's (page-copy.ts). One that
// could not be read is reported, and the page is served as written.
export let copyFor = (
  env: FileEnv,
  space: Space,
  app: App,
  req?: Request,
  at?: string,
): Promise<PageCopy | null> =>
  appCopy(
    (path) =>
      files.fileText(
        env,
        app.eid,
        prefixOf(space, app),
        app.source ?? '',
        path,
      ),
    files.ofRelease,
    prefixOf(space, app),
    req,
    at,
  ).catch(
    (e) => {
      defect(e, { request: 'page copy', space: space.slug, app: app.slug })
      return null
    },
  )

let partials = new Map<string, string | null>()

export let partialsFor = (
  env: FileEnv,
  space: Space,
  app: App,
): ReadPartial => {
  let prefix = prefixOf(space, app)
  return (path) =>
    files.ofRelease(
      partials,
      prefix,
      () => files.fileText(env, app.eid, prefix, app.source ?? '', path),
      `${prefix}/${path}`,
    ).catch((e) => {
      defect(e, { request: 'page partial', space: space.slug, app: app.slug })
      return null
    })
}
