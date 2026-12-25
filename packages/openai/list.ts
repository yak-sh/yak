// The credential's own model listing; OpenAI gives names, Codex also windows.
import { system } from '@yaks/fp'
import { type Listed, ModelError } from '@yaks/model'
import { asking, type Observe, reached } from '@yaks/model/asking'
import { CODEX, type Credential } from './credential.ts'
import { backoff, transient } from './retry.ts'

export type ListingOptions = {
  retries?: number
  pause?: (ms: number) => Promise<void>
  /** hears how the endpoint fares (@yaks/model `Lent.observe`) */
  observe?: Observe
  /** the service the endpoint is counted as */
  service?: string
}

// Unlike the exponential delay's cap, Retry-After is a lower bound, even
// when the provider asks for more than a minute. Both header forms are valid.
let retryAfter = (headers: Headers): number => {
  let value = headers.get('retry-after')?.trim()
  if (!value) return 0
  let ms = /^\d+(\.\d+)?$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : 0
}

let request = (
  url: URL,
  init: RequestInit,
  fetcher: typeof fetch,
  opts: ListingOptions,
  service: string,
): Promise<Response> =>
  asking(
    {
      service,
      name: 'models',
      replay: { kind: 'read' },
      attempts: (opts.retries ?? 2) + 1,
      retryDelay: ({ error }, sent) =>
        Math.max(backoff(sent - 1), (error as ModelError).retry?.after ?? 0),
    },
    async (signal) => {
      let response = await reached(
        fetcher,
        url,
        { ...init, signal },
        'Model listing transport failed',
      )
      if (response.ok || response.status == 401) return response

      // Consume error responses before retrying, releasing the connection. Use
      // the Responses transport's capacity/quota classification, but never put
      // the provider's possibly credential-bearing error body in the exception.
      let body = await response.text().catch(() => '')
      let code: string | undefined
      try {
        let error = JSON.parse(body)?.error
        if (typeof error?.code == 'string') code = error.code
        else if (typeof error?.type == 'string') code = error.type
      } catch { /* A gateway may return HTML rather than a provider error. */ }
      let { status } = response, kind = `http_${status}`
      let passes = transient({ kind, status, code }) || status == 408 ||
        status == 409
      throw new ModelError(
        kind,
        `Model listing says ${status}`,
        passes ? { after: retryAfter(response.headers) } : undefined,
      )
    },
    {
      observe: opts.observe,
      clock: opts.pause && { ...system, pause: opts.pause },
    },
  )

export let listing = async (
  cred: Credential,
  fetcher: typeof fetch = fetch,
  refresh?: (stale: Credential) => Credential | Promise<Credential>,
  headers: Record<string, string> = {},
  opts: ListingOptions = {},
): Promise<Listed[]> => {
  let url = new URL(cred.base.replace(/\/$/, '') + '/models')
  if (cred.base == CODEX) url.searchParams.set('client_version', '0.157.1')
  let res = await request(
    url,
    {
      headers: {
        ...headers,
        ...cred.token ? { authorization: `Bearer ${cred.token}` } : {},
        ...cred.account ? { 'chatgpt-account-id': cred.account } : {},
      },
    },
    fetcher,
    opts,
    opts.service ?? (cred.base == CODEX ? 'codex' : 'openai'),
  )
  if (res.status == 401 && cred.base == CODEX && refresh) {
    await res.body?.cancel()
    return listing(await refresh(cred), fetcher, undefined, headers, opts)
  }
  if (!res.ok) {
    await res.body?.cancel()
    throw new ModelError(
      `http_${res.status}`,
      `Model listing says ${res.status}`,
    )
  }
  let body: {
    data?: { id: string; context_length?: number }[]
    models?: { slug: string; context_window?: number }[]
  } = await res.json()
  return body.models?.map((m) => ({
    name: m.slug,
    ...m.context_window ? { context: m.context_window } : {},
  })) ??
    (body.data ?? []).map((m) => ({
      name: m.id,
      ...m.context_length ? { context: m.context_length } : {},
    }))
}
