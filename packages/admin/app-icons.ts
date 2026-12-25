// Which released apps lack an icon or a splash, a page at a time, and a request
// to draw them (@yaks/serving/artwork-effects draws).
import type { Bucket } from '@yaks/blob'
import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Actor } from '@yaks/graph'
import { generatedIconKey, type IconPage } from '@yaks/model/app-icon'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Directory, OnOffer } from '@yaks/platform/directory-client'
import { type Admin, audit } from './action.ts'

export type IconBackfillEnv = {
  BLOBS: Bucket
  RASTER?: unknown
  CLOCK?: Clock
}

/** What the backfill takes of the host. */
export type IconBackfillHost = {
  /** whether an app brings artwork of its own */
  authored: (at: OnOffer) => Promise<boolean>
  /** whether an app has a release people can open */
  released: (at: OnOffer) => boolean
  /** a write to the platform directory */
  write: (
    mutation: { entities: Bundle[] },
    opts?: { actor?: Actor },
  ) => Promise<unknown>
}

/** Answer a page of released apps and their artwork; a POST asks for what is
 * missing to be drawn. */
export let appIcons = async (
  req: Request,
  env: IconBackfillEnv,
  dir: Pick<Directory, 'all' | 'apps' | 'owners' | 'space' | 'standing'>,
  who: Admin,
  { authored, released, write }: IconBackfillHost,
): Promise<Response> => {
  if (!['GET', 'POST'].includes(req.method)) {
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let params = new URL(req.url).searchParams
  let after = params.get('after') ?? ''
  let of = params.get('owner_of')
  let reference = of ? await dir.space(of) : null
  if (of && !reference) {
    return Response.json({ message: 'Unknown space' }, { status: 404 })
  }
  let spaces = reference
    ? [...(await dir.standing(await dir.owners(reference))).values()].flat()
    : await dir.all()
  let byId = new Map(spaces.map((space) => [space.eid, space]))
  let apps = (await dir.apps([...byId.values()])).flatMap((app) => {
    let space = byId.get(app.space)
    return space && app.eid > after && released({ app, space })
      ? [{ app, space }]
      : []
  }).sort((a, b) => a.app.eid.localeCompare(b.app.eid))
  let size = 16
  let raw = r2RawObjects(env.BLOBS)
  let page = await Promise.all(
    apps.slice(0, size).map(async (at) => {
      let { app, space } = at
      let icon: IconPage['apps'][number]['icon'] = await authored(at)
        ? 'authored'
        : app.generatedIcon && await raw.has(generatedIconKey(space, app))
        ? 'generated'
        : 'missing'
      let splash = !!app.splash
      return { eid: app.eid, space: space.slug, app: app.slug, icon, splash }
    }),
  )
  // An app drawn an icon is drawn its splash after it, so only an app whose
  // icon stands is asked for its splash here.
  let missing = page.filter((app) => app.icon == 'missing')
  let bare = page.filter((app) => app.icon != 'missing' && !app.splash)
  let queued = 0
  if (req.method == 'POST' && (missing.length || bare.length)) {
    if (!env.RASTER) {
      return Response.json({ message: 'Icon drawing is unavailable' }, {
        status: 503,
      })
    }
    await audit(write, who, {
      operation: 'app icon backfill',
      target: after || undefined,
    })
    let requested = new Date(env.CLOCK?.now() ?? Date.now()).toISOString()
    await write({
      entities: [
        ...missing.map(({ eid }) => ({
          entity: { eid },
          app_icon: { requested },
        })),
        ...bare.map(({ eid }) => ({
          entity: { eid },
          app_splash: { requested },
        })),
      ],
    })
    queued = missing.length + bare.length
  }
  return Response.json(
    {
      apps: page,
      next: apps.length > size ? page.at(-1)!.eid : null,
      queued,
    } satisfies IconPage,
    { headers: { 'cache-control': 'private, no-store' } },
  )
}
