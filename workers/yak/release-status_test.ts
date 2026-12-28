import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import * as apps from './apps.ts'
import { stamp } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'

let bytes = (s: string) => new TextEncoder().encode(s)
let doc = (type = 'string') => ({
  $defs: { note: { type: 'object', properties: { text: { type } } } },
})

// Seed this case's directory and immutable releases before timing its reads.
let vocabRelease = await (async () => {
  let scenario = platform()
  let { env, files } = scenario
  let { app } = await seeded(env)
  files.held.set('sha/old', bytes(JSON.stringify(doc())))
  files.held.set(
    'sha/new',
    bytes(
      '$defs:\n  note:\n    type: object\n    properties:\n      text:\n        type: number\n',
    ),
  )
  let releases = [
    { version: 1, files: { 'vocab.json': 'old', 'index.html': 'one' } },
    { version: 2, files: { 'vocab.yml': 'new', 'index.html': 'two' } },
    { version: 3, files: { 'vocab.yml': 'new', 'index.html': 'three' } },
    {
      version: 4,
      files: { 'vocab.json': 'old', 'index.html': 'one' },
      reload: 'required',
    },
  ]
  await stamp(env, {
    entities: releases.map((v) => ({
      entity: { eid: crypto.randomUUID() },
      deploy: { app: app.eid, ...v, files: JSON.stringify(v.files) },
    })),
  })
  let current = (version: number) =>
    stamp(env, {
      entities: [{ entity: { eid: app.eid }, app: { version } }],
    })
  return { scenario, env, files, app, current }
})()
test('release door reads immutable JSON/YAML vocab, caches pairs, and follows the fresh app version', async () => {
  await using _scenario = vocabRelease.scenario
  let { env, files, current } = vocabRelease
  let get = async (version: number) => {
    let res = await apps.fetch(
      visit(`/cookbook/api/release?version=${version}`),
      env,
    )
    assertEquals(res.status, 200)
    assertEquals(res.headers.get('cache-control'), 'no-store')
    return res.json()
  }
  await current(2)
  assertEquals(await get(1), { version: 2, reload: 'required' })
  // The pair is already computed: immutable blobs need not be read again.
  files.held.delete('sha/old')
  files.held.delete('sha/new')
  assertEquals(await get(1), { version: 2, reload: 'required' })
  assertEquals(await get(2), { version: 2 })
  files.held.set(
    'sha/new',
    bytes(
      '$defs:\n  note:\n    type: object\n    properties:\n      text:\n        type: number\n',
    ),
  )
  await current(3)
  assertEquals(await get(2), { version: 3, reload: 'optional' })
  await current(4)
  // Rollback bytes identical to v1: neither a mark nor a changed number warns.
  assertEquals(await get(1), { version: 4 })
  files.held.set('sha/old', bytes(JSON.stringify(doc())))
  assertEquals(await get(2), { version: 4, reload: 'required' })
})

test('release door gates readers and validates the page version', async () => {
  await using scenario = platform()
  let { env } = scenario
  let { app } = await seeded(env)
  let get = (tail = '', method = 'GET') =>
    apps.fetch(visit(`/cookbook/api/release${tail}`, { method }), env)
  assertEquals((await get()).status, 400)
  assertEquals((await get('?version=1.5')).status, 400)
  assertEquals((await get('?version=-1')).status, 400)
  assertEquals((await get('?version=1', 'POST')).status, 405)
  assertEquals((await get('?version=0')).status, 404)
  await stamp(env, {
    entities: [{ entity: { eid: app.eid }, app: { access: 'private' } }],
  })
  assertEquals((await get('?version=1')).status, 401)
})

// Seed this case's directory and immutable releases before timing its reads.
let requiredRelease = await (async () => {
  let scenario = platform()
  let { env, files } = scenario
  let { app } = await seeded(env)
  files.held.set('sha/words', bytes(JSON.stringify(doc())))
  await stamp(env, {
    entities: [1, 2, 3].map((version) => ({
      entity: { eid: crypto.randomUUID() },
      deploy: {
        app: app.eid,
        version,
        files: JSON.stringify({
          'vocab.json': 'words',
          'index.html': String(version),
        }),
        ...(version == 2 ? { reload: 'required' } : {}),
      },
    })),
  })
  await stamp(env, {
    entities: [{ entity: { eid: app.eid }, app: { version: 3 } }],
  })
  return { scenario, env, files, app }
})()
test('crossing a required release raises the reload level even with equal vocab and only cosmetic file changes', async () => {
  await using _scenario = requiredRelease.scenario
  let { env, app } = requiredRelease
  let get = async (version: number) => {
    let res = await apps.fetch(
      visit(`/cookbook/api/release?version=${version}`),
      env,
    )
    assertEquals(res.status, 200)
    return res.json()
  }
  assertEquals(await get(1), { version: 3, reload: 'required' })
  // The mark on the page's own release is not crossed.
  assertEquals(await get(2), { version: 3, reload: 'optional' })
  await stamp(env, {
    entities: [{ entity: { eid: app.eid }, app: { version: 1 } }],
  })
  assertEquals(await get(3), { version: 1, reload: 'required' })
})

test('the hot release check sends a file-hash update plan while older clients still see the reload level', async () => {
  await using scenario = platform()
  let { env } = scenario
  let { app } = await seeded(env)
  let releases = [
    { 'index.html': 'one', 'style.css': 'one', 'main.js': 'one' },
    { 'index.html': 'one', 'style.css': 'two', 'main.js': 'one' },
    {
      'index.html': 'one',
      'style.css': 'two',
      'main.js': 'one',
      'copy.json': 'one',
    },
    {
      'index.html': 'one',
      'style.css': 'two',
      'main.js': 'two',
      'copy.json': 'one',
    },
  ]
  await stamp(env, {
    entities: releases.map((files, i) => ({
      entity: { eid: crypto.randomUUID() },
      deploy: { app: app.eid, version: i + 1, files: JSON.stringify(files) },
    })),
  })
  let get = async (was: number, version: number, hot = true) => {
    await stamp(env, {
      entities: [{ entity: { eid: app.eid }, app: { version } }],
    })
    let { scripts, ...said } = await (await apps.fetch(
      visit(`/cookbook/api/release?version=${was}${hot ? '&hot=1' : ''}`),
      env,
    )).json()
    // The hot check names the page scripts this deploy weaves.
    assertEquals(typeof scripts, hot ? 'string' : 'undefined')
    return said
  }
  assertEquals(await get(1, 2), {
    version: 2,
    reload: 'optional',
    update: {
      styles: true,
      scripts: [],
      edits: [{ path: 'style.css', sha: 'two' }],
    },
  })
  assertEquals(await get(2, 3), {
    version: 3,
    reload: 'optional',
    update: {
      styles: false,
      scripts: [],
      edits: [{ path: 'copy.json', sha: 'one' }],
    },
  })
  assertEquals(await get(3, 4), {
    version: 4,
    reload: 'optional',
    update: { styles: false, scripts: ['main.js'], edits: [] },
  })
  assertEquals(await get(3, 4, false), { version: 4, reload: 'optional' })
})
