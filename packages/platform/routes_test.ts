// The route table as data: hostname + path in, (space, app, path) out.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  admitted,
  aimedAt,
  apexMark,
  askable,
  enabling,
  foreign,
  GRANT,
  guarded,
  hostOf,
  managed,
  onZone,
  ORIGIN,
  paged,
  platform,
  previewWaiting,
  route,
  sameOrigin,
  shared,
  spaced,
} from './routes.ts'

let cases: [string, string, ReturnType<typeof route>][] = [
  ['yaks.app', '/', { space: null, app: null, path: '/' }],
  ['yaks.app', '/login', { space: null, app: null, path: '/login' }],
  ['yak.workers.dev', '/x', { space: null, app: null, path: '/x' }],
  ['127.0.0.1', '/', { space: null, app: null, path: '/' }],
  ['jeff.yaks.app', '/', { space: 'jeff', app: null, path: '/' }],
  ['jeff.yaks.app', '/recipes', { space: 'jeff', app: 'recipes', path: '' }],
  ['jeff.yaks.app', '/recipes/', { space: 'jeff', app: 'recipes', path: '/' }],
  ['jeff.yaks.app', '/recipes/api/query', {
    space: 'jeff',
    app: 'recipes',
    path: '/api/query',
  }],
  ['jeff.yaks.app', '/Not_A_Slug/x', {
    space: 'jeff',
    app: null,
    path: '/Not_A_Slug/x',
  }],
  // two levels down is nobody's space; neither is another domain
  ['a.b.yaks.app', '/', { space: null, app: null, path: '/' }],
  ['example.com', '/', { space: null, app: null, path: '/' }],
]

test('route: hostname and path name the space, app, and the rest', () => {
  for (let [host, path, want] of cases) {
    assertEquals(route(host, path), want, `${host}${path}`)
  }
})

// Where a domain of someone's own is served from (T-34596): the address the
// place it names already has on our zone. A space's domain is the space's own
// hostname with the path untouched — which is the same address `route` above
// reads, so the two forms are one rule and not two — and an app's is that
// app's prefix, mounted at the domain's root.
test('aimedAt: a domain is carried to the address of what it serves', () => {
  assertEquals(aimedAt('jeff', null, '/'), {
    host: 'jeff.yaks.app',
    pathname: '/',
    mount: null,
  })
  assertEquals(aimedAt('jeff', null, '/recipes/menu.html'), {
    host: 'jeff.yaks.app',
    pathname: '/recipes/menu.html',
    mount: null,
  })
  assertEquals(aimedAt('jeff', 'recipes', '/menu.html'), {
    host: 'jeff.yaks.app',
    pathname: '/recipes/menu.html',
    mount: '/',
  })
  // And the route that address takes is the one every other request takes.
  let space = aimedAt('jeff', null, '/recipes/')
  assertEquals(route(space.host, space.pathname), {
    space: 'jeff',
    app: 'recipes',
    path: '/',
  })
})

test('hostOf: unconfigured requests ignore x-yak-host', () => {
  for (
    let host of [
      'localhost',
      '127.0.0.1',
      '[::1]',
      'space.localhost',
      'yak.workers.dev',
      'version-yak.workers.dev',
      'yaks.app',
      'maya.yaks.app',
      'customer.example',
    ]
  ) {
    assertEquals(
      hostOf(
        new Request(`http://${host}/`, {
          headers: { 'x-yak-host': 'jeff.yaks.app' },
        }),
      ),
      host,
    )
  }
})

test('hostOf: explicit local development overrides only loopback', () => {
  let at = (url: string, host?: string) =>
    hostOf(
      new Request(url, { headers: host ? { 'x-yak-host': host } : {} }),
      { LOCAL_DEV: '1' },
    )
  assertEquals(at('http://127.0.0.1:8787/', 'Jeff.yaks.app'), 'jeff.yaks.app')
  assertEquals(at('http://[::1]:8787/', 'jeff.yaks.app'), 'jeff.yaks.app')
  assertEquals(at('http://space.localhost/', 'jeff.yaks.app'), 'jeff.yaks.app')
  assertEquals(
    at('http://yak.workers.dev/', 'jeff.yaks.app'),
    'yak.workers.dev',
  )
  assertEquals(at('http://127.0.0.1:8787/'), '127.0.0.1')
  assertEquals(at('https://yaks.app/', 'jeff.yaks.app'), 'yaks.app')
  assertEquals(at('https://maya.yaks.app/', 'jeff.yaks.app'), 'maya.yaks.app')
  assertEquals(
    at('https://customer.example/', 'jeff.yaks.app'),
    'customer.example',
  )
  for (let LOCAL_DEV of ['0', 'true', '']) {
    assertEquals(
      hostOf(
        new Request('http://localhost/', {
          headers: { 'x-yak-host': 'jeff.yaks.app' },
        }),
        { LOCAL_DEV },
      ),
      'localhost',
    )
  }
})

// Which hostnames the directory is asked about at all (T-33037): only ones
// the platform does not already answer on, so every address that exists today
// is decided without a read.
test("foreign: someone else's hostname, and nothing of ours", () => {
  let cases: [string, boolean][] = [
    ['herbusiness.com', true],
    ['www.herbusiness.com', true],
    ['yaks.app', false],
    ['jeff.yaks.app', false],
    // Two levels down was the apex before custom domains and still is — and
    // it is where the fallback origin lives, so it is never a customer's.
    ['a.b.yaks.app', false],
    [ORIGIN, false],
    ['127.0.0.1', false],
    ['localhost', false],
    ['yak.workers.dev', true],
  ]
  for (let [host, want] of cases) assertEquals(foreign(host), want, host)
})

// The fallback origin is out of the space namespace by its shape: `route`
// reads everything before `.yaks.app` as a slug, and no slug holds a dot, so
// no space can ever be minted that shadows our own origin.
test('the fallback origin is no space', () => {
  assertEquals(route(ORIGIN, '/'), { space: null, app: null, path: '/' })
})

// What a sign-in is allowed to hand someone back to (T-32593). A stranger's
// address is not one of ours however it is spelled.
test('onZone: our own https hostnames, and nothing else', () => {
  let ours: [string, string | null][] = [
    ['https://jeff.yaks.app/notes/', 'https://jeff.yaks.app/notes/'],
    ['https://yaks.app/', 'https://yaks.app/'],
    ['https://JEFF.yaks.app/x?a=1', 'https://jeff.yaks.app/x?a=1'],
    ['http://jeff.yaks.app/notes/', null],
    ['https://yaks.app.example.com/', null],
    // A custom domain is a place we serve and still not a place we send
    // anyone back to (T-33037): the session cookie is this zone's, and the
    // guard against an open redirect stays pure.
    ['https://herbusiness.com/', null],
    ['https://example.com/?to=https://yaks.app/', null],
    // A bare path is our own zone by construction — it is what the platform's
    // own returns are spelled as — while a path that starts a hostname is not
    // a path at all. `/\` is `//` to a browser.
    ['/notes/', '/notes/'],
    ['/', '/'],
    ['//jeff.yaks.app/notes/', null],
    ['/\\evil.example/', null],
    ['javascript:alert(1)', null],
    ['', null],
  ]
  for (let [href, want] of ours) assertEquals(onZone(href), want, href)
})

// Whose `/.well-known/` it is (routes.ts `platform`): the place a site grants
// authority over its own name, so it belongs to whoever owns the name — us
// on `<space>.yaks.app`, the app on a custom domain.
test("platform: a grant on our name is not an app's to make", () => {
  let owned: [string, string, boolean][] = [
    // Our own hostnames: the whole prefix, because a list of the names that
    // grant authority is a thing to forget.
    ['jeff.yaks.app', '/.well-known/acme-challenge/tok', true],
    ['jeff.yaks.app', '/.well-known/pki-validation/ca3-0052.txt', true],
    ['jeff.yaks.app', '/.well-known/assetlinks.json', true],
    ['jeff.yaks.app', '/.well-known/apple-app-site-association', true],
    ['jeff.yaks.app', '/.well-known/security.txt', true],
    ['jeff.yaks.app', '/.well-known/', true],
    ['yaks.app', '/.well-known/openai-apps-challenge', true],
    // workers/yak identity.ts's own metadata is under the prefix too, and stays its
    // door's: the apex answers what it owns (index.ts).
    ['yaks.app', '/.well-known/oauth-authorization-server', true],
    // A grant is read at the root, so the same name under an app's own
    // prefix is that app's file and stays it.
    ['jeff.yaks.app', '/site/.well-known/acme-challenge/tok', false],
    // `robots.txt` is about the whole host and grants nobody anything, so it
    // is the app's — the line is authority, not scope.
    ['jeff.yaks.app', '/robots.txt', false],
    ['jeff.yaks.app', '/', false],
    // A customer's own domain is one app's outright, so the whole prefix is
    // the app's — no carve-out. Proving domain control to a third party,
    // Apple Pay's merchant association, App Links, `security.txt`: all of it
    // is what a domain is for, and our own renewal never depends on it,
    // because Cloudflare's edge answers a CA before this Worker runs.
    ['herbusiness.com', '/.well-known/acme-challenge/tok', false],
    ['herbusiness.com', '/.well-known/pki-validation/ca3-0052.txt', false],
    ['herbusiness.com', '/.well-known/assetlinks.json', false],
    [
      'herbusiness.com',
      '/.well-known/apple-developer-merchantid-domain-association',
      false,
    ],
    ['herbusiness.com', '/.well-known/security.txt', false],
  ]
  for (let [host, path, want] of owned) {
    assertEquals(platform(host, path), want, `${host}${path}`)
  }
})

// What the origin check guards (routes.ts `guarded`): every write but the
// OAuth provider's two CORS doors, every method where the graph answers, and
// every socket.
test('guarded: every write, and the graph doors, not the pages', () => {
  let doors: [string, string, boolean, boolean?][] = [
    ['GET', '/recipes/api/apply', true],
    ['GET', '/recipes/api/ws', true],
    ['GET', '/recipes/api/blob', true],
    ['GET', '/recipes/api/files/index.html', true],
    // A front page's own door, at a space's bare hostname (apps.ts `fetch`),
    // and a custom domain's, which is that same address before the router
    // rewrites it (index.ts `aimed`).
    ['GET', '/api/apply', true],
    ['GET', '/mcp', true],
    // Every write, named or not (T-37874): the forms the audit forged, the
    // drop door, and the money doors that once left a list (T-35357).
    ['POST', '/oauth/allow', true],
    ['POST', '/space/jeff/delete', true],
    ['POST', '/login/link', true],
    ['POST', '/connect', true],
    ['POST', '/deploy', true],
    ['POST', '/stripe/webhook', true],
    ['PUT', '/recipes/notes.txt', true],
    ['DELETE', '/anything', true],
    // The provider's own CORS doors, which read no cookie.
    ['POST', '/oauth/token', false],
    ['POST', '/oauth/register', false],
    ['GET', '/', false],
    ['HEAD', '/', false],
    ['OPTIONS', '/oauth/token', false],
    ['GET', '/space/jeff/delete', false],
    ['GET', '/recipes/', false],
    ['GET', '/recipes/api', false],
    ['GET', '/recipes/apiary/x', false],
    ['GET', '/recipes/photo.png', false],
    ['GET', '/mcp/claude', true],
    ['GET', '/mcpx', false],
    // Every socket, wherever it is aimed (T-704): the Operator's, under
    // `/manage`, among them.
    ['GET', '/manage/jeff/operator/ws', true, true],
    ['GET', '/manage/jeff', true, true],
    ['GET', '/manage/jeff', false],
  ]
  for (let [method, path, want, socket] of doors) {
    let req = new Request(`https://jeff.yaks.app${path}`, {
      method,
      headers: socket ? { upgrade: 'websocket' } : {},
    })
    assertEquals(guarded(req), want, `${method} ${path}`)
  }
})

// The line between spaces (routes.ts `sameOrigin`). Sibling spaces are
// same-site, so nothing but this tells them apart; an absent header is a
// client with no page behind it and keeps its door.
test('sameOrigin: the page that asked, at the host it asked', () => {
  let asked: [string, string | null, boolean][] = [
    ['jeff.yaks.app', null, true],
    ['jeff.yaks.app', 'https://jeff.yaks.app', true],
    ['jeff.yaks.app', 'https://JEFF.yaks.app', true],
    // A dev host talks http on a port, and neither is what isolates a space.
    ['jeff.yaks.app', 'http://jeff.yaks.app:8787', true],
    ['jeff.yaks.app', 'https://evil.yaks.app', false],
    // The platform's own pages, the dashboard's drop zone among them.
    ['jeff.yaks.app', 'https://yaks.app', true],
    ['jeff.yaks.app', 'https://www.yaks.app', false],
    ['jeff.yaks.app', 'https://jeff.yaks.app.example.com', false],
    ['jeff.yaks.app', 'https://example.com', false],
    // A sandboxed frame's opaque origin is a stranger, not an absence.
    ['jeff.yaks.app', 'null', false],
    ['jeff.yaks.app', 'not an origin', false],
    // A customer's own hostname, asking its own app's door (T-33037).
    ['herbusiness.com', 'https://herbusiness.com', true],
    ['herbusiness.com', 'https://evil.yaks.app', false],
  ]
  for (let [host, origin, want] of asked) {
    assertEquals(sameOrigin(host, origin), want, `${host} <- ${origin}`)
  }
})

// A form our own no-referrer page posts says `Origin: null`; the browser's
// Sec-Fetch-Site tells it from a sandboxed frame's.
test('a null origin is ours only where the browser says the post is same-origin', () => {
  let from = (site: string | null) => sameOrigin('yaks.app', 'null', {}, site)
  assertEquals(
    [from('same-origin'), from('same-site'), from('cross-site'), from(null)],
    [true, false, false, false],
  )
})

// The one exception to it (routes.ts `shared`): the read door, asked with GET.
// Everything a write could ride on is outside — including `/ws`, which reads
// but carries the write grant on the same socket.
test('shared: the read door, and nothing a write could ride on', () => {
  let doors: [string, string, boolean][] = [
    ['GET', '/recipes/api/query', true],
    ['HEAD', '/recipes/api/query', true],
    // A front page's own door, and a custom domain's before the rewrite.
    ['GET', '/api/query', true],
    ['POST', '/recipes/api/query', false],
    ['GET', '/recipes/api/apply', false],
    ['GET', '/recipes/api/ws', false],
    ['GET', '/recipes/api/graph', false],
    ['GET', '/recipes/api/who', false],
    ['GET', '/recipes/api/blob', false],
    ['GET', '/recipes/api/files/index.html', false],
    ['GET', '/mcp', false],
    // Not a door at all, and not this one's to open.
    ['GET', '/recipes/api/query/deeper', false],
    ['GET', '/a/b/api/query', false],
    ['GET', '/recipes/', false],
  ]
  for (let [method, path, want] of doors) {
    assertEquals(shared(method, path), want, `${method} ${path}`)
  }
})

// The sign-in door, asked from yak.sh (routes.ts `askable`), and from nowhere
// else that is not the page itself.
test('askable: asking for a code, from the pages of ours that ask', () => {
  let doors: [string, string, string | null, boolean][] = [
    ['POST', '/login', 'https://yak.sh', true],
    ['POST', '/login', 'https://YAK.SH', true],
    ['POST', '/login', 'https://evil.example', false],
    ['POST', '/login', 'https://yak.sh.evil.example', false],
    ['POST', '/login', 'null', false],
    ['POST', '/login', null, false],
    ['POST', '/login/code', 'https://yak.sh', false],
    ['GET', '/login', 'https://yak.sh', false],
  ]
  for (let [method, path, origin, want] of doors) {
    assertEquals(
      askable(method, path, origin),
      want,
      `${method} ${path} ${origin}`,
    )
  }
})

// A sandboxed app's page speaking to its own doors (./installs.ts): the token
// leads the app's path, or the path itself at a front page or on a domain.
test('paged: the token segment, where an app path starts', () => {
  let paths: [string, boolean][] = [
    ['/recipes/~abc.def/api/query', true],
    ['/recipes/~abc.def/', true],
    ['/recipes/~abc.def', true],
    ['/~abc.def/api/who', true],
    ['/recipes/api/query', false],
    ['/recipes/sub/~abc/api/query', false],
    ['/recipes/%7Eabc/api/query', false],
    ['/~/api/query', false],
    ['/recipes/~k3f9x2ab7q1z/api/query', true],
  ]
  for (let [path, want] of paths) assertEquals(paged(path), want, path)
})

test('testing integration context stays in the query before the modal hash', () => {
  assertEquals(
    enabling('/manage/ada/connections#google-calendar', ['google-calendar']),
    '/manage/ada/connections?enable=google-calendar#google-calendar',
  )
  assertEquals(
    enabling('/manage/ada/connections?q=crm#hubspot', ['hubspot']),
    '/manage/ada/connections?q=crm&enable=hubspot#hubspot',
  )
})

// A space's Dashboard is at its own address and its Operator under it
// (T-3702), and their old addresses send a person there; settings stay
// under Manage (D-473).
let ID = '0b5e6a52-3c1d-4f2e-9a8b-7c6d5e4f3a2b'
let addresses: [string, ReturnType<typeof managed>][] = [
  ['/ada', { space: 'ada', view: 'dashboard' }],
  ['/ada/operator', { space: 'ada', view: 'operator', open: 'new' }],
  [`/ada/operator/${ID}`, { space: 'ada', view: 'operator', open: ID }],
  [`/ada/${ID}`, { moved: `/ada/operator/${ID}` }],
  ['/ada/dashboard', { moved: '/ada' }],
  ['/ada/operator/x', null],
  ['/ada/updates', { space: 'ada', view: 'updates' }],
  ['/ada/matches', { space: 'ada', view: 'matches' }],
  ['/updates', { updates: true }],
  ['/ada/apps', null],
  ['/ada/updates/x', null],
  ['/gallery', null],
  ['/games', null],
  ['/manage/games/dashboard', { space: 'games', view: 'dashboard' }],
  ['/admin', null],
  ['/404', null],
  ['/manage/ada', { moved: '/ada/operator' }],
  [`/manage/ada/operator/${ID}`, { moved: `/ada/operator/${ID}` }],
  ['/manage/ada/operator/new', { moved: '/ada/operator' }],
  ['/manage/ada/dashboard', { moved: '/ada' }],
  ['/manage/ada/updates', { moved: '/ada/updates' }],
  ['/manage/ada/matches', { moved: '/ada/matches' }],
  ['/manage/updates', { moved: '/updates' }],
  ['/manage/ada/apps', { space: 'ada', view: 'apps' }],
  ['/manage/ada/operator', { space: 'ada', view: 'operator' }],
  ['/manage/ada/operator/ws', { space: 'ada', view: 'operator', door: 'ws' }],
  // A space holding a name the apex keeps is still served under Manage.
  ['/manage/yak', { space: 'yak', view: 'operator', open: 'new' }],
  ['/manage/yak/updates', { space: 'yak', view: 'updates' }],
  ['/manage/yak/dashboard', { space: 'yak', view: 'dashboard' }],
  [`/manage/admin/operator/${ID}`, {
    space: 'admin',
    view: 'operator',
    open: ID,
  }],
  // The platform's own space written as any other space's address is.
  ['/yak', { moved: '/manage/yak/dashboard' }],
  ['/yak/tasks', { moved: '/manage/yak/tasks' }],
  [`/yak/operator/${ID}`, { moved: `/manage/yak/operator/${ID}` }],
  ['/yak/', { moved: '/manage/yak/dashboard' }],
  ['/yak/app/roster', null],
]
for (let [path, at] of addresses) {
  test(`${path} asks for ${JSON.stringify(at)}`, () => {
    assertEquals(managed(path) ?? spaced(path), at)
  })
}

// A preview that cannot answer yet: a page asks again on its own, and
// anything else is told when to.
let waitingFor = async (headers: Record<string, string>, preparing = false) => {
  let res = previewWaiting(
    new Request(`https://${ORIGIN}/`, { headers }),
    preparing,
  )
  let body = await res.text()
  return [
    res.status,
    res.headers.get('retry-after'),
    res.headers.get('content-type')?.split(';')[0],
    body.includes('<meta http-equiv="refresh" content="2">'),
  ]
}
let waits: [string, Record<string, string>, boolean, unknown[]][] = [
  ['a tab', { 'sec-fetch-dest': 'document' }, false, [
    503,
    '2',
    'text/html',
    true,
  ]],
  ['a frame', { 'sec-fetch-dest': 'iframe' }, true, [
    202,
    '2',
    'text/html',
    true,
  ]],
  ['a page without fetch metadata', { accept: 'text/html' }, true, [
    202,
    '2',
    'text/html',
    true,
  ]],
  ['a stylesheet', { 'sec-fetch-dest': 'style', accept: 'text/css' }, false, [
    503,
    '2',
    'text/plain',
    false,
  ]],
  ['a script fetch', { accept: '*/*' }, true, [202, '2', 'text/plain', false]],
]
for (let [who, headers, preparing, said] of waits) {
  test(`a waiting preview answers ${who} with ${JSON.stringify(said)}`, async () => {
    assertEquals(await waitingFor(headers, preparing), said)
  })
}

test('what a page loads from a preparing preview asks its own address again', () => {
  let asked = (dest: string, more: Record<string, string> = {}) => {
    let at = `https://ada.yaks.app/vale/~k3f9x2ab7q1z/ui/Hud.css?v=1`
    let res = previewWaiting(
      new Request(at, { headers: { 'sec-fetch-dest': dest, ...more } }),
      true,
    )
    let to = res.headers.get('location')
    return [res.status, to && new URL(to, at).href == at]
  }
  assertEquals(['style', 'script', 'empty'].map((dest) => asked(dest)), [
    [307, true],
    [307, true],
    [307, true],
  ])
  assertEquals(asked('style', { [GRANT]: 'g' }), [202, null])
  // An open page fetching its own HTML asks again on a 202.
  assertEquals(asked('empty', { accept: 'text/html' }), [202, null])
})

test("a draft's link keeps the sign-in only for the tab that opens it", () => {
  let asked = (path: string, dest: string, mode = 'navigate') =>
    admitted(
      new Request('https://ada.yaks.app' + path, {
        headers: {
          cookie: 'yak=s',
          'sec-fetch-dest': dest,
          'sec-fetch-mode': mode,
        },
      }),
      'ada.yaks.app',
    )
  let kept = (got: ReturnType<typeof admitted>) =>
    'req' in got && [got.req.headers.get('cookie'), got.anyone]
  assertEquals(
    [
      asked('/notes/~k3f9x2ab7q1z/lists/1', 'document'),
      asked('/notes/~k3f9x2ab7q1z/lists/1', 'iframe'),
      asked('/notes/~k3f9x2ab7q1z/api/query', 'empty', 'cors'),
      asked('/notes/~abc.def/', 'document'),
    ].map(kept),
    [['yak=s', false], [null, true], [null, true], [null, true]],
  )
})

test("an app's list mark answers the apex's own pages, with credentials, and no one else", () => {
  let asked = (path: string, origin?: string, method = 'GET') =>
    new Request('https://ada.yaks.app' + path, {
      method,
      headers: origin ? { origin } : {},
    })
  let said = (req: Request, host = 'ada.yaks.app') => {
    let got = apexMark(req, host, new Response('x'))
    return [
      got.headers.get('access-control-allow-origin'),
      got.headers.get('access-control-allow-credentials'),
      got.headers.get('vary'),
    ]
  }
  assertEquals(
    [
      said(asked('/box/icon.png?display&v=3', 'https://yaks.app')),
      said(asked('/icon.png?display', 'https://yaks.app')),
      said(asked('/box/icon.png?display', 'https://bob.yaks.app')),
      said(asked('/box/icon.png?display')),
      said(asked('/box/icon.png?v=3', 'https://yaks.app')),
      said(asked('/box/api/query', 'https://yaks.app')),
      said(asked('/box/icon.png?display', 'https://yaks.app'), 'yaks.app'),
      said(asked('/box/icon.png?display', 'https://yaks.app', 'POST')),
    ],
    [
      ['https://yaks.app', 'true', 'origin'],
      ['https://yaks.app', 'true', 'origin'],
      [null, null, 'origin'],
      [null, null, 'origin'],
      [null, null, null],
      [null, null, null],
      [null, null, null],
      [null, null, null],
    ],
  )
})

test("a mark kept from the apex's read tells no other page it may read it", () => {
  let kept = new Response('x', {
    headers: {
      'access-control-allow-origin': 'https://yaks.app',
      'access-control-allow-credentials': 'true',
      vary: 'origin',
    },
  })
  let got = apexMark(
    new Request('https://ada.yaks.app/box/icon.png?display', {
      headers: { origin: 'https://bob.yaks.app' },
    }),
    'ada.yaks.app',
    kept,
  )
  assertEquals(
    [
      got.headers.get('access-control-allow-origin'),
      got.headers.get('access-control-allow-credentials'),
      got.headers.get('vary'),
    ],
    [null, null, 'origin'],
  )
})

// What the two answers above come to for one request (routes.ts `admitted`).
test('admitted: a page elsewhere is refused, or reads with its credentials off', async () => {
  let asked = async (url: string, from: string, method = 'GET') => {
    let got = admitted(
      new Request(url, {
        method,
        headers: { origin: from, cookie: 'yak=s', authorization: 'Bearer t' },
      }),
      new URL(url).hostname,
    )
    if ('answer' in got) {
      return [got.answer.status, (await got.answer.json()).error.code]
    }
    let { headers } = got.req
    return [headers.get('cookie'), headers.get('authorization'), got.anyone]
  }
  let app = 'https://ada.yaks.app/notes'
  let away = 'https://evil.yaks.app'
  let refused = [403, 'foreign_origin']
  let kept = ['yak=s', 'Bearer t', false]
  assertEquals(
    await Promise.all([
      asked(`${app}/api/apply`, away, 'POST'),
      asked(`${app}/api/graph`, away),
      asked(`${app}/api/blob`, away, 'POST'),
      asked(`${app}/api/files/index.html`, away, 'PUT'),
      asked(`${app}/api/save`, away, 'POST'),
      asked('https://yaks.app/mcp', 'https://evil.example', 'POST'),
      asked('https://herbusiness.com/api/apply', away, 'POST'),
    ]),
    Array(7).fill(refused),
  )
  assertEquals(await asked(`${app}/api/query`, away), [null, null, true])
  // A game's page posts how it loaded to the apex, and only there, as nobody.
  let played = 'https://yaks.app/api/played'
  assertEquals(await asked(played, away, 'POST'), [null, null, true])
  assertEquals(
    await Promise.all([
      asked(played, 'null', 'POST'),
      asked(played, 'https://evil.example', 'POST'),
      asked(played, 'https://evilyaks.app', 'POST'),
      asked('https://yaks.app/api/click', away, 'POST'),
      asked('https://ada.yaks.app/api/played', away, 'POST'),
    ]),
    Array(5).fill(refused),
  )
  assertEquals(
    await Promise.all([
      asked(`${app}/api/apply`, 'https://ada.yaks.app', 'POST'),
      asked('https://yaks.app/mcp', 'https://yaks.app', 'POST'),
      asked(
        'https://herbusiness.com/api/apply',
        'https://herbusiness.com',
        'POST',
      ),
      asked(`${app}/`, away),
    ]),
    Array(4).fill(kept),
  )
})
