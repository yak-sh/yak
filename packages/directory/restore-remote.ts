// The owner's end of a held platform's restore door (./restore-door.ts): the
// empty account's buckets, workbenches and stores as a restore's workspace
// asks for them. The vault's rows and the workbenches' heads are kept here
// until the stores are in, so a night given up on leaves only objects in the
// two buckets, which `discard` empties.
import { type Bucket, bucketObjects, DELETES } from '@yaks/blob'
import type { Assembly, Multipart } from '@yaks/blob'
import type { D1Vault, StoredVaultRows } from '@yaks/d1'
import type { Stub } from '@yaks/durable-object/door'
import type { StoreAddress } from '@yaks/platform/restore'
import type { Classes } from '@yaks/sandbox/backup'
import type { Head } from '@yaks/sandbox/recovery'
import { RESTORE_METHOD } from './object-hosts.ts'
import { RESTORE_PATH } from './restore-door.ts'
import type { Workspace } from './restore-platform.ts'
import type { installStores } from './restore-stores.ts'

export type Remote = {
  /** where the held Worker answers */
  origin: string
  /** its RESTORE_KEY */
  key: string
  /** the location hint each store is made at */
  at?: string
  fetch?: typeof fetch
}

type Asked = {
  q?: Record<string, string | number | undefined>
  body?: BodyInit
  /** a status answered rather than thrown */
  allow?: number
}
type Ask = (path: string, asked?: Asked) => Promise<Response>

/** A refused or failed call, with its status: a bucket call that failed on
 * the far side is sent again by @yaks/blob `patient`. */
let failed = (path: string, status: number, why: string) =>
  Object.assign(new Error(`restore ${path} answered ${status}: ${why}`), {
    status,
  })

let asking =
  ({ origin, key, fetch: go = fetch }: Remote): Ask =>
  async (path, { q = {}, body, allow } = {}) => {
    let url = new URL(RESTORE_PATH + path, origin)
    for (let [name, value] of Object.entries(q)) {
      if (value != null) url.searchParams.set(name, String(value))
    }
    let answer = await go(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body,
      redirect: 'error',
    }).catch((error) => {
      throw failed(path, 503, (error as Error).message)
    })
    if (answer.ok || answer.status == allow) return answer
    throw failed(path, answer.status, (await answer.text()).slice(0, 500))
  }

/** One of the held platform's buckets. */
export type RemoteBucket = Bucket & Multipart & {
  /** Copy an object within the bucket, without its bytes coming here. */
  copy(from: string, to: string): Promise<void>
}

let bucketAt = (ask: Ask, name: 'blobs' | 'models'): RemoteBucket => {
  let json = async (op: string, asked: Asked) =>
    await (await ask(`${name}/${op}`, asked)).json()
  let assembly = (key: string, upload: string): Assembly => ({
    uploadPart: async (part, value) =>
      await json('part', {
        q: { key, upload, part },
        body: await new Response(value).arrayBuffer(),
      }),
    complete: async (parts) =>
      await json('complete', {
        q: { key, upload },
        body: JSON.stringify(parts),
      }),
    abort: async () => void await json('abort', { q: { key, upload } }),
  })
  return {
    head: async (key) => await json('head', { q: { key } }),
    get: async (key, { range } = {} as { range: never }) => {
      let r = await ask(`${name}/get`, { q: { key, ...range }, allow: 404 })
      if (r.status == 404) {
        await r.body?.cancel()
        return null
      }
      return {
        size: Number(r.headers.get('x-size')),
        etag: r.headers.get('x-etag') ?? '',
        body: r.body ?? new Blob([]).stream(),
        arrayBuffer: () => r.arrayBuffer(),
      }
    },
    // At most one piece: anything longer goes up in parts.
    put: async (key, value) =>
      await json('put', {
        q: { key },
        body: await new Response(value as BodyInit).arrayBuffer(),
      }),
    delete: async (keys) =>
      await json('delete', { body: JSON.stringify(keys) }),
    list: async (opts) => {
      let page = await json('list', { body: JSON.stringify(opts) })
      return {
        ...page,
        objects: page.objects.map((o: { uploaded: string }) => ({
          ...o,
          uploaded: new Date(o.uploaded),
        })),
      }
    },
    copy: async (from, key) => void await json('copy', { q: { from, key } }),
    createMultipartUpload: async (key) => await json('create', { q: { key } }),
    resumeMultipartUpload: assembly,
  }
}

let emptied = async (bucket: Bucket) => {
  for (;;) {
    let { objects } = await bucket.list({ prefix: '', limit: DELETES })
    if (!objects.length) return
    await bucket.delete(objects.map(({ key }) => key))
  }
}

export type RemotePlatform = {
  /** what ./restore-local.ts `localWorkspace` is lent, one night's attempt */
  resources: Omit<Workspace, 'store'>
  /** where its stores are imported */
  stores: Omit<Parameters<typeof installStores>[2], 'name'>
  /** Write what was kept here: the vault's rows, then each workbench's head.
   * After the stores are in. */
  finish(): Promise<void>
}

/** A held platform's empty account, for one restore attempt. `vault` opens
 * its database under the original vault key. */
export let remotePlatform = (
  remote: Remote,
  vault: (key: string) => Pick<D1Vault, 'restoreRows'>,
  origin: Workspace['origin'],
): RemotePlatform => {
  let ask = asking(remote)
  let blobs = bucketAt(ask, 'blobs'), models = bucketAt(ask, 'models')
  let rows: { key: string; rows: StoredVaultRows } | undefined
  let heads: { q: Record<string, string>; head: Head }[] = []
  let boxes = (name: 'WORKBENCH' | 'CODER') => {
    let names = new Map<string, string>()
    return {
      idFromName: async (box: string) => {
        let { id } = await (await ask('workbench/id', {
          q: { class: name, name: box },
        })).json()
        names.set(id, box)
        return id
      },
      get: (id: unknown) => ({
        adopt: (head: Head) =>
          Promise.resolve(
            void heads.push({
              q: { class: name, name: names.get(String(id))! },
              head,
            }),
          ),
      }),
    } as unknown as Classes['WORKBENCH']
  }
  let stores = (kind: StoreAddress['kind']) => ({
    idFromName: (name: string) => name,
    get: (name: unknown) =>
      ({
        [RESTORE_METHOD]: async (body: ReadableStream<Uint8Array>) => {
          let from = `.restore/${crypto.randomUUID()}`
          await bucketObjects(blobs).put(from, { stream: body })
          try {
            return await ask('store', {
              q: { kind, name: String(name), from, at: remote.at },
            })
          } finally {
            await blobs.delete(from)
          }
        },
      }) as unknown as Stub,
  })
  return {
    resources: {
      async reserve() {
        for (let bucket of [blobs, models]) {
          if ((await bucket.list({ prefix: '', limit: 1 })).objects.length) {
            throw new Error('the restore target already holds files')
          }
        }
      },
      async discard() {
        rows = undefined
        heads.length = 0
        await emptied(blobs)
        await emptied(models)
      },
      vault: (key) => ({
        restoreRows: (kept) =>
          Promise.resolve(void (rows = { key, rows: kept })),
      }),
      blobs,
      models,
      workbenches: { WORKBENCH: boxes('WORKBENCH'), CODER: boxes('CODER') },
      origin,
    },
    stores: { STORE: stores('app'), BUILDER: stores('operator') },
    async finish() {
      if (!rows) throw new Error('no vault rows were restored')
      await vault(rows.key).restoreRows(rows.rows)
      for (let { q, head } of heads) {
        await ask('workbench/adopt', { q, body: JSON.stringify(head) })
      }
    },
  }
}
