// A Cloud Storage object, replaced atomically without a shared temporary file.
import type { Ports } from './mod.ts'

type Copy = Pick<Ports, 'read' | 'keep'>

/** A private Cloud Storage copy, using the runtime's service identity. */
export let objectCopy = (
  bucket: string,
  object: string,
  send = fetch,
): Copy => {
  let base = `https://storage.googleapis.com`
  let path = `/storage/v1/b/${encodeURIComponent(bucket)}/o`
  let name = encodeURIComponent(object)
  let request = async (url: string, init?: RequestInit): Promise<Response> => {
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
  return {
    read: async () => {
      let r = await request(`${base}${path}/${name}?alt=media`)
      if (r.ok) return await r.json()
      await r.body?.cancel()
      if (r.status != 404) {
        throw new Error(`redirect: reading the copy answered ${r.status}`)
      }
    },
    keep: async (names) => {
      let r = await request(
        `${base}/upload${path}?uploadType=media&name=${name}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(names),
        },
      )
      await r.body?.cancel()
      if (!r.ok) {
        throw new Error(`redirect: saving the copy answered ${r.status}`)
      }
    },
  }
}
