import { equal, ok, test } from '@yaks/testing'
import { memoryBucket } from './memory.ts'
import { objectBlobs } from './object.ts'
import { addressOf } from './artifact.ts'
import { type Blobs, memoryBlobs } from './store.ts'
import { PIECE, streamOf } from './stream.ts'
import { filed } from './upload.ts'
import { type Keep, type Reach, runs } from './upload-tools.ts'
import { receiveUpload } from './upload-door.ts'
import { openUpload, signUpload } from './connector-upload.ts'
import type { Signer } from './signer.ts'

let signer: Signer = {
  signed: (label, value) =>
    Promise.resolve(btoa(JSON.stringify([label, value]))),
  opened: <T>(label: string, token: string) => {
    let [was, value] = JSON.parse(atob(token))
    return Promise.resolve(was == label ? value as T : null)
  },
}
let at = {
  space: { eid: 'space' },
  app: { eid: 'app' },
  who: { actor: 'person' },
}
// The tools and the door over one app's uploads, kept in `store`.
let app = (store: Blobs, chatFiles?: typeof fetch) => {
  let keep: Keep = async (bytes, { mime, name, limits }) => ({
    ...await filed(() => [], { store, ...limits }, bytes, mime, name),
    url: '',
  })
  let reach: Reach = {
    rows: () =>
      Promise.resolve({ ...at, uploads: () => Promise.resolve(keep) }),
    address: () => 'https://space.example/app/',
    chatFiles,
    uploadLink: async (ticket) => {
      let until = 1000
      let token = await signUpload(signer, {
        ...ticket,
        person: 'person',
        until,
      })
      return { url: 'https://example/api/upload', token, until }
    },
  }
  let tools = runs(null, { reach })
  let run = async (tool: 'app_upload' | 'app_upload_link', args: object) => {
    let said = await tools[tool](
      { entity: { eid: '$call' }, call: { args } },
      null as never,
    ) as unknown as { output: { value: Record<string, unknown> } }[]
    return said[0].output.value
  }
  let put = (body: Uint8Array, headers: Record<string, string>) =>
    receiveUpload(
      new Request('https://example/api/upload', {
        method: 'PUT',
        headers: { 'content-length': String(body.length), ...headers },
        body: streamOf(body).stream,
      }),
      { signer, now: () => 0, refusing: () => 500, reach: () => reach },
    )
  let linked = async (bytes: Uint8Array, name: string) => {
    let value = await run('app_upload_link', {
      name,
      sha256: await addressOf(bytes),
      bytes: bytes.length,
    })
    return value.headers as Record<string, string>
  }
  return { run, put, linked }
}

let photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
let temporary = 'https://files.oaiusercontent.com/photo?sig=temporary'

test('app_upload keeps the attached bytes under their name, and not the temporary URL', async () => {
  let store = memoryBlobs()
  let { run } = app(
    store,
    (() => Promise.resolve(new Response(photo))) as typeof fetch,
  )
  let value = await run('app_upload', {
    file: {
      download_url: temporary,
      file_id: 'f',
      file_name: 'Photo — 01.jpg',
    },
  })
  let sha = await addressOf(photo)
  equal(
    [value.sha256, value.name, value.mime, value.bytes],
    [sha, 'Photo — 01.jpg', 'image/jpeg', photo.length],
  )
  equal(await store.get(sha), photo)
  ok(!JSON.stringify(value).includes('sig=temporary'))
})

let scan = new TextEncoder().encode('%PDF-1.7 scanned record')
let scanned = app(memoryBlobs())
let headers = await scanned.linked(scan, 'Scanned record.pdf')

test('an upload link takes only the file it was signed for, and answers a replay alike', async () => {
  let wrong = new Uint8Array(scan)
  wrong[0] ^= 1
  equal((await scanned.put(scan, {})).status, 401)
  equal((await scanned.put(wrong, headers)).status, 400)
  let first = await scanned.put(scan, headers)
  equal(first.status, 200)
  let receipt = await first.json()
  equal([receipt.name, receipt.mime], ['Scanned record.pdf', 'application/pdf'])
  equal(await (await scanned.put(scan, headers)).json(), receipt)
})

test('an upload link expires', async () => {
  let token = headers.authorization.split(' ')[1]
  equal(await openUpload(signer, token, 1000), null)
})

let large = new Uint8Array(PIECE + 17)
let memory = memoryBucket()
let parts: number[] = []
let ended: string[] = []
let bulk = app(objectBlobs({
  ...memory.bucket,
  resumeMultipartUpload: (key, id) => {
    let up = memory.bucket.resumeMultipartUpload(key, id)
    return {
      uploadPart: (n, bytes) => {
        parts.push(n)
        return up.uploadPart(n, bytes)
      },
      complete: (all) => {
        ended.push('complete')
        return up.complete(all)
      },
      abort: () => {
        ended.push('abort')
        return up.abort()
      },
    }
  },
}, 'app/'))
let bulkHeaders = await bulk.linked(large, 'large.bin')

test('a large linked upload publishes verified parts at its digest, and aborts wrong ones', async () => {
  let wrong = new Uint8Array(large)
  wrong[PIECE + 16] ^= 1
  equal((await bulk.put(wrong, bulkHeaders)).status, 400)
  equal([ended, [...memory.held.keys()]], [['abort'], []])
  equal((await bulk.put(large, bulkHeaders)).status, 200)
  equal(ended, ['abort', 'complete'])
  equal(parts, [1, 2, 1, 2])
  equal([...memory.held.keys()], [`app/${await addressOf(large)}`])
})
