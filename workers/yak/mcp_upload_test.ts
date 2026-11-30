import { assert, assertEquals, assertRejects } from '@std/assert'
import { addressOf, PIECE, STAGING } from '@yaks/blob'
import type { Comp } from '@yaks/graph'
import { test } from '@yaks/testing'
import { PDFDocument } from 'pdf-lib'
import { HELLO } from './mcp-probe.ts'
import { connector, fresh, seed, unique } from './probe.ts'

let jpeg = Uint8Array.fromBase64(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/wAALCAAYABgBAREA/8QAFgABAQEAAAAAAAAAAAAAAAAABgQD/8QAIxAAAQMBCAMAAAAAAAAAAAAAAgABBAMFERU1VHOT0UGxsv/aAAgBAQAAPwBCp7Sy6Vsn6dA08xKFrI3IPawmzYtaFIpUpNE6h0yERE2dyd2e5mby6J4bN0cnjLpTKmzcxi7wfSdr/9k=',
)
let pdf = await PDFDocument.create()
pdf.setTitle('Scanned record')
pdf.addPage([24, 24]).drawImage(await pdf.embedJpg(jpeg), {
  x: 0,
  y: 0,
  width: 24,
  height: 24,
})
let scan = new Uint8Array(await pdf.save())
let openAI = 'https://files.oaiusercontent.com'
let delivered: string[] = []
let multipart: { key: string; parts: number[]; complete?: boolean }[] = []
let staged: string[] = []
let aborted = Promise.withResolvers<void>()
let releaseAbort = Promise.withResolvers<void>()
let k = await fresh({
  CHAT_FILE_FETCH: ((input, init) => {
    let at = input as URL
    delivered.push(at.href)
    assertEquals(init?.redirect, 'manual')
    return Promise.resolve(
      at.pathname == '/photo'
        ? new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
        : new Response(null, {
          status: 302,
          headers: { location: 'https://other.example/file' },
        }),
    )
  }) as typeof fetch,
}, (env) => {
  let bucket = env.BLOBS
  env.BLOBS = {
    ...bucket,
    put: (key, bytes) => {
      if (key.startsWith(STAGING)) staged.push(key)
      return bucket.put(key, bytes)
    },
    resumeMultipartUpload: (key, id) => {
      let upload = bucket.resumeMultipartUpload(key, id)
      let trace: typeof multipart[number] = { key, parts: [] }
      multipart.push(trace)
      return {
        uploadPart: (n, bytes) => {
          trace.parts.push(n)
          return upload.uploadPart(n, bytes)
        },
        complete: async (parts) => {
          let done = await upload.complete(parts)
          trace.complete = true
          return done
        },
        abort: async () => {
          aborted.resolve()
          await releaseAbort.promise
          await upload.abort()
        },
      }
    },
  }
})
let space = unique('checks'), app = 'records'
let person = await seed(k, [{ slug: space, apps: [] }])
let scope = { space, app }
let agent = connector(k, person.cookie)
await agent.answer('app_new', {
  space,
  slug: app,
  title: 'Records',
  access: 'private',
})
let photo = {
  file_id: 'file_photo',
  download_url: `${openAI}/photo?sig=temporary`,
  file_name: 'Photo de famille — 01.jpg',
}
let scanName = 'Scanned record.pdf'
let scanSha = await addressOf(scan)

let verify = async (
  value: Record<string, unknown> | undefined,
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
  mime: string,
) => {
  assert(value)
  let { url, attachment, ...metadata } = value
  let sha = await addressOf(bytes)
  assertEquals(metadata, {
    blob: sha,
    sha256: sha,
    mime,
    bytes: bytes.length,
    name,
  })
  let { rows } = await agent.answer('graph_query', {
    ...scope,
    q: `.entity.eid=${attachment}&.attachment`,
  })
  assertEquals(rows[0]?.attachment, { blob: sha, name, mime })
  let at = new URL(String(url))
  let file = await k.at(at.host, at.pathname, {
    headers: { cookie: person.cookie },
  })
  assertEquals(file.status, 200)
  assertEquals(new Uint8Array(await file.arrayBuffer()), bytes)
  let stranger = await k.at(at.host, at.pathname, { redirect: 'manual' })
  assert(!stranger.ok)
  await stranger.body?.cancel()
  return String(attachment)
}

test('native MCP attachment registers a file input and preserves the original JPEG', async () => {
  await agent.call('initialize', HELLO)
  let { tools } = await agent.call('tools/list')
  let upload = tools.find((tool: { name: string }) => tool.name == 'app_upload')
  assertEquals(upload?._meta['openai/fileParams'], ['file'])
  let { value } = await agent.answer('app_upload', { ...scope, file: photo })
  await verify(value, jpeg, photo.file_name, 'image/jpeg')
  assert(!JSON.stringify(value).includes('sig=temporary'))
})

test('native uploads never follow a temporary download outside the file service', async () => {
  let redirect = `${openAI}/redirect`
  await assertRejects(
    () =>
      agent.answer('app_upload', {
        ...scope,
        file: { ...photo, download_url: redirect },
      }),
    Error,
    'native ChatGPT attachment',
  )
  assertEquals(delivered.filter((url) => url.includes('/redirect')), [redirect])
  assert(!delivered.some((url) => url.includes('other.example')))
})

test('an MCP binary grant accepts only the specified scanned PDF and links it to a document', async () => {
  let created = await agent.answer('graph_apply', {
    ...scope,
    entities: [{
      entity: { eid: '$document' },
      doc: { title: 'Scanned record' },
    }],
  })
  let document = created.rows.find((row) =>
    (row.doc as Comp)?.title == 'Scanned record'
  )!
  let { value } = await agent.answer('app_upload_link', {
    ...scope,
    name: scanName,
    sha256: scanSha,
    bytes: scan.length,
  })
  assert(value)
  let at = new URL(String(value.url))
  let headers = value.headers as Record<string, string>
  let send = (body: Uint8Array<ArrayBuffer>, auth = headers) =>
    k.at(at.host, at.pathname, { method: 'PUT', headers: auth, body })
  assertEquals((await send(scan, {})).status, 401)
  let wrong = new Uint8Array(scan)
  wrong[0] ^= 1
  assertEquals((await send(wrong)).status, 400)
  let uploaded = await send(scan)
  assertEquals(uploaded.status, 200)
  let receipt = await uploaded.json()
  let attachment = await verify(receipt, scan, scanName, 'application/pdf')
  assertEquals(await (await send(scan)).json(), receipt)
  await agent.answer('graph_apply', {
    ...scope,
    entities: [{
      entity: { eid: '$file' },
      edge: { from: document.entity.eid, to: attachment },
      contains: {},
    }],
  })
  let { rows } = await agent.answer('graph_query', {
    ...scope,
    q: `.edge.from=${document.entity.eid}&.contains&.edge`,
  })
  assertEquals(rows.map((row) => (row.edge as Comp).to), [attachment])
})

test('a large binary grant publishes verified parts at the digest without staging a copy', async () => {
  let bytes = new Uint8Array(PIECE + 17)
  let sha256 = await addressOf(bytes)
  let name = 'large.bin', mime = 'application/octet-stream'
  let { value } = await agent.answer('app_upload_link', {
    ...scope,
    name,
    mime,
    sha256,
    bytes: bytes.length,
  })
  assert(value)
  let at = new URL(String(value.url))
  let headers = {
    ...value.headers as Record<string, string>,
    'content-length': String(bytes.length),
  }
  let send = () =>
    k.at(at.host, at.pathname, {
      method: 'PUT',
      headers,
      body: new Blob([bytes]).stream(),
    })

  bytes[bytes.length - 1] ^= 1
  try {
    let wrong = await send()
    assertEquals(wrong.status, 400)
    await wrong.body?.cancel()
    await aborted.promise
    assertEquals(multipart.map((upload) => upload.complete), [undefined])
  } finally {
    releaseAbort.resolve()
  }
  bytes[bytes.length - 1] ^= 1
  let answer = await send()
  assertEquals(answer.status, 200)
  let receipt = await answer.json()
  await verify(receipt, bytes, name, mime)
  assertEquals(staged, [])
  assertEquals(
    multipart.map(({ key, parts, complete }) => [
      key.endsWith(`/blobs/${sha256}`),
      parts,
      complete,
    ]),
    [[true, [1, 2], undefined], [true, [1, 2], true]],
  )
})
