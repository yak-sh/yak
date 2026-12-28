import { equal, test } from '@yaks/testing'
import { appFile, moduleServed, reporting } from './app-file.ts'
import { assetRedirect } from './release-asset.ts'

let name = 'a'.repeat(64)

// A walled page (a sandboxed app, a draft's preview) has an opaque origin, so
// a module it loads from its own host is fetched cross-origin, under CORS.
test('a compiled module and the move to it are readable from a walled page', async () => {
  let req = new Request(`https://ada.yaks.app/media-file.js?v=${name}`)
  let module = await moduleServed(req, new Response('export {}'), false)
  equal(module?.headers.get('access-control-allow-origin'), '*')
  equal(module?.headers.get('access-control-allow-credentials'), null)
  let moved = assetRedirect(
    new Request('https://ada.yaks.app/media-file.js'),
    '/',
    '/media-file.js',
    {
      sha: 'b',
      original: 'c',
      type: 'text/javascript',
      public: true,
      module: name,
    },
    {},
  )
  equal(moved.status, 307)
  equal(moved.headers.get('location'), `/media-file.js?v=${name}`)
  equal(moved.headers.get('access-control-allow-origin'), '*')
})

// A script's own address (its re-export of the module at `?v=`) is a file
// like any other: shared, it is readable from a walled page; a worker's
// answer keeps its own headers.
test('a shared file is readable from a walled page', async () => {
  let answer = async (shared: boolean, fromWorker: boolean) =>
    (await appFile(
      new Request('https://ada.yaks.app/media-file.js'),
      '/media-file.js',
      '/',
      { time: (_, run) => run(), include() {} },
      {
        read: () =>
          Promise.resolve(
            new Response('export * from "./media-file.js?v=a"\n', {
              headers: { 'content-type': 'text/javascript' },
            }),
          ),
        cache: 'no-cache',
        shared,
        rooted: true,
        fromWorker,
        missing: () => new Response(null, { status: 404 }),
        unwritten: () => Promise.resolve(null),
        links: () => Promise.reject(new Error('no links')),
        manifest: (got) => Promise.resolve(got),
        iconCache: () => Promise.resolve('no-cache'),
        refresh() {},
        weave: (page) => Promise.resolve(page),
        copy: null,
      },
    ))?.headers.get('access-control-allow-origin') ?? null
  equal(await answer(true, false), '*')
  equal(await answer(false, false), null)
  equal(await answer(true, true), null)
})

test("an app's service worker is allowed no scope past its mount", () => {
  let allowed = (scope: string, at: string) =>
    reporting(
      new Response('', { headers: { 'service-worker-allowed': scope } }),
      new Request(`https://ada.yaks.app${at}sw.js`),
      at,
      null,
    ).headers.get('service-worker-allowed')
  equal(
    [
      allowed('/', '/box/'),
      allowed('../', '/box/'),
      allowed('https://bob.yaks.app/box/', '/box/'),
      allowed('/box/', '/box/'),
      allowed('/', '/'),
    ],
    [null, null, null, '/box/', '/'],
  )
})
