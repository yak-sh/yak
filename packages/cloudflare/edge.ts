// What a zone's edge answered: its HTTP requests and firewall events, from
// Cloudflare's GraphQL analytics, which also sees a request answered before
// any Worker ran. A custom hostname's requests are rows of the zone that
// serves it (Cloudflare for SaaS), not of its own domain's zone. The data is
// sampled: a row says what happened, and a missing row proves nothing. The
// token holds Analytics Read on the zone.
import { type Analytics, ask, said } from './analytics.ts'

let DAY = 86_400_000

/** One request or firewall event, with the fields {@link edge} reads of it. A
 * firewall event has an `action`; a request has none. */
export type Row = {
  datetime: string
  clientRequestHttpMethodName?: string
  clientRequestHttpHost?: string
  clientRequestPath?: string
  edgeResponseStatus?: number
  originResponseStatus?: number
  cacheStatus?: string
  securityAction?: string
  securitySource?: string
  requestSource?: string
  userAgent?: string
  rayName?: string
  action?: string
  source?: string
  ruleId?: string
  description?: string
}

/** The rows to read: a window, narrowed by ray, host, path or `errors`
 * (requests answered 400 and over). */
export type Edge = {
  zone: string
  since: number
  until: number
  limit: number
  ray?: string
  host?: string
  path?: string
  errors?: boolean
}

/** One dataset's rows, newest first, the start of the window it was read
 * from, and whether the limit left some behind. */
export type Read = { since: number; rows: Row[]; more: boolean }

let SHARED = 'datetime clientRequestHttpMethodName clientRequestHttpHost ' +
  'clientRequestPath edgeResponseStatus userAgent rayName'

/** How far back each dataset reaches on the yaks.app zone, as its `settings`
 * node says (read 2026-12-22). One query spans at most 31 days. */
export let SETS = {
  requests: {
    name: 'httpRequestsAdaptive',
    type: 'ZoneHttpRequestsAdaptiveFilter_InputObject',
    kept: 90 * DAY,
    fields: `${SHARED} originResponseStatus cacheStatus securityAction ` +
      'securitySource requestSource',
  },
  firewall: {
    name: 'firewallEventsAdaptive',
    type: 'ZoneFirewallEventsAdaptiveFilter_InputObject',
    kept: 31 * DAY,
    fields: `${SHARED} action source ruleId description`,
  },
}

/** A zone's requests and firewall events for a window. A dataset that no
 * longer reaches the window is left out of the answer. */
export let edge = async (
  env: Analytics,
  q: Edge,
  now: number,
  go: typeof fetch = fetch,
  wait?: (ms: number) => Promise<void>,
): Promise<{ requests?: Read; firewall?: Read }> => {
  let read = async (key: keyof typeof SETS): Promise<Read | undefined> => {
    let set = SETS[key]
    // A minute inside what is kept, so the call does not age past it.
    let since = Math.max(q.since, q.until - 31 * DAY, now - set.kept + 60_000)
    if (since >= q.until) return
    let filter = {
      datetime_geq: new Date(since).toISOString(),
      datetime_leq: new Date(q.until).toISOString(),
      ...q.ray ? { rayName: q.ray } : {},
      ...q.host ? { clientRequestHttpHost: q.host } : {},
      ...q.path ? { clientRequestPath: q.path } : {},
      ...q.errors && key == 'requests' ? { edgeResponseStatus_geq: 400 } : {},
    }
    let data = said(
      await ask<{ viewer: { zones: { rows: Row[] }[] } }>(
        env,
        `query($zone: string, $filter: ${set.type}) { viewer { ` +
          `zones(filter: {zoneTag: $zone}) { rows: ${set.name}(` +
          `limit: ${q.limit + 1}, filter: $filter, ` +
          `orderBy: [datetime_DESC]) { ${set.fields} } } } }`,
        { zone: q.zone, filter },
        wait,
        go,
      ),
    )
    let zone = data?.viewer.zones[0]
    if (!zone) throw new Error(`analytics: no zone ${q.zone} for this token`)
    return {
      since,
      rows: zone.rows.slice(0, q.limit),
      more: zone.rows.length > q.limit,
    }
  }
  let [requests, firewall] = await Promise.all([
    read('requests'),
    read('firewall'),
  ])
  return { requests, firewall }
}
