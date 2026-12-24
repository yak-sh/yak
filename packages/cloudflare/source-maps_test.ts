// A deploy keeps its bundle's maps under its Worker and commit, sources named
// from the repository and their text left out; a reader finds a version's
// commit in its message and reads them back.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import * as io from '@yaks/file/io'
import { join } from 'node:path'
import { bucket } from './r2.ts'
import { keepMaps, keptMaps, mapsKey, unpacked } from './source-maps.ts'

let sha = 'a'.repeat(40)
let env = { CF_ACCOUNT: 'acc', WORKERS_API: 'https://cf.test' }

test('a kept bundle reads back by its version, and an unkept one says why', async () => {
  let root = io.makeTempDirSync()
  let dir = join(root, 'workers/yak/.kernel-1')
  io.mkdirSync(dir, { recursive: true })
  io.writeTextFileSync(
    join(dir, 'chunk-A.js.map'),
    JSON.stringify({
      version: 3,
      sources: ['../../../packages/a.ts', '../store.ts'],
      sourcesContent: ['big', 'text'],
      names: ['f'],
      mappings: 'AAAA',
    }),
  )
  io.writeTextFileSync(join(dir, 'chunk-A.js'), 'f()')
  let objects = new Map<string, Uint8Array<ArrayBuffer>>()
  let was = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    let path = decodeURIComponent(new URL(url).pathname)
    let version = path.match(/versions\/(v\d)$/)?.[1]
    if (version) {
      let message = version == 'v1' ? `inputs:x\n${sha}\ngraph:y` : 'a rollback'
      return Response.json({
        success: true,
        result: { annotations: { 'workers/message': message } },
      })
    }
    let key = path.split('/objects/')[1]
    if (init?.method == 'PUT') {
      objects.set(
        key,
        new Uint8Array(await new Response(init.body).arrayBuffer()),
      )
      return Response.json({ success: true, result: {} })
    }
    let held = objects.get(key)
    return held ? new Response(held) : new Response(null, { status: 404 })
  }) as typeof fetch
  try {
    let blobs = bucket(env, 'blobs', {})
    assertEquals(await keepMaps(blobs, 'yak-store', sha, dir, root), 1)
    assertEquals([...objects.keys()], [mapsKey('yak-store', sha)])
    let read = keptMaps(env, 'blobs', () => Promise.resolve({}))
    assertEquals(await read('yak-store', 'v1'), {
      sha,
      maps: {
        'chunk-A.js': {
          version: 3,
          sources: ['packages/a.ts', 'workers/yak/store.ts'],
          names: ['f'],
          mappings: 'AAAA',
        },
      },
    })
    // Staging's bundle differs from it by one module, and reads back whole.
    io.writeTextFileSync(
      join(dir, 'chunk-B.js.map'),
      JSON.stringify({ version: 3, sources: ['b.ts'], mappings: 'BBBB' }),
    )
    await keepMaps(blobs, 'store-staging', sha, dir, root, 'yak-store')
    let own = await unpacked(objects.get(mapsKey('store-staging', sha))!)
    assertEquals(Object.keys(own.own), ['chunk-B.js'])
    let whole = await read('store-staging', 'v1')
    assertEquals('maps' in whole && Object.keys(whole.maps), [
      'chunk-A.js',
      'chunk-B.js',
    ])
    assertEquals(await read('yak-store', 'v2'), {
      missing: "yak-store v2's message names no commit",
    })
    assertEquals(await read('yak-front', 'v1'), {
      missing: `no maps kept for yak-front at ${sha}`,
    })
  } finally {
    globalThis.fetch = was
    io.removeSync(root, { recursive: true })
  }
})
