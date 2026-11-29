import { assert, assertEquals, assertRejects } from '@std/assert'
import { addressOf } from '@yaks/blob'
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
