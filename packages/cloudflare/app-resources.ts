// Account operations for resources bound to Cloudflare app scripts.
import { sha256 } from '@yaks/graph/sha256'
import { refuse } from '@yaks/tools/arguments'
import { failure, passing } from './api.ts'
import {
  type AppAccount,
  appAccountCall,
  hasAppAccount,
  NAMESPACE,
} from './app-scripts.ts'

type Product = 'd1' | 'r2_bucket' | 'vectorize'
type Bound = { type: Product; name: string; resource: string; id: string }
type VectorSettings = { preset?: string; dimensions?: number; metric?: string }

export let SCOPES: string =
  'Account: Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Vectorize Edit'

let scopes: Record<Product, string> = {
  d1: 'D1 Edit',
  r2_bucket: 'R2 Edit (Workers R2 Storage Edit)',
  vectorize: 'Vectorize Edit',
}

// The suffix distinguishes names that lowercase or truncate to the same text.
// The readable part still puts this resource beside its app in the dashboard.
export let resourceName = (
  store: string,
  name: string,
  scope = NAMESPACE,
): Promise<string> => {
  // Production keeps its existing names; every other deployment has its own
  // scope even if a restored app has the same immutable store handle.
  let scoped = scope == NAMESPACE ? store : `${scope}\0${store}`
  let key = sha256(`${scoped}\0${name}`).slice(0, 10)
  let label = `${store}-${name}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 52).replace(/-+$/g, '')
  return Promise.resolve(`${label || 'app'}-${key}`)
}

let paths: Record<Product, string> = {
  d1: '/d1/database',
  r2_bucket: '/r2/buckets',
  vectorize: '/vectorize/v2/indexes',
}

let api = async (
  env: AppAccount,
  type: Product,
  method: string,
  path = '',
  body?: unknown,
): Promise<unknown> => {
  if (!hasAppAccount(env)) {
    throw new Error(`CF_WORKERS_TOKEN is missing; token scopes: ${SCOPES}`)
  }
  let r = await appAccountCall(env, paths[type] + path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (r.status == 404 && (method == 'GET' || method == 'DELETE')) {
    await r.body?.cancel()
    return null
  }
  let out = await r.json().catch(() => null) as {
    success?: boolean
    result?: unknown
    errors?: { code?: number; message?: string }[]
  } | null
  if (r.ok && out?.success) return out.result
  let why = out?.errors?.map((e) => e.message ?? '').join('; ') ||
    `HTTP ${r.status}`
  // Only error messages leave this seam, and even a reflected credential may
  // not become part of a deploy report or the platform's error log.
  if (env.CF_WORKERS_TOKEN) {
    why = why.replaceAll(env.CF_WORKERS_TOKEN, '[redacted]')
  }
  why = why.replace(/[\r\n]+/g, ' ')
  // A 500 can say "Internal authentication error" too: Cloudflare's own
  // failure, which no scope would mend.
  let denied = !passing(r.status) && ([401, 403].includes(r.status) ||
    /authenticat|authoriz|permission|access denied/i.test(why))
  throw failure(
    r.status,
    `cloudflare ${type}: ${why}` +
      (denied
        ? ` — CF_WORKERS_TOKEN needs ${scopes[type]}; token scopes: ${SCOPES}`
        : ''),
  )
}

export let found = async (env: AppAccount, b: Bound): Promise<string> => {
  if (b.type == 'd1') {
    let rows = await api(
      env,
      b.type,
      'GET',
      `?name=${encodeURIComponent(b.resource)}`,
    ) as { name: string; uuid: string }[] | null
    return rows?.find((r) => r.name == b.resource)?.uuid ?? ''
  }
  let row = await api(env, b.type, 'GET', `/${encodeURIComponent(b.resource)}`)
  return row ? b.resource : ''
}

export let made = async (
  env: AppAccount,
  b: Bound,
  want: VectorSettings,
): Promise<string> => {
  let config = want.preset
    ? { preset: want.preset }
    : { dimensions: want.dimensions, metric: want.metric }
  if (
    b.type == 'vectorize' && !want.preset && !(want.dimensions && want.metric)
  ) {
    throw refuse(
      'arguments',
      `vectorize.${b.name}: first creation needs dimensions and metric, or preset, ` +
        'on this vectorize entry in wrangler.jsonc',
    )
  }
  let out = await api(env, b.type, 'POST', '', {
    name: b.resource,
    ...(b.type == 'vectorize' ? { config } : {}),
  }) as { uuid?: string; name?: string }
  let id = b.type == 'd1' ? out?.uuid : out?.name
  if (!id) {
    throw new Error(`cloudflare ${b.type}: creation returned no resource id`)
  }
  return id
}

/** Preserve incomplete multipart uploads until the app removes them. */
export let keepBucket = async (
  env: AppAccount,
  resource: string,
): Promise<void> => {
  await api(
    env,
    'r2_bucket',
    'PUT',
    `/${encodeURIComponent(resource)}/lifecycle`,
    { rules: [] },
  )
}

// Re-reading the first page makes a retry independent of a cursor whose
// objects the previous attempt already deleted. The final bucket DELETE is
// Cloudflare's proof that no objects remain.
let emptyBucket = async (env: AppAccount, resource: string) => {
  let path = `/${encodeURIComponent(resource)}/objects`
  while (true) {
    let rows = await api(env, 'r2_bucket', 'GET', `${path}?per_page=1000`)
    if (rows === null) return
    if (!Array.isArray(rows) || rows.some((r) => typeof r?.key != 'string')) {
      throw new Error(
        `cloudflare r2_bucket: unreadable object list for ${resource}`,
      )
    }
    if (!rows.length) return
    for (let { key } of rows as { key: string }[]) {
      // fetch normalizes dot path segments before sending them. Refusing
      // preserves ownership instead of deleting a different object or route.
      if (key.split('/').some((s) => s == '.' || s == '..')) {
        throw new Error(
          `R2 ${resource}: remove object ${
            JSON.stringify(key)
          } through the R2 dashboard before app_delete; its dot path cannot be addressed by this API`,
        )
      }
      await api(
        env,
        'r2_bucket',
        'DELETE',
        `${path}/${key.split('/').map(encodeURIComponent).join('/')}`,
      )
    }
  }
}

// The directory record dies only after the remote delete succeeds. Retrying
// a partly finished app deletion is therefore safe, including an empty intent.
export let discard = async (env: AppAccount, b: Bound): Promise<void> => {
  let id = b.id || await found(env, b)
  if (!id) return
  if (b.type == 'r2_bucket') await emptyBucket(env, b.resource)
  await api(env, b.type, 'DELETE', `/${encodeURIComponent(id)}`)
}
