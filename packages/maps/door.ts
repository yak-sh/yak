// A host's map door (./tiles.ts): `/maps/` on its apex serves the
// tiles, TileJSON and label fonts of the provider every app's maps are drawn
// from, out of the MAPS bucket, kept in the zone's cache. The apex is the
// host's own, so the Cache API keeps answers there (docs.protomaps.com/deploy/cloudflare).
import { serve } from './tiles.ts'
import { TILES_DEFAULT } from './providers.ts'
import { background, caught } from '@yaks/workerd/defects'

/** Where the door is mounted on the apex. */
export let MAPS: string = '/maps'

export let mapsDoor = async (
  req: Request,
  env: { MAPS?: Parameters<typeof serve>[2]['bucket'] },
): Promise<Response> => {
  if (!env.MAPS) {
    caught(new Error('maps: the MAPS bucket is not bound'), { request: 'maps' })
    return new Response('Maps are unavailable on yaks.app.\n', { status: 503 })
  }
  let url = new URL(req.url)
  return await serve(req, url.pathname.slice(MAPS.length), {
    provider: TILES_DEFAULT,
    bucket: env.MAPS,
    base: `${url.origin}${MAPS}`,
    cache: (globalThis.caches as { default?: Cache } | undefined)?.default,
    retain: (work) =>
      background(
        work.then(() => {}, (e) => caught(e, { request: 'maps cache' })),
      ),
  })
}
