// Calling a Google API through a person's connection, and what a refusal means:
// the connection's, the caller's, or an API the host's own Google Cloud
// project has not enabled.
import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { call, type Ctx } from './connections.ts'
import { watched } from './integrations.ts'

/** The API Google says the host's project has not enabled, from its
 * error's `ErrorInfo` (`SERVICE_DISABLED`): its service, its title, and where
 * it is enabled. */
export let disabledApi = (
  body: Record<string, unknown>,
): { service: string; title: string; enable: string } | undefined => {
  let details = ((body.error as Record<string, unknown> | undefined)?.details ??
    []) as { reason?: string; metadata?: Record<string, string> }[]
  let info = details.find((d) => d.reason == 'SERVICE_DISABLED')?.metadata
  if (!info?.service) return undefined
  return {
    service: info.service,
    title: info.serviceTitle || info.service,
    enable: info.activationUrl ||
      `https://console.developers.google.com/apis/api/${info.service}/overview`,
  }
}

/** Ask Google through a connection; a refusal it gives is said in its words. */
export let askGoogle = async (
  c: Ctx,
  connection: Bundle,
  url: string,
  init: RequestInit = {},
): Promise<Record<string, unknown>> => {
  let res = await call(
    c,
    connection.entity.eid,
    new Request(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...init.headers },
    }),
  )
  let body = await res.json().catch(() => ({})) as Record<string, unknown>
  if (res.ok) return body
  let said = `Google refused: ${
    String(
      (body.error as Record<string, unknown> | undefined)?.message ??
        res.statusText,
    )
  }`
  // An API the host's Google project has not enabled is the host's to fix, and
  // the caller hears that their connection is not the cause.
  let off = disabledApi(body)
  if (off) {
    c.report?.(new Error(said))
    let host = c.redirect ? new URL(c.redirect).host : 'this server'
    throw refuse(
      'unavailable',
      `${off.title} is not enabled in ${host}'s Google Cloud project, so ` +
        'Google refuses every call to it; the connection itself is fine. ' +
        `${host}'s owner enables it at ${off.enable}`,
    )
  }
  // Google failing is the host's to see; Google refusing what was asked is the
  // caller's to hear.
  if (res.status >= 500) {
    throw Object.assign(
      new Error(said),
      watched(c.observed, url) ? { counted: true } : {},
    )
  }
  throw refuse(
    res.status == 401 || res.status == 403 ? 'connection' : 'rejected',
    said,
  )
}
