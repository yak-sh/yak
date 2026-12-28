// Where a page asks whether the bundle it runs is still the one served.
import { bundle } from '@yaks/cli/page'
import { equal, ok, test } from '@yaks/testing'
import { tagged } from './outlived.ts'

test('a mounted page asks for the tag of the script it runs', async () => {
  let asked: unknown[] = []
  let get = ((url: string, init: RequestInit) => {
    asked.push([init.method, url])
    return Promise.resolve(new Response(null, { headers: { etag: 'W/"a"' } }))
  }) as typeof fetch
  let mount = 'https://yaks.app/admin/_web/web/directory-inspector.js'
  equal(await tagged(get, `${mount}?v=1`)(), '"a"')
  equal(asked, [['HEAD', `${mount}?tag`]])
})

test('a refused or unanswered tag is unknown, and code from disk asks nothing', async () => {
  let url = 'https://yaks.app/web/app.js'
  let gone = () => Promise.resolve(new Response(null, { status: 404 }))
  let dropped = () => Promise.reject(new TypeError('Failed to fetch'))
  let asked = 0
  let counted = () => (asked++, gone())
  equal(await tagged(gone, url)(), null)
  equal(await tagged(dropped, url)(), null)
  equal(await tagged(counted, 'file:///web/outlived.ts')(), null)
  equal(asked, 0)
})

test('the bundled module still reads its own address', async () => {
  let code = await bundle(new URL('./outlived.ts', import.meta.url))
  ok(code.includes('import.meta.url'))
})
