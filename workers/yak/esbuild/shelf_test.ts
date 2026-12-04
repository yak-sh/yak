import { equal, test } from '@yaks/testing'
import { durable } from '../../../packages/durable-object/testing.ts'
import { shelf, shelving } from './shelf.ts'

let at = (key: string, init?: RequestInit) =>
  new Request(`http://shelf.compiler/${key}`, init)
let key = (n: string, kind = 'npm/tarball') => `${kind}/${n.repeat(64)}`
let text = (bytes: ArrayBuffer | null) =>
  bytes && new TextDecoder().decode(bytes)

let kept = (now = () => 0, room?: number) => shelf(durable().sql, now, room)

test('the shelf keeps bytes by key and answers 404 for what it does not keep', async () => {
  let door = shelving(kept())
  equal((await door(at(key('a')))).status, 404)
  equal((await door(at(key('a'), { method: 'PUT', body: 'tgz' }))).status, 204)
  equal(await (await door(at(key('a')))).text(), 'tgz')
})

test('the shelf keeps only its own keys', async () => {
  let door = shelving(kept())
  for (
    let path of [
      'a'.repeat(64),
      `npm/tarball/${'a'.repeat(63)}`,
      `apps/one/${'a'.repeat(64)}`,
      `builds/${'b'.repeat(16)}/../npm/tarball/${'a'.repeat(64)}`,
    ]
  ) {
    equal((await door(at(path, { method: 'PUT', body: 'x' }))).status, 400)
  }
  equal(
    (await door(at(key('c', `builds/${'b'.repeat(16)}/groups`)))).status,
    404,
  )
})

test('an entry larger than a row is kept whole, and kept again replaces it', async () => {
  let s = kept()
  let big = new Uint8Array(3 << 20).map((_, i) => i % 251)
  await s.keep(key('a'), big.buffer)
  equal(new Uint8Array((await s.take(key('a')))!), big)
  await s.keep(key('a'), new TextEncoder().encode('small').buffer)
  equal(text(await s.take(key('a'))), 'small')
})

test('an entry untaken for 30 days is swept out, and a take keeps it fresh', async () => {
  let now = 0
  let s = kept(() => now)
  let day = 86_400_000
  await s.keep(key('a'), new TextEncoder().encode('taken').buffer)
  await s.keep(key('b'), new TextEncoder().encode('left').buffer)
  now = 20 * day
  await s.take(key('a'))
  now = 31 * day
  await s.keep(key('c'), new TextEncoder().encode('new').buffer)
  equal(
    [text(await s.take(key('a'))), text(await s.take(key('b')))],
    ['taken', null],
  )
})

test('a shelf beyond its room sweeps out the stalest entries first', async () => {
  let now = 0
  let s = kept(() => now, 8)
  for (let n of ['a', 'b', 'c']) {
    now++
    await s.keep(key(n), new TextEncoder().encode('four').buffer)
  }
  equal(
    await Promise.all(
      ['a', 'b', 'c'].map(async (n) => text(await s.take(key(n)))),
    ),
    [null, 'four', 'four'],
  )
})
