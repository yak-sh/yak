import { equal, test } from '@yaks/testing'
import { address, relative, root, signIn } from './request.ts'

let asked = (url: string, headers: Record<string, string>) =>
  relative(new Request(url, { headers }))

test('signing in is on the app’s own page and returns to the address asked', () => {
  let cases: [string, Record<string, string>, string][] = [
    [
      'https://print.example/studio/new?x=1',
      { 'x-yak-mount': '/', 'x-yak-app': 'preview' },
      'https://print.example/_yaks/signin',
    ],
    [
      'https://ada.yaks.app/preview/studio/new?x=1',
      { 'x-yak-app': 'preview' },
      'https://ada.yaks.app/preview/_yaks/signin',
    ],
    [
      'https://yaks.app/studio/new?x=1',
      { 'x-yak-mount': '/', 'x-yak-app': 'site' },
      'https://yaks.app/login',
    ],
  ]
  for (let [url, headers, page] of cases) {
    let to = new URL(signIn(asked(url, headers)))
    equal(to.origin + to.pathname, page)
    equal(to.searchParams.get('return'), url)
  }
})

test('signing in returns to a page named for it', () => {
  let request = asked('https://print.example/api/order', {
    'x-yak-mount': '/',
  })
  let to = new URL(signIn(request, root(request)))
  equal(to.pathname, '/_yaks/signin')
  equal(to.searchParams.get('return'), 'https://print.example/')
})

// What a released Worker calls, with no request to read the app's root from.
test('signing in from a page alone is yaks.app’s login', () => {
  let page = address(asked('https://print.example/studio', {}))
  let to = new URL(signIn(page))
  equal(to.origin + to.pathname, 'https://yaks.app/login')
  equal(to.searchParams.get('return'), 'https://print.example/studio')
})

test('mount normalization preserves legacy capability query and request body', async () => {
  let input = new Request(
    'https://checks.yaks.app/preview/mcp?access_token=kept',
    {
      method: 'POST',
      body: JSON.stringify({ order: 'kept' }),
      headers: {
        'x-yak-mount': '/preview/',
        'x-yak-app': 'preview',
        'x-yak-via': 'browser',
      },
    },
  )
  let output = relative(input)
  equal(new URL(output.url).pathname, '/mcp')
  equal(new URL(output.url).searchParams.get('access_token'), 'kept')
  equal(await output.json(), { order: 'kept' })
  equal(output.headers.get('x-yak-via'), 'browser')
  equal(output.headers.get('x-yak-address'), input.url)
})

test('root-mounted custom domains retain their public route', () => {
  let output = relative(
    new Request('https://print.example/receipt?order=kept', {
      headers: { 'x-yak-mount': '/', 'x-yak-app': 'preview' },
    }),
  )
  equal(new URL(output.url).pathname, '/receipt')
})
