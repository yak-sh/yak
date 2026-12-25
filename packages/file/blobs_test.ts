import { cleanup, equal, ok, test, throws } from '@yaks/testing'
import { backend } from '@yaks/blob/backend'
import { fromChunks, streamOf } from '@yaks/blob/stream'
import { assertEquals } from '@std/assert'
import { address, decode, encode } from '@yaks/blob/store'
import { artifactsAt, fileBlobs, source } from './blobs.ts'
import { memory } from './memory.ts'
import * as io from './io.ts'

test('the file backend stores one file per address', async () => {
  let dir = await Deno.makeTempDir()
  try {
    let store = fileBlobs(`${dir}/blobs`)
    let sha = address('a long essay')
    assertEquals(await store.has(sha), false)
    assertEquals(await store.get(sha), undefined)
    await store.put(sha, encode('a long essay'))
    assertEquals(await store.has(sha), true)
    assertEquals(decode((await store.get(sha)) as Uint8Array), 'a long essay')
    // the directory it was pointed at is the whole store
    assertEquals([...Deno.readDirSync(`${dir}/blobs`)].map((e) => e.name), [
      sha,
    ])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

let root = await Deno.makeTempDir()
cleanup(() => Deno.remove(root, { recursive: true }))
let names = async (dir: string) =>
  (await Array.fromAsync(Deno.readDir(dir))).map((e) => e.name)
let text = async (stream: Promise<ReadableStream<Uint8Array>>) =>
  await new Response(await stream).text()

test('a checked file keeps its relative name and rechecks size, time and symlinks', async () => {
  let dir = root + '/files'
  await Deno.mkdir(dir)
  await Deno.writeTextFile(dir + '/data', 'one')
  await Deno.symlink('data', dir + '/clip.mp4')
  let file = await source(dir, './clip.mp4')
  equal(file.path, 'clip.mp4')
  equal(file.sizeBytes, 3)
  equal((await source(dir, file)).absolute, await Deno.realPath(dir + '/data'))
  await throws(() => source(dir, { ...file, sizeBytes: 4 }), 'changed')
  await throws(
    () => source(dir, { ...file, mtimeMs: file.mtimeMs - 1 }),
    'changed',
  )
  await Deno.rename(dir + '/data', root + '/outside')
  await Deno.symlink('../outside', dir + '/data')
  for (
    let bad of [file, '../outside', root + '/outside', '.', 'x\0', 'missing']
  ) {
    await throws(() => source(dir, bad), /directory|not a file/)
  }
})

let sha = address('hello')
let sent = () => streamOf(encode('hello'))

test('a staged file stays private until kept and streams inclusive ranges', async () => {
  let dir = root + '/staged'
  let store = fileBlobs(dir)
  let staged = await store.stage(sent(), 5)
  equal(staged.sha, sha)
  equal(await text(staged.read()), 'hello')
  equal(await store.open(sha), null)
  await staged.keep()
  await staged.drop()
  let opened = ok(await store.open(sha))
  equal(opened.size, 5)
  equal(await text(opened.read({ from: 1, to: 3 })), 'ell')
  equal(await names(dir), [sha])
})

test('concurrent uploads keep one completed file with a stable mtime', async () => {
  let dir = root + '/race'
  let config = { via: 'file', dir, prefix: 'clip-', suffix: '.mp4' } as const
  let store = ok(backend(config, { files: fileBlobs }).store)
  let files = fileBlobs(dir, config)
  let upload = async () => {
    await store.put(sha, encode('hello'))
    return await files.file(sha)
  }
  let [first, second] = await Promise.all([upload(), upload()])
  equal(first, second)
  equal(await names(dir), [`clip-${sha}.mp4`])
  await Deno.utime(first.absolute, 1, 1)
  equal((await upload()).mtimeMs, 1000)
  await Deno.writeTextFile(first.absolute, 'h')
  await upload()
  equal(decode(ok(await store.get(sha))), 'hello')
})

test('interrupted, oversized and refused uploads leave no partial files', async () => {
  let dir = root + '/aborted'
  let store = fileBlobs(dir)
  let broken = async function* () {
    yield encode('he')
    throw new Error('interrupted')
  }
  await throws(
    () => store.stage({ stream: fromChunks(broken()) }),
    'interrupted',
  )
  await throws(() => store.stage(sent(), 4), 'more than 4 bytes')
  await throws(() => store.stage({ ...sent(), size: 6 }), '5 bytes arrived')
  await throws(() =>
    store.publish(sha, sent(), async () => {
      equal(await store.has(sha), false)
      throw new Error('refused')
    }), 'refused')
  equal(await names(dir), [])
})

test('a graph’s artifacts are files in images beside its database', async () => {
  let dir = memory()
  let address = 'a'.repeat(64)
  await artifactsAt(`${dir}/graph.db`).put(address, encode('png'))
  equal(await io.readTextFile(`${dir}/images/${address}`), 'png')
})
