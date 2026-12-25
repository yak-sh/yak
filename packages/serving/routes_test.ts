// A meta-stack's apps at `/<app>/`: which child is asked, at what path, and
// what it is told of the caller.
import { equal, test } from '@yaks/testing'
import { handler } from '@yaks/api/routes'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { type Hosting, routes } from './routes.ts'

let text = { type: 'string' }
let vocab = loadVocab([{
  $defs: {
    space: { component: true, type: 'object', properties: { slug: text } },
    app: {
      component: true,
      type: 'object',
      properties: { slug: text, space: text, access: text, store: text },
    },
    trashed: { component: true, type: 'object', properties: {} },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 's' }, space: { slug: 'ada' } },
  {
    entity: { eid: 'a' },
    app: { slug: 'menu', space: 's', access: 'private' },
  },
  { entity: { eid: 'b' }, app: { slug: 'shop', space: 's', access: 'public' } },
  { entity: { eid: 'c' }, app: { slug: 'gone', space: 's' }, trashed: {} },
])

let asked: { child: string; req: Request }[] = []
let host = {
  graph: g,
  vocab,
  me: 'me',
  config: { plugins: [], person: 'ada', stacks: { app: { plugins: [] } } },
  who: (req: { headers: Pick<Headers, 'get'> }) =>
    req.headers.get('x-link') ? { via: 'link' } : { via: 'me' },
  children: {
    here: {
      child: (kind: string, name: string) => ({
        fetch: (req: Request) => {
          asked.push({ child: `${kind} ${name}`, req })
          return Promise.resolve(new Response('child'))
        },
      }),
    },
  },
} as unknown as Hosting
let serve = handler({
  graph: g,
  who: () => null,
  routes: [
    { method: 'GET', path: '/*', handle: () => new Response('box') },
    ...routes(host),
  ],
})
let get = (path: string, init?: RequestInit) =>
  serve(new Request(`http://box.test${path}`, init))

test('an app is asked at its path below its slug, told its mount and its owner', async () => {
  let res = await get('/menu/api/query?.doc', {
    headers: {
      cookie: 'secret=1',
      authorization: 'Bearer secret',
      'x-yak-person': 'mallory',
      'x-yak-kernel': '1',
    },
  })
  equal(await res.text(), 'child')
  let { child, req } = asked.at(-1)!
  equal(child, 'app ada/menu')
  equal(req.url, 'http://box.test/api/query?.doc')
  let told = (h: string) => req.headers.get(h)
  equal(
    ['mount', 'address', 'app', 'access', 'person', 'role', 'kernel']
      .map((h) => told(`x-yak-${h}`)),
    [
      '/menu/',
      'http://box.test/menu/api/query?.doc',
      'a',
      'private',
      'ada',
      'owner',
      null,
    ],
  )
  equal([told('cookie'), told('authorization')], [null, null])
})

test('a write keeps its body and method', async () => {
  await get('/menu/api/apply', { method: 'POST', body: '[]' })
  let { req } = asked.at(-1)!
  equal([req.method, await req.text()], ['POST', '[]'])
})

test('a caller through a link is a stranger: a private app is closed to them', async () => {
  let headers = { 'x-link': '1', 'x-yak-person': 'ada', 'x-yak-role': 'owner' }
  equal((await get('/menu/', { headers })).status, 403)
  equal((await get('/shop/', { headers })).status, 200)
  let { req } = asked.at(-1)!
  equal(
    [req.headers.get('x-yak-person'), req.headers.get('x-yak-role')],
    [null, null],
  )
})

test('a page elsewhere writes nothing', async () => {
  let before = asked.length
  let res = await get('/shop/api/apply', {
    method: 'POST',
    headers: { origin: 'https://evil.test' },
    body: '[]',
  })
  equal([res.status, asked.length], [403, before])
})

test('a slug alone moves to its folder, and what no app is at passes', async () => {
  let res = await get('/menu?x=1')
  equal([res.status, res.headers.get('location')], [301, '/menu/?x=1'])
  for (let path of ['/gone/', '/other/page', '/T-9', '/']) {
    equal(await (await get(path)).text(), 'box')
  }
})
