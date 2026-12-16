import { join } from 'node:path'
import { openAsBlob } from 'node:fs'
import * as io from '@yaks/file/io'
import { accountUrl, answered, resent } from './api.ts'
import type { Namespace } from './durable-transfer.ts'

let script = (name: string) => '/scripts/' + encodeURIComponent(name)

/** The calls {@link workers} makes on one account's Workers. */
export type Workers = {
  subdomain: () => Promise<string>
  namespaces: () => Promise<Namespace[]>
  bindings: (
    name: string,
  ) => Promise<{ name: string; namespace_id?: string }[]>
  upload: (
    name: string,
    metadata: Record<string, unknown>,
    entry: { file: string; code: string },
    modules: string,
  ) => Promise<unknown>
  publish: (name: string) => Promise<unknown>
  remove: (name: string) => Promise<unknown>
}

/** The Workers API bound to one account and the caller's existing login. A
 * `patient` caller waits out the account API's block when it went over the
 * rate limit (@yaks/cloudflare/api `resent`). */
export let workers = (
  account: string,
  headers: HeadersInit,
  { patient = false }: { patient?: boolean } = {},
): Workers => {
  let call = async <T>(path: string, method = 'GET', body?: BodyInit) => {
    let request = new Headers(headers)
    if (typeof body == 'string') request.set('Content-Type', 'application/json')
    return await answered(
      await resent(
        accountUrl({ CF_ACCOUNT: account }, '/workers' + path),
        { method, headers: request, body },
        { timeout: 30_000, patient },
      ),
    ) as T
  }
  return {
    subdomain: async (): Promise<string> =>
      (await call<{ subdomain: string }>('/subdomain')).subdomain,
    namespaces: async (): Promise<Namespace[]> => {
      let all: Namespace[] = []
      for (let page = 1;; page++) {
        let rows = await call<Namespace[]>(
          `/durable_objects/namespaces?per_page=100&page=${page}`,
        )
        all.push(...rows)
        if (rows.length < 100) return all
      }
    },
    bindings: async (name: string) =>
      (await call<{
        bindings: { name: string; namespace_id?: string }[]
      }>(script(name) + '/settings')).bindings,
    upload: async (
      name: string,
      metadata: Record<string, unknown>,
      entry: { file: string; code: string },
      modules: string,
    ) => {
      let upload = new FormData()
      upload.set(
        'metadata',
        JSON.stringify({ ...metadata, main_module: entry.file }),
      )
      let type = 'application/javascript+module'
      upload.set(entry.file, new File([entry.code], entry.file, { type }))
      for await (let file of io.readDir(modules)) {
        if (!file.isFile || !file.name.endsWith('.js')) continue
        upload.set(
          file.name,
          await openAsBlob(join(modules, file.name), { type }),
          file.name,
        )
      }
      return await call(script(name), 'PUT', upload)
    },
    publish: (name: string) =>
      call(
        script(name) + '/subdomain',
        'POST',
        JSON.stringify({
          enabled: true,
          previews_enabled: false,
        }),
      ),
    remove: (name: string) => call(script(name) + '?force=true', 'DELETE'),
  }
}
