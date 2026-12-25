// Whether an app's rows still name an upload's bytes, asked of the app's store
// and kept a moment by the files cache, so a burst of image reads is not a
// burst of store reads. Misses from different isolates are collected by one
// child stack per store (`permissions`), where the host lends one.
import type { Representation } from '@yaks/blob'
import { servable } from '@yaks/blob/upload'
import {
  readUpload,
  SERVABLE,
  UPLOAD_PERMISSIONS,
  type UploadAddress,
  uploadAddress,
  uploadPermissions,
  uploads,
} from '@yaks/blob/uploads'
import {
  jittered,
  opaque,
  retried,
  unserved,
} from '@yaks/durable-object/resets'
import { system } from '@yaks/fp'
import type { Children } from '@yaks/host/children'
import type { Line } from '@yaks/query'
import { type Served, storeOf } from '@yaks/store/door'
import { answered, KERNEL, metaOf } from '@yaks/store/meta'
import type { Bound } from '@yaks/workerd/fetch'
import { elapsed, hop } from '@yaks/workerd/hops'
import { inFlight } from '@yaks/workerd/shared'
import {
  fetch as fileFetch,
  type FileEnv,
  fileResponse,
  no,
  trip,
} from './file-reads.ts'
import { SERVABILITY_AGE, servableAt } from './kept.ts'
import { STORE } from './release-file.ts'

/** What asking takes of the host besides its files: the app stores, and the
 * children that collect the asks, one per store. */
export type PermissionEnv = FileEnv & {
  STORE: Children
  UPLOAD_PERMISSIONS?: Children
}

export type StoreAt = { name: string; app: Served }

// Files' last positive answer can satisfy the same scoped read directly,
// including when the regional cache is slow. Keep its origin deadline:
// reading it out of the cache never renews the Store's permission.
let asking = {}
let heard = new Map<string, { rep: Representation; until: number }>()
let HEARD = 4096
let UNTIL = 'x-yak-servable-until'
let nowOf = (env: Pick<PermissionEnv, 'CLOCK'>) => (env.CLOCK ?? system).now()

/** An anonymous upload's representation under this app's withdrawal mark
 * and served declaration. Explicit fresh reads bypass both caches. */
export let servableOf = async (
  env: PermissionEnv,
  app: { eid: string; withdrawn?: string | null },
  store: StoreAt,
  sha: string,
  rep: string,
  cache?: RequestInit['cache'],
): Promise<Representation | null> => {
  let view = JSON.stringify([store.name, store.app.access, store.app.release])
  let url = servableAt(app.eid, sha, rep, app.withdrawn, view)
  let fresh = cache == 'no-store'
  let last = fresh ? undefined : heard.get(url)
  if (last && nowOf(env) < last.until) return last.rep
  if (!fresh) heard.delete(url)
  let ask = inFlight(asking, `${cache ?? ''} ${url}`, async () => {
    let said = await readUpload(
      (signal) => askedServable(env, url, store, signal, cache),
      env.CLOCK,
    )
    if (!fresh && said && nowOf(env) < said.until) {
      heard.set(url, said)
      for (let old of heard.keys()) {
        if (heard.size <= HEARD) break
        heard.delete(old)
      }
    }
    return said?.rep ?? null
  })
  hop('files')
  return await elapsed('files_wait', () => ask)
}

let askedServable = async (
  env: PermissionEnv,
  url: string,
  store: StoreAt,
  signal: AbortSignal,
  cache?: RequestInit['cache'],
): Promise<{ rep: Representation; until: number } | null> => {
  let r = await trip(
    env,
    new Request(url, {
      cache,
      signal,
      headers: { [STORE]: JSON.stringify(store) },
    }),
    (req) => fetch(req, env),
  )
  if (r.ok) {
    let until = Number(r.headers.get(UNTIL))
    // A fill may have waited on the store before it entered the Cache API.
    // Use the original deadline even if the cache still holds its response.
    if (until && until <= nowOf(env) && cache != 'no-store') {
      await r.body?.cancel()
      return await askedServable(env, url, store, signal, 'no-store')
    }
    return {
      rep: await r.json() as Representation,
      until,
    }
  }
  if (r.status == 404) {
    await r.body?.cancel()
    return null
  }
  throw await answered(r)
}

// Only a positive proof may be reused across callers. An anonymous miss
// still lets the gateway ask as its reader, whose standing may show more.
let SERVED = `public, max-age=${SERVABILITY_AGE}, must-revalidate`

let individual = (
  env: PermissionEnv,
  store: StoreAt,
  { sha, eid }: UploadAddress,
  signal?: AbortSignal,
) => {
  let { name, app } = store
  let door = storeOf(env.STORE, name, app, jittered(env.CLOCK))
  let path = SERVABLE + '?' + new URLSearchParams({ sha, rep: eid })
  return door.consume(
    path,
    async (answer) => {
      if (answer.status == 404) {
        await answer.body?.cancel()
        return await servable(
          (q) => metaOf(door).query(q as Line, { signal }),
          { scope: app.eid, naming: uploads },
          sha,
          eid,
        )
      }
      if (!answer.ok) throw await answered(answer)
      return await answer.json() as Representation | null
    },
    { signal },
    KERNEL,
  )
}

let batch = (
  env: PermissionEnv,
  { name, app }: StoreAt,
  asks: UploadAddress[],
) =>
  storeOf(env.STORE, name, app, jittered(env.CLOCK)).consume(
    UPLOAD_PERMISSIONS,
    async (answer) => {
      // During promotion a Store can still be serving the preceding version.
      if (answer.status == 404 || answer.status == 405) {
        await answer.body?.cancel()
        return await Promise.all(
          asks.map((ask) => individual(env, { name, app }, ask)),
        )
      }
      if (!answer.ok) throw await answered(answer)
      return await answer.json() as (Representation | null)[]
    },
    { method: 'POST', body: JSON.stringify(asks) },
    KERNEL,
    { replayable: true },
  )

/** The independently placed object collects misses from different isolates. */
export let permissions = (env: PermissionEnv): Bound => {
  let read = uploadPermissions(
    (at: StoreAt, asks) => batch(env, at, asks),
    env.CLOCK,
  )
  return {
    fetch: async (req) => {
      let { pathname, searchParams } = new URL(req.url)
      let store = told(req.headers.get(STORE))
      let address = {
        sha: searchParams.get('sha'),
        eid: searchParams.get('rep'),
      }
      if (
        pathname != UPLOAD_PERMISSIONS || req.method != 'GET' || !store ||
        !uploadAddress(address)
      ) {
        return no(400)
      }
      try {
        return Response.json(
          await read(req.headers.get(STORE)!, store, address),
        )
      } catch (error) {
        return unservedUpload(error)
      }
    },
  }
}

let permission = async (
  req: Request,
  env: PermissionEnv,
  store: StoreAt,
  address: UploadAddress,
) => {
  if (!env.UPLOAD_PERMISSIONS || req.cache == 'no-store') {
    return await individual(env, store, address, req.signal)
  }
  let query = new URLSearchParams({ sha: address.sha, rep: address.eid })
  let asked = new Request(
    `https://files.invalid${UPLOAD_PERMISSIONS}?${query}`,
    {
      headers: { [STORE]: JSON.stringify(store) },
      signal: req.signal,
    },
  )
  let collectors = env.UPLOAD_PERMISSIONS
  let answer = await retried(
    () => {
      asked.signal.throwIfAborted()
      return collectors.child('upload_permissions', store.name)
        .fetch(new Request(asked))
    },
    true,
    (error) => unserved(error) || opaque(error),
    jittered(env.CLOCK),
  )
  if (!answer.ok) throw await answered(answer)
  return await answer.json() as Representation | null
}

let serves = (req: Request, env: PermissionEnv, path: string) => {
  let match = /^\/servable\/([^/]+)\/([0-9a-f]{64})\/([0-9a-f]{64})$/.exec(path)
  let store = told(req.headers.get(STORE))
  if (!match || !store) return Promise.resolve(no(400))
  let [, app, sha, rep] = match
  if (app != store.app.eid) return Promise.resolve(no(400))
  return servedAs(
    () => permission(req, env, store, { sha, eid: rep }),
    nowOf(env),
  )
}

let unservedUpload = (error: unknown) => {
  let { name, message } = error instanceof Error
    ? error
    : new Error(String(error))
  return no(503, { error: name, message })
}

/** Files' answer to whether bytes are served, given the store's: a yes the
 * cache may keep, a no or a failure it may not. */
export let servedAs = async (
  ask: () => Promise<Representation | null>,
  at: number = Date.now(),
): Promise<Response> => {
  let found
  try {
    found = await ask()
  } catch (error) {
    return unservedUpload(error)
  }
  return found
    ? Response.json(found, {
      headers: {
        'cache-control': SERVED,
        [UNTIL]: String(at + SERVABILITY_AGE * 1000),
      },
    })
    : no(404)
}

let told = (said: string | null): StoreAt | null => {
  try {
    let at = JSON.parse(said ?? '')
    return typeof at?.name == 'string' && typeof at?.app?.eid == 'string'
      ? at
      : null
  } catch {
    return null
  }
}

/** The Files entrypoint: an app's bytes, and whether an upload is served. */
export let fetch = (req: Request, env: PermissionEnv): Promise<Response> => {
  let { pathname } = new URL(req.url)
  return pathname.startsWith('/servable/')
    ? fileResponse(() => serves(req, env, pathname))
    : fileFetch(req, env)
}
