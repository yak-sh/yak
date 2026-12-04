import { equal, test } from '@yaks/testing'
import { type Bucket, shelving } from './shelf.ts'

let bucket = (): Bucket & { kept: Map<string, ArrayBuffer> } => {
  let kept = new Map<string, ArrayBuffer>()
  return {
    kept,
    get: (key) =>
      Promise.resolve(
        kept.has(key) ? { body: new Response(kept.get(key)).body! } : null,
      ),
    put: (key, value) => Promise.resolve(kept.set(key, value)),
  }
}

let at = (key: string, init?: RequestInit) =>
  new Request(`http://shelf.compiler/${key}`, init)
let key = `npm/tarball/${'a'.repeat(64)}`

test('the shelf keeps bytes by key and answers 404 for what it does not keep', async () => {
  let door = shelving(bucket())
  equal((await door(at(key))).status, 404)
  equal((await door(at(key, { method: 'PUT', body: 'tgz' }))).status, 204)
  equal(await (await door(at(key))).text(), 'tgz')
})

test('the shelf keeps only its own keys', async () => {
  let kept = bucket()
  let door = shelving(kept)
  for (
    let path of [
      `${'a'.repeat(64)}`,
      `npm/tarball/${'a'.repeat(63)}`,
      `apps/one/${'a'.repeat(64)}`,
      `builds/${'b'.repeat(16)}/../npm/tarball/${'a'.repeat(64)}`,
    ]
  ) {
    equal((await door(at(path, { method: 'PUT', body: 'x' }))).status, 400)
  }
  equal(
    (await door(at(`builds/${'b'.repeat(16)}/groups/${'c'.repeat(64)}`)))
      .status,
    404,
  )
  equal(kept.kept.size, 0)
})
