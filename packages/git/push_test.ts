import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { commitBody } from './commit.ts'
import { MAIN } from './http.ts'
import { bin, concat, oid } from './oid.ts'
import { deflate, entry, head, type Obj } from './pack.ts'
import { mark, pkt } from './pkt.ts'
import { receivePack } from './push.ts'
import { sha1 } from './sha1.ts'
import { unpack } from './unpack.ts'

let encode = (s: string) => new TextEncoder().encode(s)
let bytes = encode('hello world')
let base: Obj = { type: 'blob', bytes }
let baseId = await oid(base.type, base.bytes)
let steps = Uint8Array.of(11, 12, 0x90, 11, 1, 33)
let delta = await deflate(steps)
let packed = (parts: Uint8Array[], count: number) => {
  let body = concat([head(count), ...parts])
  let sum = sha1()
  sum.update(body)
  return concat([body, sum.digest()])
}
let thin = packed([Uint8Array.of(0x76), bin(baseId), delta], 1)
let whole = concat([entry('blob', bytes.length), await deflate(bytes)])
let offset = packed([whole, Uint8Array.of(0x66, whole.length), delta], 2)
let expected = encode('hello world!')
let expectedId = await oid('blob', expected)

test('unpacks native offset deltas and thin reference deltas', async () => {
  for (let pack of [thin, offset]) {
    let objects = await unpack(
      pack,
      (id) => Promise.resolve(id == baseId ? base : undefined),
    )
    assertEquals(new Uint8Array(objects.get(expectedId)!.bytes), expected)
  }
})

test('refuses a corrupt pack and an unavailable thin base', async () => {
  let corrupt = thin.slice()
  corrupt[corrupt.length - 1] ^= 1
  await assertRejects(
    () => unpack(corrupt, () => Promise.resolve(base)),
    Error,
    'checksum',
  )
  await assertRejects(
    () => unpack(thin, () => Promise.resolve(undefined)),
    Error,
    'missing delta base',
  )
})

let author = { name: 'A', email: 'a@example.org', at: 0 }
let commit = (parents: string[], message: string) =>
  commitBody({
    tree: baseId,
    parents,
    author,
    committer: author,
    message,
  })
let initial = commit([], 'initial')
let before = await oid('commit', initial)
let next = commit([before], 'updated')
let after = await oid('commit', next)
let push = packed([entry('commit', next.length), await deflate(next)], 1)

test('receive-pack reports the guarded update the client offered', async () => {
  let visited: unknown
  let result = await receivePack(
    new Request('https://example.org/.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-type': 'application/x-git-receive-pack-request' },
      body: concat([
        pkt(`${before} ${after} ${MAIN}\0report-status\n`),
        mark(0),
        push,
      ]),
    }),
    { list: () => Promise.resolve([{ name: MAIN, oid: before }]) },
    {
      read: async function* () {
        yield { type: 'commit', bytes: initial }
      },
      reach: () => Promise.resolve([before]),
      pack: () => Promise.resolve(new ReadableStream()),
    },
    {
      branch: MAIN,
      accept: ({ update }) => {
        visited = update
        return Promise.resolve()
      },
    },
  )
  assertStringIncludes(await result.text(), `ok ${MAIN}`)
  assertEquals(visited, { before, after, name: MAIN })
})
