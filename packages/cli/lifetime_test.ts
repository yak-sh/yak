// File removal and replacement, or the starter's end, end a worker's reason
// to serve.
import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { leaving, lifetime, superseded } from './lifetime.ts'

let dir = memory()
let results: (string | undefined)[] = []
let path = `${dir}/graph.db`
await io.writeTextFile(path, '')
let over = await lifetime(path)
results.push(await over())
await io.rename(path, `${dir}/old.db`)
await io.writeTextFile(path, '')
results.push(await over())
let replaced = await lifetime(path)
await io.remove(path)
results.push(await replaced())
test('worker lifetime ends on graph replacement or removal', () => {
  assertEquals(results, [
    undefined,
    `${path} was replaced`,
    `${path} was removed`,
  ])
})

let tethered = async (end: (w: WritableStream<Uint8Array>) => unknown) => {
  let { readable, writable } = new TransformStream<Uint8Array>()
  let over = await lifetime(':memory:', readable)
  let before = await over()
  await end(writable)
  await new Promise((done) => setTimeout(done, 0))
  return [before, await over()]
}
test('worker lifetime ends when its starter closes or drops the tether', async () => {
  assertEquals(await tethered((w) => w.close()), [
    undefined,
    'its starter ended',
  ])
  assertEquals(await tethered((w) => w.abort()), [
    undefined,
    'its starter ended',
  ])
})

// A worker leaves once a newer one of its role is ready, and only then.
test('a worker ends once a newer instance of its role is ready', async () => {
  let dir = memory()
  let file = (role: string, n: number, at: number) => {
    let path = `${dir}/${role}-0000000${n}-0000-4000-8000-000000000000.ready`
    io.writeTextFileSync(path, '1\n')
    io.utimeSync(path, at, at)
    return path
  }
  let mine = `${dir}/yak-work-00000001-0000-4000-8000-000000000000.ready`
  let gone = superseded(mine)
  let seen = [await gone()]
  file('yak-work', 1, 100)
  file('yak-work', 2, 50)
  file('yak-work-web', 3, 200)
  seen.push(await gone())
  file('yak-work', 4, 150)
  seen.push(await gone())
  assertEquals(seen, [
    undefined,
    undefined,
    'yak-work-00000004-0000-4000-8000-000000000000.ready became ready 50000 ms after yak-work-00000001-0000-4000-8000-000000000000.ready',
  ])
})

// Writing a ready file moves its mtime more than once, so a look can meet its
// own file older and then newer.
test('a worker is never superseded by its own ready file', async () => {
  let dir = memory()
  let ready = `${dir}/yak-mail-boot.ready`
  await io.writeTextFile(ready, '')
  await io.utime(ready, 100, 100)
  let gone = superseded(ready)()
  io.utimeSync(ready, 200, 200)
  assertEquals(await gone, undefined)
})

test('a handoff worker leaves after the boot instance comes back ready', async () => {
  let dir = memory()
  let boot = `${dir}/yak-work-boot.ready`
  let peer = `${dir}/yak-work-${crypto.randomUUID()}.ready`
  for (let [path, at] of [[boot, 100], [peer, 200]] as const) {
    await io.writeTextFile(path, '1\n')
    await io.utime(path, at, at)
  }
  assertEquals(!!await superseded(boot)(), true)
  assertEquals(!!await superseded(peer)(), false)
  await io.utime(boot, 300, 300)
  assertEquals(!!await superseded(peer)(), true)
})

test('a web leaves once, after a newer instance of its role is ready', async () => {
  let dir = memory()
  let peer = `${dir}/yak-web-${crypto.randomUUID()}.ready`
  let back = `${dir}/yak-web-${crypto.randomUUID()}.ready`
  await io.writeTextFile(peer, '1\n')
  await io.utime(peer, 100, 100)
  let stops = 0
  let left = Promise.withResolvers<void>()
  let unwatch = leaving(peer, () => {
    stops++
    left.resolve()
  }, 5)
  await new Promise((done) => setTimeout(done, 30))
  let before = stops
  await io.writeTextFile(back, '1\n')
  await io.utime(back, 200, 200)
  await left.promise
  await new Promise((done) => setTimeout(done, 30))
  unwatch()
  assertEquals([before, stops], [0, 1])
})
