// Pack bytes and object reachability over a graph and byte store.

import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { objects } from './objects.ts'
import { entry, head, pack } from './pack.ts'
import { hex } from './oid.ts'
import { unpack } from './unpack.ts'
import {
  AUTHOR,
  COMMITTER,
  file,
  fixture,
  HELLO,
  HELLO_OID,
  LIB_OID,
  ONE_OID,
  ROOT_OID,
  X,
  X_OID,
} from './testing.ts'

let utf8 = new TextEncoder()
let text = new TextDecoder()

let all = async (
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await new Response(stream).arrayBuffer())

// The two files of the fixture, as a deploy manifest names them.
let deployed = (bytes: Parameters<typeof file>[0]) => ({
  'hello.txt': file(bytes, HELLO),
  'lib/a.txt': file(bytes, X),
})

// One commit over those two files, and the reader over the graph that holds it.
let deploy = async () => {
  let { g, git: index, bytes } = fixture()
  let tree = await index.files(deployed(bytes))
  let one = await index.commit({
    tree,
    author: AUTHOR,
    committer: COMMITTER,
    message: 'deploy 1',
  })
  return { one, tree, index, bytes, g, git: objects(g, bytes) }
}

test('a packed blob preserves its body and authenticates all preceding bytes', async () => {
  let bytes = await all(pack(1, [{ type: 'blob', bytes: utf8.encode(HELLO) }]))
  assertEquals([...bytes.subarray(0, 12)], [...head(1)])
  assertEquals(bytes[12], 0x36)
  let body = new Blob([bytes.subarray(13, -20)]).stream()
    .pipeThrough(new DecompressionStream('deflate'))
  assertEquals(text.decode(await all(body)), HELLO)
  assertEquals(
    hex(bytes.subarray(-20)),
    hex(
      new Uint8Array(
        await crypto.subtle.digest('SHA-1', bytes.subarray(0, -20)),
      ),
    ),
  )
})

test('the objects are named once, commits before trees before blobs', async () => {
  let { git: from } = await deploy()
  assertEquals(await from.reach([ONE_OID]), [
    ONE_OID,
    ROOT_OID,
    LIB_OID,
    HELLO_OID,
    X_OID,
  ])
})

test('a reader asks the index for an object once', async () => {
  let { g, bytes } = await deploy()
  let asked = 0
  let from = objects({ read: (q) => (asked++, g.read(q)) }, bytes)
  let links = [...(await from.catalog!(ONE_OID)).keys()]
  let packs = async () =>
    (await unpack(
      await all(from.packObjects(links)),
      () => Promise.resolve(undefined),
    )).size
  assertEquals(await packs(), 5)
  let once = asked
  assertEquals([await packs(), asked], [5, once])
})

test('a clone reads blob bodies as streams from the object store', async () => {
  let { g, bytes } = await deploy()
  let files = new Map([[file(bytes, HELLO), HELLO], [file(bytes, X), X]])
  let from = objects(g, {
    get: (sha, kind) => {
      if (kind == 'blob') throw new Error('pack loaded a whole blob')
      return bytes.get(sha)
    },
    open: async (sha, kind) => {
      let content = kind == 'blob'
        ? utf8.encode(files.get(sha)!)
        : (await bytes.get(sha))!
      return {
        size: content.length,
        version: sha,
        read: () =>
          Promise.resolve(
            new ReadableStream<Uint8Array>({
              start(out) {
                out.enqueue(content.subarray(0, 1))
                out.enqueue(content.subarray(1))
                out.close()
              },
            }),
          ),
      }
    },
  })
  let packed = await unpack(
    await all(await from.pack([ONE_OID])),
    () => Promise.resolve(undefined),
  )
  assertEquals(text.decode(packed.get(HELLO_OID)?.bytes), HELLO)
  assertEquals(text.decode(packed.get(X_OID)?.bytes), X)
})

test('a have is subtracted, however it was reached', async () => {
  let { git: from, index, tree, one } = await deploy()
  let at = { at: 1757000060000 }
  let two = await index.commit({
    tree,
    parents: [one],
    author: { ...AUTHOR, ...at },
    committer: { ...COMMITTER, ...at },
    message: 'deploy 2',
  })
  // The second commit shares its whole tree with the first, so a client that
  // has the first needs exactly one object.
  assertEquals(await from.reach([two.oid], [ONE_OID]), [two.oid])
  // A have nothing here has ever seen is not a reason to fail.
  assertEquals((await from.reach([two.oid], ['ff'.repeat(20)])).length, 6)
})

test('a want this graph never had is refused', async () => {
  let { git: from } = await deploy()
  await assertRejects(
    () => from.reach(['ff'.repeat(20)]),
    Error,
    'no object',
  )
})

test('a pack of nothing is its header and the name of it', async () => {
  let bytes = await all(pack(0, []))
  assertEquals(bytes.length, 32)
  assertEquals(text.decode(bytes.subarray(0, 4)), 'PACK')
  assertEquals(
    hex(bytes.subarray(12)),
    hex(new Uint8Array(await crypto.subtle.digest('SHA-1', head(0)))),
  )
})

test('an entry states its type and its unpacked size', () => {
  assertEquals([...entry('blob', 6)], [0x36])
  // 1000 = 62 * 16 + 8: four bits under the type, the rest seven at a time.
  assertEquals([...entry('blob', 1000)], [0xb8, 0x3e])
  assertEquals([...entry('commit', 0)], [0x10])
})

test('a pack that promised more than it wrote breaks rather than lies', async () => {
  await assertRejects(
    () => all(pack(2, [{ type: 'blob', bytes: utf8.encode(HELLO) }])),
    Error,
    'said 2 objects and wrote 1',
  )
})
