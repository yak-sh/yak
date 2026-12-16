// One R2 bucket through the account API, for code with no binding to it: a
// deploy door keeping files in a bucket its Worker reads.
import { type Account, accountUrl, answered, failure, resent } from './api.ts'

type Listed = { key: string }[]
type Page = { result_info?: { cursor?: string; is_truncated?: boolean } }

/** One bucket's objects, read and written by key. */
export type Bucket = {
  /** Every key under `prefix`, a thousand to a call. */
  keys: (prefix: string) => Promise<Set<string>>
  /** The object at `key` as bytes, or undefined where there is none. */
  get: (key: string) => Promise<Uint8Array<ArrayBuffer> | undefined>
  put: (key: string, body: BodyInit) => Promise<void>
}

/** The objects of `name`, read and written with the caller's headers. Every
 * call counts against the account API's rate limit, so a caller lists what is
 * there once and puts only what is missing. A `patient` caller, such as a
 * deploy door, waits out the limit's block (@yaks/cloudflare/api `resent`). */
export let bucket = (
  env: Account,
  name: string,
  headers: HeadersInit,
  { patient = false }: { patient?: boolean } = {},
): Bucket => {
  let objects = accountUrl(
    env,
    `/r2/buckets/${encodeURIComponent(name)}/objects`,
  )
  let path = (key: string) =>
    `${objects}/${key.split('/').map(encodeURIComponent).join('/')}`
  return {
    keys: async (prefix) => {
      let all = new Set<string>()
      for (let cursor: string | undefined = '';;) {
        let url = new URL(objects)
        url.searchParams.set('prefix', prefix)
        url.searchParams.set('per_page', '1000')
        if (cursor) url.searchParams.set('cursor', cursor)
        let r = await resent(url.href, { headers }, { patient })
        // The page's cursor rides beside `result`, which `answered` returns.
        let page = await r.clone().json().catch(() => ({})) as Page
        for (let { key } of await answered(r) as Listed) all.add(key)
        if (!page.result_info?.is_truncated) return all
        cursor = page.result_info.cursor
      }
    },
    get: async (key) => {
      let r = await resent(path(key), { headers }, { patient })
      if (r.status == 404) return void await r.body?.cancel()
      if (!r.ok) {
        await r.body?.cancel()
        throw failure(r.status, `R2 ${name} ${key} answered ${r.status}`)
      }
      return new Uint8Array(await r.arrayBuffer())
    },
    put: async (key, body) =>
      void await answered(
        await resent(
          path(key),
          { method: 'PUT', headers, body },
          { patient },
        ),
      ),
  }
}
