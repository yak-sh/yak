// Expose Cloudflare's coarse location on the outgoing navigation response,
// after the shared page has been read. The browser reads its own response.
import { CHECK } from '@yaks/browser/checking'
import { opens } from '@yaks/platform/answers'

type Location = { country?: string | null; continent?: string | null }

let locationOf = (req: Request): Location => {
  let forced = req.headers.get('x-yak-test-location')
  if (forced && new URL(req.url).searchParams.get('utm_source') == CHECK) {
    let match = /^([A-Z]{2})?-([A-Z]{2})?$/.exec(forced)
    if (match) return { country: match[1], continent: match[2] }
  }
  return (req as Request & { cf?: Location }).cf ?? {}
}

/** Attach the navigation's country and continent without varying the shared page. */
export let visitorLocation = (req: Request, res: Response): Response => {
  if (!opens(res)) return res
  let { country, continent } = locationOf(req)
  let cc = country && country != 'XX' && /^[A-Z]{2}$/.test(country)
    ? country
    : ''
  let area = continent && /^(AF|AN|AS|EU|NA|OC|SA)$/.test(continent)
    ? continent
    : ''
  let headers = new Headers(res.headers)
  // Include unknown on revalidation so an old location cannot survive it.
  headers.append('server-timing', `yak-location;desc="${cc}-${area}"`)
  if (!/\bno-store\b/i.test(headers.get('cache-control') ?? '')) {
    headers.set('cache-control', 'private, no-cache')
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}
