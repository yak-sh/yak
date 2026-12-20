import { equal, test } from '@yaks/testing'
import { moduleServed } from './app-file.ts'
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
