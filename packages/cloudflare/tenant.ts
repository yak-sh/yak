// Provision an isolated Cloudflare account in a specific tenant unit, with
// the same idempotency key on retry.
import { replied, resent } from './api.ts'
import type { Access } from './zones.ts'

export type Tenant = Access & { unit: string }

let sent = async (t: Tenant, path: string, init: RequestInit = {}) =>
  await replied(
    await resent(
      `${t.api ?? 'https://api.cloudflare.com/client/v4'}${path}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${t.token}`,
          ...init.headers,
        },
      },
      { fetch: t.fetch, timeout: 10_000 },
    ),
  )

/** Create a standard account without ordering any paid subscriptions. */
export let provisionAccount = async (
  t: Tenant,
  name: string,
  key: string,
): Promise<string> => {
  let { result } = await sent(t, '/accounts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ name, type: 'standard', unit: { id: t.unit } }),
  })
  let id = (result as { id?: string } | null)?.id
  if (!id) throw new Error('cloudflare: account creation returned no id')
  return id
}
