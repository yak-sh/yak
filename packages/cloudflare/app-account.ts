import { type Account, accountUrl, resent } from './api.ts'

/** The private binding of the Worker that holds an account's credential. */
export type AppAccountRelay = {
  appAccount: (request: Request) => Promise<Response>
}

let origin = 'https://app-account.invalid'

let authorized = (headers: HeadersInit | undefined, token: string) => {
  let sent = new Headers(headers)
  sent.set('authorization', `Bearer ${token}`)
  return sent
}

/** Ask for an app's script or resource. A host with a local token calls
 * Cloudflare itself. A host without it asks the account's private relay.
 * Retries stay on the calling side so each upload has a fresh body, and so
 * does the signal: Workers RPC refuses to serialize a Request that carries
 * one, and {@link resent} stops waiting on it by itself. */
export let appAccount = (
  account: Account,
  token: string | undefined,
  relay: AppAccountRelay | undefined,
  path: string,
  init: RequestInit,
  wait?: (ms: number) => Promise<void>,
): Promise<Response> => {
  if (token) {
    return resent(
      accountUrl(account, path),
      {
        ...init,
        headers: authorized(init.headers, token),
      },
      {},
      wait,
    )
  }
  if (!relay) throw Error('Cloudflare app account credential is unavailable')
  return resent(origin + path, init, {
    fetch: (url, options) =>
      relay.appAccount(new Request(url, { ...options, signal: undefined })),
  }, wait)
}

let refused = (message: string, status: number) =>
  Response.json({ success: false, errors: [{ message }] }, { status })

/** Lend only the app account API, using the serving kernel's account and
 * namespace. The relay accepts no destination host or caller credential. */
export let relayAppAccount = async (
  account: Account,
  token: string | undefined,
  namespace: string,
  request: Request,
  go: typeof fetch = fetch,
): Promise<Response> => {
  let url = new URL(request.url)
  let roots = [
    `/workers/dispatch/namespaces/${namespace}/scripts`,
    '/d1/database',
    '/r2/buckets',
    '/vectorize/v2/indexes',
  ]
  if (
    url.origin != origin ||
    !['GET', 'POST', 'PUT', 'DELETE'].includes(request.method) ||
    !roots.some((root) =>
      url.pathname == root || url.pathname.startsWith(root + '/')
    )
  ) return refused('This is not an app account operation', 403)
  if (!token) {
    return refused('Cloudflare app account credential is unavailable', 403)
  }

  let headers = authorized(undefined, token)
  let content = request.headers.get('content-type')
  if (content) headers.set('content-type', content)
  let response = await go(
    new Request(
      accountUrl(account, url.pathname + url.search),
      {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual',
      },
    ),
  )
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel()
    return refused('The Cloudflare app account API redirected its request', 502)
  }
  let kept = new Headers()
  for (let name of ['content-type', 'retry-after']) {
    let value = response.headers.get(name)
    if (value) kept.set(name, value)
  }
  let body = response.ok || !response.body
    ? response.body
    : (await response.text()).replaceAll(token, '[redacted]')
  return new Response(body, { status: response.status, headers: kept })
}
