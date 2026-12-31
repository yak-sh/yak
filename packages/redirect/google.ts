// Requests to Google's APIs as the service account this runs as, whose token
// Google's metadata server answers. No key is kept.

/** Send a request with the runtime's own identity. */
export type Send = (url: string, init?: RequestInit) => Promise<Response>

/** Requests as the runtime's service account. */
export let identified =
  (send: typeof fetch = fetch): Send => async (url, init) => {
    let auth = await send(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(5_000),
      },
    )
    if (!auth.ok) {
      await auth.body?.cancel()
      throw new Error(`redirect: service identity answered ${auth.status}`)
    }
    let { access_token } = await auth.json() as { access_token: string }
    let headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${access_token}`)
    return await send(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10_000),
    })
  }
