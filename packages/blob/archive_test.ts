import { unzipSync } from 'fflate'
import { type Line, line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { routed } from '@yaks/api'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { addressOf, artifactDoc } from './artifact.ts'
import { memoryBlobs } from './store.ts'
import { PREFIX, routes } from './routes.ts'
import { artifacts, type Read, useOf } from './upload.ts'

let vocab = loadVocab([{
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
  },
}, artifactDoc])

let bytes = (n: number, seed: number) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff)

// Four uploads, one of them the caller may not read, and two called alike.
let files = [
  { name: 'cake.jpg', mime: 'image/jpeg', bytes: bytes(5000, 1) },
  { name: 'Cake.jpg', mime: 'image/jpeg', bytes: bytes(40, 2) },
  { name: '', mime: 'video/mp4', bytes: bytes(9000, 3) },
  { name: 'secret.pdf', mime: 'application/pdf', bytes: bytes(10, 4) },
]
let blobs = memoryBlobs()
let g = graph({ storage: ram(vocab), vocab, provenance: false })
let shas: string[] = [], uses: string[] = []
for (let f of files) {
  let sha = await addressOf(f.bytes), use = await useOf(sha)
  shas.push(sha), uses.push(use)
  await blobs.put(sha, f.bytes)
  await g.apply(
    artifacts.rows({
      sha,
      use,
      mime: f.mime,
      name: f.name,
      bytes: f.bytes.length,
    }),
    { trusted: true },
  )
}
let hidden = new Set([shas[3], uses[3]])
let read: Read = async (q) =>
  (await g.read(q as Line)).filter((r: Bundle) => !hidden.has(r.entity.eid))
let rows = { read, apply: g.apply.bind(g) }
let ask = (
  query: string,
  init?: RequestInit,
  door = routes({ blobs, graph: rows }),
) => {
  let request = new Request(`http://host${PREFIX}zip?${query}`, init)
  let path = new URL(request.url).pathname
  return door.find((r) => routed(r, request.method, path))!.handle(request)
}
let unzip = async (answer: Response) =>
  Object.entries(unzipSync(new Uint8Array(await answer.arrayBuffer())))
let all = `q=${
  encodeURIComponent('.attachment .order=attachment.name')
}&name=Our wedding`
let whole = await ask(all)
let wholeBytes = new Uint8Array(await whole.clone().arrayBuffer())

test('a query hands every file its rows name as one zip, under their names', async () => {
  equal(whole.status, 200)
  equal(whole.headers.get('content-type'), 'application/zip')
  equal(
    whole.headers.get('content-disposition'),
    `attachment; filename="Our wedding.zip"; filename*=UTF-8''Our%20wedding.zip`,
  )
  equal(await unzip(whole.clone()), [
    [`${shas[2].slice(0, 12)}.mp4`, files[2].bytes],
    ['Cake.jpg', files[1].bytes],
    ['cake (2).jpg', files[0].bytes],
  ])
})

test('a list of addresses and uses hands those files, in its order', async () => {
  let answer = await ask(`eid=${shas[2]},${uses[0]}&eid=${shas[3]}`)
  equal((await unzip(answer)).map(([name]) => name), [
    `${shas[2].slice(0, 12)}.mp4`,
    'cake.jpg',
  ])
})

test('a query with its own window is read as it asks', async () => {
  let first = '.attachment .order=attachment.name .limit=1'
  let answer = await ask(`q=${encodeURIComponent(first)}`)
  equal((await unzip(answer)).map(([name]) => name), [
    `${shas[2].slice(0, 12)}.mp4`,
  ])
})

test('a download cut off is resumed from where it stopped', async () => {
  let from = 5100
  let rest = await ask(all, {
    headers: {
      range: `bytes=${from}-`,
      'if-range': whole.headers.get('etag')!,
    },
  })
  equal(rest.status, 206)
  equal(new Uint8Array(await rest.arrayBuffer()), wholeBytes.slice(from))
})

test('a download keeps the CRC-32s it worked out on the content rows', async () => {
  let kept = await g.read(line`.entity.eid=${shas} .artifact.crc32`)
  equal(kept.length, 3)
})

// A bucket that lost the first cake, and the copy it is put back from.
let lost = memoryBlobs(), restored: string[] = []
for (let i of [1, 2, 3]) await lost.put(shas[i], files[i].bytes)
let mended = routes({ blobs: lost, graph: rows }, {
  restore: async (sha) => {
    restored.push(sha)
    await lost.put(sha, (await blobs.get(sha))!)
    return true
  },
})

test('a file the bucket lost is put back from its copy into the zip', async () => {
  let out = await unzip(await ask(all, undefined, mended))
  equal(out.find(([name]) => name == 'cake (2).jpg')?.[1], files[0].bytes)
  equal(restored, [shas[0]])
})

test('a HEAD says how long the zip is', async () => {
  let head = await ask(all, { method: 'HEAD' })
  equal(head.headers.get('content-length'), String(wholeBytes.length))
})

for (
  let [query, status, code] of [
    ['', 400, 'refused'],
    [`eid=${shas[3]}`, 404, 'no_such_file'],
    [`q=${encodeURIComponent('.attachment (')}`, 400, 'refused'],
  ] as const
) {
  test(`a download of "${query}" is refused ${status}`, async () => {
    let answer = await ask(query)
    equal([answer.status, (await answer.json()).code], [status, code])
  })
}

// A content row read, and then deleted, before its CRC-32 is kept.
let gone = new Uint8Array([1, 2, 3]), goneSha = await addressOf(gone)
await g.apply(
  artifacts.rows({
    sha: goneSha,
    use: await useOf(goneSha),
    mime: 'text/plain',
    name: 'gone.txt',
    bytes: 3,
  }),
  { trusted: true },
)
let [goneRow] = await g.read(line`.entity.eid=${goneSha} .artifact`)
await g.apply([{ entity: { eid: goneSha }, $delete: true }], { trusted: true })

test('a CRC-32 is not kept on a content row that went meanwhile', async () => {
  let measure = artifacts.listing!.measured(goneRow)!
  await g.apply(measure.kept(7), { trusted: true })
  equal(await g.read(line`.entity.eid=${goneSha} .artifact`), [])
})
