// The effects that draw a released app's icon, where it brings none, and its
// splash images (./splash.ts), when a release, the app's colours or its
// generated icon change. Both are kept beside the app's files. Never drawn on a
// request: a page names a set only once it is recorded on the app.
import type { Handlers } from '@yaks/effects'
import type { Directory, OnOffer } from '@yaks/platform/directory-client'
import { prefixOf } from '@yaks/blob/file-root'
import { r2RawObjects } from '@yaks/platform/bucket'
import { MANIFEST } from '@yaks/platform/routes'
import { drawn, pictured } from '@yaks/model/raster'
import {
  drawIcon,
  ensureIcon,
  generatedIconKey,
  ICON_PNG,
} from '@yaks/model/app-icon'
import { singleFlight } from '@yaks/fp'
import { caught, defect } from '@yaks/workerd/defects'
import { fileBytes } from './file-reads.ts'
import { hasInstallArtwork, type IconEnv } from './installed-icons.ts'
import { ensureSplash, pageSheets, palette } from './splash.ts'

/** What drawing an app's artwork takes of the host's bindings. */
export type ArtworkEnv = IconEnv

/** What the drawing effects take of the store that runs them. */
export type ArtworkHost = {
  env: ArtworkEnv
  dir: Pick<Directory, 'appAt'>
  /** the store the work belongs to, within which one app is drawn once */
  scope: () => object
  now: () => number
  /** the model that draws an icon, and the name it is asked by */
  artist: () => Promise<{ model: Parameters<typeof drawIcon>[0]; name: string }>
}

/** Whether an app has a release people can open. */
export let released = ({ app, space }: OnOffer): boolean =>
  (app.version ?? 0) > 0 && !app.trashed && !space.trashed

/** The effect that draws an icon for a released app that has none. */
export let drawingIcons = (
  { env, dir, scope, now, artist }: ArtworkHost,
): Handlers => {
  if (!env.RASTER || !env.BLOBS) return {}
  let raw = r2RawObjects(env.BLOBS)
  // One drawing at a time for each app, within this object; its own group,
  // so an app's icon and splash never join each other's.
  let drawing = singleFlight(scope), icons = {}
  return {
    app_icon_draw: async ({ entity }, _tx, write, attempt) => {
      let record = async () =>
        await write([{
          entity,
          app_icon: { drawn: new Date(now()).toISOString() },
        }])
      let work = () =>
        ensureIcon({
          live: async () => {
            let at = await dir.appAt(entity.eid)
            return at && released(at) ? at : null
          },
          authored: (at) => hasInstallArtwork(env, at.space, at.app),
          has: raw.has,
          draw: async (app) => {
            let { model, name } = await artist()
            return drawIcon(
              model,
              name,
              app,
              (svg) => drawn(env, svg, entity.eid, caught),
            )
          },
          put: raw.put,
          record: () => attempt?.retry ? attempt.retry(record) : record(),
        })
      await drawing(icons, entity.eid, work)
    },
  }
}

// The most of a page's sheets read, and of each one's bytes.
let SHEETS = 48
let LARGEST = 512 * 1024

/** What an app's set is drawn from: the icon its home screen wears, and its
 * background as its owner, its manifest or its start page's sheets say. */
let inputs = async (
  env: ArtworkEnv,
  raw: ReturnType<typeof r2RawObjects>,
  { space, app }: OnOffer,
) => {
  let file = async (path: string) => {
    let r = await fileBytes(
      env,
      app.eid,
      prefixOf(space, app),
      path,
      app.source ?? '',
    )
    if (r.status >= 500) throw new Error(`App file read ${path}: ${r.status}`)
    if (!r.ok) {
      await r.body?.cancel()
      return null
    }
    return r
  }
  let text = async (path: string) => {
    let r = await file(path)
    if (!r) return null
    let body = new Uint8Array(await r.arrayBuffer())
    return body.length > LARGEST ? null : new TextDecoder().decode(body)
  }
  let own = await file(`/${ICON_PNG}`)
  let icon = own?.headers.get('content-type') == 'image/png'
    ? new Uint8Array(await own.arrayBuffer())
    : (await own?.body?.cancel(), null)
  icon ??= app.generatedIcon
    ? await raw.read(generatedIconKey(space, app))
    : null
  icon ??= new Uint8Array(
    await (await env.ASSETS.fetch(
      new Request('https://assets.invalid/connector-512.png'),
    ))
      .arrayBuffer(),
  )
  let manifest = null
  try {
    manifest = JSON.parse(await text(`/${MANIFEST}`) ?? 'null')
  } catch { /* a manifest that is not JSON says no colour */ }
  let page = await text('/index.html')
  let sheets: string[] = []
  for (let sheet of pageSheets(page ?? '').slice(0, SHEETS)) {
    let at = 'href' in sheet
      ? new URL(sheet.href, 'https://app.invalid/')
      : null
    sheets.push(
      'text' in sheet
        ? sheet.text
        : at?.origin == 'https://app.invalid'
        ? await text(decodeURIComponent(at.pathname)) ?? ''
        : '',
    )
  }
  return {
    icon,
    palette: palette({
      theme: app.theme?.backgroundColor,
      manifest: manifest && typeof manifest == 'object' ? manifest : null,
      sheets,
    }),
  }
}

// Each app's set is drawn one image at a time (@yaks/serving/splash
// `ensureSplash`), so the directory's pool, which bounds how many runs go at
// once, bounds how many drawings do: sixteen apps drawing six images each held
// the directory's connections, and its own requests waited behind them for up
// to a minute.
export let drawingSplashes = (
  { env, dir, scope }: Pick<ArtworkHost, 'env' | 'dir' | 'scope'>,
): Handlers => {
  if (!env.RASTER || !env.BLOBS) return {}
  let raw = r2RawObjects(env.BLOBS)
  // One drawing at a time for each app, within this object; its own group,
  // so an app's icon and splash never join each other's.
  let drawing = singleFlight(scope), splashes = {}
  return {
    app_splash_draw: async ({ entity }, _tx, write, attempt) => {
      let record = (drawn: { key: string; dark: boolean }) => async () =>
        await write([{ entity, app_splash: drawn }])
      let work = () =>
        ensureSplash({
          live: async () => {
            let at = await dir.appAt(entity.eid)
            return at && released(at) ? at : null
          },
          inputs: (at) => inputs(env, raw, at),
          has: raw.has,
          draw: (svg, width, height) => pictured(env, svg, width, height),
          put: raw.put,
          record: (drawn) =>
            attempt?.retry ? attempt.retry(record(drawn)) : record(drawn)(),
          list: raw.list,
          delete: raw.delete,
        }).catch(
          // A run has no caller whose input could be refused, so a refusal
          // here is a failure too, and filed like one.
          (e) => {
            defect(e, { request: 'app splash', app: entity.eid })
            throw e
          },
        )
      await drawing(splashes, entity.eid, work)
    },
  }
}
