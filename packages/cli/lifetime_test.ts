// File removal and replacement, or the starter's end, end a worker's reason
// to serve.
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { leaving, lifetime, superseded } from './lifetime.ts'

let dir = await Deno.makeTempDir({ prefix: 'yak-lifetime-' })
let results: boolean[] = []
try {
  let path = `${dir}/graph.db`
  await Deno.writeTextFile(path, '')
  let lives = await lifetime(path)
  results.push(await lives())
  await Deno.rename(path, `${dir}/old.db`)
  await Deno.writeTextFile(path, '')
  results.push(await lives())
  let replaced = await lifetime(path)
  await Deno.remove(path)
  results.push(await replaced())
} finally {
  await Deno.remove(dir, { recursive: true })
}
test('worker lifetime ends on graph replacement or removal', () => {
  assertEquals(results, [true, false, false])
})

let tethered = async (end: (w: WritableStream<Uint8Array>) => unknown) => {
  let { readable, writable } = new TransformStream<Uint8Array>()
  let lives = await lifetime(':memory:', readable)
  let before = await lives()
  await end(writable)
  await new Promise((done) => setTimeout(done, 0))
  return [before, await lives()]
}
test('worker lifetime ends when its starter closes or drops the tether', async () => {
  assertEquals(await tethered((w) => w.close()), [true, false])
  assertEquals(await tethered((w) => w.abort()), [true, false])
})

// A worker leaves once a newer one of its role is ready, and only then.
test('a worker ends once a newer instance of its role is ready', async () => {
  let dir = await Deno.makeTempDir({ prefix: 'yak-superseded-' })
  let file = (role: string, n: number, at: number) => {
    let path = `${dir}/${role}-0000000${n}-0000-4000-8000-000000000000.ready`
    Deno.writeTextFileSync(path, '1\n')
    Deno.utimeSync(path, at, at)
    return path
  }
  try {
    let mine = `${dir}/yak-work-00000001-0000-4000-8000-000000000000.ready`
    let gone = superseded(mine)
    let seen = [await gone()]
    file('yak-work', 1, 100)
    file('yak-work', 2, 50)
    file('yak-work-web', 3, 200)
    seen.push(await gone())
    file('yak-work', 4, 150)
    seen.push(await gone())
    assertEquals(seen, [false, false, true])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a handoff worker leaves after the boot instance comes back ready', async () => {
  let dir = await Deno.makeTempDir({ prefix: 'yak-superseded-boot-' })
  try {
    let boot = `${dir}/yak-work-boot.ready`
    let peer = `${dir}/yak-work-${crypto.randomUUID()}.ready`
    for (let [path, at] of [[boot, 100], [peer, 200]] as const) {
      await Deno.writeTextFile(path, '1\n')
      await Deno.utime(path, at, at)
    }
    assertEquals(await superseded(boot)(), true)
    assertEquals(await superseded(peer)(), false)
    await Deno.utime(boot, 300, 300)
    assertEquals(await superseded(peer)(), true)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a web leaves once, after a newer instance of its role is ready', async () => {
  let dir = await Deno.makeTempDir({ prefix: 'yak-leaving-' })
  try {
    let peer = `${dir}/yak-web-${crypto.randomUUID()}.ready`
    let back = `${dir}/yak-web-${crypto.randomUUID()}.ready`
    await Deno.writeTextFile(peer, '1\n')
    await Deno.utime(peer, 100, 100)
    let stops = 0
    let left = Promise.withResolvers<void>()
    let unwatch = leaving(peer, () => {
      stops++
      left.resolve()
    }, 5)
    await new Promise((done) => setTimeout(done, 30))
    let before = stops
    await Deno.writeTextFile(back, '1\n')
    await Deno.utime(back, 200, 200)
    await left.promise
    await new Promise((done) => setTimeout(done, 30))
    unwatch()
    assertEquals([before, stops], [0, 1])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})
