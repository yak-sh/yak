import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert'
import { edged, fetch as serve } from './apps.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { preparedPlatform as platform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { declared } from './testing.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, as, SECRET } from '../../packages/identity/testing.ts'
import { releaseFiles } from '../../packages/release/testing.ts'
import type { Serving } from '@yaks/platform/file-rules'
import { releasesPrefix } from '@yaks/blob/file-root'
import { digest } from '@yaks/graph/sha256'
import { addressed } from '@yaks/platform/versions'
import {
  encode,
  META,
  type ReleaseView,
  releaseView,
} from '@yaks/platform/release-index'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Env } from './env.ts'
import { handler } from './kernel.ts'

let serving = async (access = 'public', bindings: Partial<Env> = {}) => {
  let { env, dir } = platform(SECRET, { BUILDER: operators, ...bindings })
  let { app, space } = await seeded(env, access, dir)
  let sourceOf = () => releasesPrefix(space, app) + crypto.randomUUID()
  let version = 0
  let select = async (source: string, view?: ReleaseView | null) => {
    let next = { source, version: ++version, worker: '' }
    await declared(env, space, { ...app, ...next })
    await dir.stamp({
      entities: [{
        entity: { eid: app.eid },
        app: next,
        release_view: view ?? null,
      }],
    })
  }
  let release = async (files: Record<string, string>, config: Serving = {}) => {
    let source = sourceOf()
    let { index } = await releaseFiles(env, source, files, config)
    await select(source, index && await releaseView(source, index, config))
  }
  return { app, dir, env, release, sourceOf, select }
}

test('a missing extensionless asset does not fall back to the app page', async () => {
  let { env, release } = await serving()
  await release({
    'index.html': '<h1>App page</h1>',
    kept: 'extensionless file',
  })
  let ask = (path: string, dest: string) =>
    serve(
      visit('/cookbook/' + path, {
        headers: { 'sec-fetch-dest': dest },
      }),
      env,
    )
  let page = await ask('null', 'document')
  assertEquals(page.status, 200)
  assertStringIncludes(await page.text(), '<h1>App page</h1>')
  let missing = await ask('null', 'image')
  assertEquals(missing.status, 404)
  await missing.body?.cancel()
  let moved = await ask('kept', 'image')
  assertEquals(moved.status, 307)
  let named = moved.headers.get('location')!
  assertMatch(named, /^\/cookbook\/api\/assets\/[^/]+\/kept$/)
  let kept = await serve(visit(named), env)
  assertEquals(kept.status, 200)
  assertEquals(await kept.text(), 'extensionless file')
})

test('Site reads a fresh release page through its directory route', async () => {
  let { bucket, gets } = memoryBucket()
  let { env, release } = await serving('public', { BLOBS: bucket })
  // Site has a cold isolate's release index cache over the same bucket.
  let edge = { ...env, BLOBS: { ...bucket } }
  for (let version of ['first release', 'second release']) {
    await release({
      'dist/index.html': `<h1>${version}</h1>`,
      'source.html': '<h1>source only</h1>',
    }, { assets: { directory: 'dist', not_found_handling: 'none' } })
    gets.length = 0
    let page = await edged(visit('/cookbook/'), edge)
    assertEquals(page.status, 200)
    assertStringIncludes(await page.text(), `<h1>${version}</h1>`)
    let source = await edged(visit('/cookbook/source.html'), edge)
    assertEquals(source.status, 404)
    await source.body?.cancel()
    assertEquals(gets, [])
  }
})

test('a private app icon from an older release revalidates on both domains', async () => {
  let { app, dir, env, sourceOf, select } = await serving('private')
  let source = sourceOf()
  let domain = 'iconcache.example'
  let svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  let sha = await digest(svg)
  let key = addressed(sha)
  let raw = r2RawObjects(env.BLOBS)
  await raw.put(key, new TextEncoder().encode(svg))
  await raw.put(source + META, encode({ 'icon.svg': { key, sha } }))
  await select(source)
  await dir.stamp({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      hostname: { name: domain, serves: app.eid, stage: 'active' },
    }],
  })

  let cookie = await as(ADA)
  let cache = 'private, max-age=60, must-revalidate'
  for (
    let [host, path] of [
      ['ada.yaks.app', '/cookbook/icon.svg'],
      [domain, '/icon.svg'],
    ]
  ) {
    let get = (path: string, headers: Record<string, string>) =>
      handler.fetch(
        new Request(`https://${host}${path}`, {
          redirect: 'manual',
          headers,
        }),
        env,
      )
    let loaded = await get(path, { cookie })
    assertEquals(loaded.status, 200, host)
    assertEquals(loaded.headers.get('cache-control'), cache, host)
    assertEquals(await loaded.text(), svg, host)
    let tag = loaded.headers.get('etag')!
    assertMatch(tag, /^"[0-9a-f]+"$/)
    let held = await get(path, { cookie, 'if-none-match': tag })
    assertEquals(held.status, 304, host)
    assertEquals(held.headers.get('cache-control'), cache, host)
    assertEquals(await held.text(), '')
    let signedOut = await get(path, { 'if-none-match': tag })
    assertEquals(signedOut.status, 404, host)
    await signedOut.body?.cancel()

    let moved = await get(path, { cookie, 'sec-fetch-dest': 'image' })
    let named = moved.headers.get('location')!
    assertEquals(moved.status, 307)
    assertEquals(
      named,
      path.replace('/icon.svg', `/api/assets/${sha}/icon.svg`),
    )
    let file = await get(named, { cookie })
    assertEquals(
      file.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
    assertEquals(await file.text(), svg)
  }
})

test('a released page loads its stylesheet and what it imports as one file', async () => {
  let { env, release } = await serving()
  await release({
    'index.html': '<head><link rel="stylesheet" href="ui/all.css"></head>',
    'ui/all.css': "@import './a.css';.B{top:0}",
    'ui/a.css': '.A{background:url(dot.svg)}',
    'ui/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  })
  let html = await (await serve(visit('/cookbook/'), env)).text()
  let href = /<link rel="stylesheet" href="([^"]+all\.css)">/.exec(html)![1]
  assertEquals(html.includes('as="style"'), false)
  let sheet = await serve(visit(href), env)
  assertEquals(sheet.status, 200)
  assertStringIncludes(sheet.headers.get('cache-control')!, 'immutable')
  let css = await sheet.text()
  assertMatch(css, /\.A\{[^}]*\}\s*\.B\{top:0\}/)
  let dot = /url\(["']?([^"')]+)/.exec(css)![1]
  let at = new URL(dot, new URL(href, 'https://a.test')).pathname
  let picture = await serve(visit(at), env)
  assertEquals(picture.status, 200)
  await picture.body?.cancel()
})
