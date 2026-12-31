import { equal, test } from '@yaks/testing'
import { objectCopy } from './storage.ts'

test('the copy is a single object that a fresh reader can load', async () => {
  let body: string | undefined
  let send: typeof fetch = (input, init) => {
    let url = new URL(String(input))
    let headers = new Headers(init?.headers)
    if (url.hostname == 'metadata.google.internal') {
      equal(headers.get('Metadata-Flavor'), 'Google')
      return Promise.resolve(Response.json({ access_token: 'fake-token' }))
    }
    equal(url.hostname, 'storage.googleapis.com')
    equal(headers.get('Authorization'), 'Bearer fake-token')
    if (init?.method == 'POST') {
      equal(url.pathname, '/upload/storage/v1/b/test/o')
      equal(url.searchParams.get('name'), 'redirect.json')
      body = String(init.body)
      return Promise.resolve(new Response(null, { status: 200 }))
    }
    equal(url.pathname, '/storage/v1/b/test/o/redirect.json')
    equal(url.searchParams.get('alt'), 'media')
    return Promise.resolve(new Response(body, { status: body ? 200 : 404 }))
  }
  let names = { 'example.net': 'www.example.net' }
  let first = objectCopy('test', 'redirect.json', send)
  equal(await first.read(), undefined)
  await first.keep(names)
  equal(await objectCopy('test', 'redirect.json', send).read(), names)
})
