let FALLBACK = 'x-yak-site-fallback'
export let passSite = (): Response =>
  new Response(null, {
    status: 204,
    headers: { [FALLBACK]: '1', 'cache-control': 'private, no-store' },
  })

/** An old gateway can keep using Site while a new gateway prefers this one.
 * Compatibility requests keep just one cache entry, in the legacy Site. */
export let preferSite = <F extends { fetch(req: Request): Promise<Response> }>(
  site: F | undefined,
  legacy: F,
): F['fetch'] =>
  (async (req: Request) => {
    if (site && !req.headers.has('Cloudflare-Workers-Version-Overrides')) {
      let res = await site.fetch(req)
      if (!res.headers.has(FALLBACK)) return res
      await res.body?.cancel()
    }
    return legacy.fetch(req)
  }) as F['fetch']
