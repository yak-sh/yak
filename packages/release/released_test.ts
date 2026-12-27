// A release directory opens on this machine as the store yaks.app keeps for
// its app, answering through @yaks/api's doors in its own words and the
// renames it declares, and running the commands it declares.
import { handler, type Hosting } from '@yaks/api/routes'
import { facet } from '@yaks/cli/host'
import type { Load } from '@yaks/host'
import { afterAll, cleanup, equal, test, throws } from '@yaks/testing'
import { packageEid } from '@yaks/lens'
import type { Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { faulted, toolEid } from '@yaks/tools/result'
import { type Fake, pair } from '../sync/testing.ts'
import { checked } from './app-stack.ts'
import { APP, child, OWNER } from './testing.ts'
import { digest, store } from '@yaks/store/client'

let sockets = new WeakMap<Request, Fake>()
let load: Load = async (plugin, name) => {
  let mod = await facet(plugin, name)
  if (plugin != '@yaks/api' || name != 'routes' || !mod) return mod
  return Object.assign({}, mod, {
    handler: (host: Hosting, options: Parameters<typeof handler>[1]) =>
      handler(host, {
        ...options,
        upgrade: (request) => ({
          socket: sockets.get(request)!,
          response: new Response(null, { status: 101 }),
        }),
      }),
  })
}
let dir = new URL('./fixtures/recipes', import.meta.url).pathname
let host = await child(dir, ['graph', 'web'], {}, load)
afterAll(() => host.close())
let origin = 'http://host'
let door = (path: string, body?: unknown) =>
  Promise.resolve(host.handler!(
    new Request(
      origin + path,
      body ? { method: 'POST', body: JSON.stringify(body) } : undefined,
    ),
  ))
let headed = async (heading: string) =>
  (await (await door(`/query?q=.recipe.heading=${heading}`)).json())
    .map((row: { recipe: { heading: string } }) => row.recipe.heading)

test('a row in the release’s words is written and read back', async () => {
  await door('/apply', [{
    entity: { eid: 'cake' },
    recipe: { heading: 'Cake' },
  }])
  equal(await headed('Cake'), ['Cake'])
})

test('a write in the release’s first words reads in its declared rename', async () => {
  await door('/apply', [{
    entity: { eid: 'pie' },
    recipe: { title: 'Pie' },
    $speaks: { [packageEid('@app/local/recipes')]: 0 },
  }])
  equal(await headed('Pie'), ['Pie'])
})

// A page as the browser reads it: its status, its base, the mount and
// release its reporter is told, whether that reporter posts to
// `./api/report`, and its own text.
let got = async (path: string) => {
  let res = await door(path)
  let html = await res.text()
  let reporter = /<script data-yak-at="([^"]*)" data-yak-version="(\d+)">/
    .exec(html)
  return [
    res.status,
    /<base href="([^"]*)">/.exec(html)?.[1],
    reporter?.slice(1),
    html.includes('api/report'),
    html.replace(/^.*<\/script>/s, '').replace(/<base[^>]*>/, ''),
  ]
}

test('the release’s pages answer at their addresses, dressed as yaks.app dresses them', async () => {
  equal(await got('/'), [200, '/', ['/', '0'], true, '<h1>Recipes</h1>\n'])
  equal(await got('/about'), [200, '/', ['/', '0'], true, '<h1>About</h1>\n'])
  equal(await got('/docs/'), [
    200,
    '/docs/',
    ['/', '0'],
    true,
    '<h1>Docs</h1>\n',
  ])
  equal((await door('/docs')).headers.get('location'), 'docs/')
})

test('what a page’s reporter posts, the release answers', async () => {
  let res = await door('/api/report', { message: 'boom', stack: '' })
  equal(res.status, 204)
})

test('the release’s inside answers at no address', async () => {
  for (
    let path of [
      '/vocab.json',
      '/seed.json',
      '/%76ocab.json',
      '/x/../vocab.json',
    ]
  ) {
    equal((await door(path)).status, 404, path)
  }
})

// A form a page links, shown and sent at `./api/form/<name>` as on yaks.app.
test('the release answers its forms', async () => {
  await door('/apply', [{ entity: { eid: 'supper' }, form: {} }, {
    entity: { eid: 'guests' },
    question: { form: 'supper', label: 'Guests', kind: 'line' },
  }])
  let shown = await (await door('/api/form/supper')).json()
  equal([shown.open, shown.questions.length], [true, 1])
  equal(
    (await door('/api/form/supper', { answers: { guests: '4' } })).status,
    204,
  )
  // A sign-up is the app's to read, not its visitor's.
  equal(await (await door('/query?q=.registration')).json(), [])
  let [row] = await host.graph.read('.registration')
  equal((row.registration as Comp).answers, { guests: '4' })
})

// A page's client finds its store beside itself, at `./api/`: the store's
// doors answer there as well as at the root, and the client is served there.
test('the store’s doors answer under /api, where a page’s client finds them', async () => {
  await door('/api/apply', [{
    entity: { eid: 'stew' },
    recipe: { heading: 'Stew' },
  }])
  let rows = await (await door('/api/query?q=.recipe.heading=Stew')).json()
  equal(rows.map((r: { entity: { eid: string } }) => r.entity.eid), ['stew'])
})

type Row = { recipe: { heading: string } }

let client = (who: Record<string, string> = {}) => {
  let connected: Promise<void> | undefined
  let page = store(origin + '/api/', {
    fetch: (url, init) => {
      let req = new Request(url, init)
      for (let [k, v] of Object.entries(who)) req.headers.set(k, v)
      return Promise.resolve(host.handler!(req))
    },
    connect: (url) => {
      let { client, server } = pair()
      let req = new Request(origin + url.pathname + url.search, {
        headers: { upgrade: 'websocket', ...who },
      })
      sockets.set(req, server)
      connected = Promise.resolve(host.handler!(req)).then((res) => {
        equal(res.status, 101)
        if (client.readyState !== 0) return
        server.emit('open')
        client.emit('open')
      })
      void connected.catch(() => {})
      return client
    },
  })
  cleanup(async () => {
    page.close()
    await connected
  })
  return { page, connected: () => connected }
}

// The client a page imports, over a socket and fetches of its own: a write
// it applies is read back by `query` and heard by `subscribe`.
test('a page uses its store through its client at ./api/', async () => {
  let { page, connected } = client()
  let heard = Promise.withResolvers<void>()
  let stop = page.subscribe('.recipe', (rows: Row[]) => {
    if (rows.some((r) => r.recipe.heading == 'Lemon tart')) heard.resolve()
  })
  await stop.ready
  await connected()
  let written = await page.apply({
    entity: { eid: '$tart' },
    recipe: { heading: 'Tart' },
  })
  equal(written.ok, true)
  equal(
    (await page.query('.recipe.heading=Tart')).map((r: Row) => r.recipe),
    [{ heading: 'Tart' }],
  )
  equal(
    (await page.query(`id=${written.aliases.$tart}`)).length,
    1,
  )
  await door('/api/apply', [{
    entity: { eid: written.aliases.$tart },
    recipe: { heading: 'Lemon tart' },
  }])
  await heard.promise
})

// A page's file goes up through its client as it does on yaks.app: an
// address back, the app's own rows naming it, and the bytes at its url.
test('a page uploads a file through its client at ./api/', async () => {
  let { page } = client()
  let bytes = new TextEncoder().encode('flour, butter, sugar\n')
  let file = await page.upload(
    new File([bytes], 'shortbread.txt', { type: 'text/plain' }),
  )
  equal([file.eid, file.mime, file.bytes], [
    await digest(new Blob([bytes])),
    'text/plain',
    bytes.length,
  ])
  let [named] = await page.query(`.attachment.blob=${file.eid}`)
  equal(named.attachment, {
    blob: file.eid,
    mime: 'text/plain',
    name: 'shortbread.txt',
  })
  let got = await door(file.url)
  equal(new Uint8Array(await got.arrayBuffer()), bytes)
})

test('an upload to a served release is read into cited pages', async () => {
  let worked = await child(dir, ['graph', 'effects', 'web'], {}, load)
  cleanup(() => (worked.stop(), worked.close()))
  void worked.duties()
  await worked.handler!(
    new Request(origin + '/api/blob', {
      method: 'POST',
      headers: { 'content-type': 'text/html', 'x-yak-name': 'tart.html' },
      body: '<p>Lemon <b>tart</b></p>',
    }),
  )
  let pages: unknown[] = []
  while (!pages.length) {
    await new Promise((r) => setTimeout(r, 5))
    pages = (await worked.graph.read('.document_page&*'))
      .map((row) => (row.document_page as Comp).text)
  }
  equal(pages, ['Lemon tart'])
  let asked = (path: string, words: string) =>
    worked.handler!(
      new Request(origin + '/api/documents/' + path, {
        method: 'POST',
        body: JSON.stringify({ words }),
      }),
    )
  let [hit] = await (await asked('search', 'lemon')).json()
  equal([hit.document.name, hit.page, hit.text], ['tart.html', 1, 'Lemon tart'])
  equal(new URL(hit.document.url).pathname.startsWith('/api/blob/'), true)
  equal((await asked('ask', 'what is in the lemon tart?')).status, 503)
})

test('a page’s vocab.json is its store’s documents', async () => {
  equal(Array.isArray(await (await door('/api/vocab.json')).json()), true)
})

test('a page imports its client from ./api/client.js', async () => {
  let res = await door('/api/client.js')
  let code = await res.text()
  equal(
    [res.status, res.headers.get('content-type'), /export\s*\{/.test(code)],
    [200, 'text/javascript; charset=utf-8', true],
  )
})

let called = async (tool: string, args: Record<string, unknown>) => {
  let eid = mint()
  let landed = await host.runner.call({
    entity: { eid },
    call: { to: toolEid(tool), args },
  })
  return faulted(landed, eid)
}

test('a command the release declares writes to its store', async () => {
  equal(await called('jot', { heading: 'Soup' }), false)
  equal(await headed('Soup'), ['Soup'])
})

test('each kind the release declares is worth its two commands', () => {
  let names = host.tools.map((t) => t.name)
  equal(
    ['jot', 'add_recipe', 'find_recipe'].filter((n) => names.includes(n)),
    ['jot', 'add_recipe', 'find_recipe'],
  )
})

test('a release whose owner names no reference is refused before its store opens', async () => {
  let unowned = new URL('./fixtures/unowned', import.meta.url).pathname
  await throws(
    () => checked(unowned),
    'vocab.json: note.personal names by, which is no reference',
  )
})

// A request as the parent stack forwards it, saying who asks and the access
// the app has.
let forwarded = (
  path: string,
  access: string,
  who: Record<string, string> = {},
  body?: unknown,
) =>
  Promise.resolve(host.handler!(
    new Request(origin + path, {
      headers: {
        'x-yak-app': APP,
        'x-yak-access': access,
        'x-yak-mount': '/recipes/',
        ...who,
      },
      ...body ? { method: 'POST', body: JSON.stringify(body) } : {},
    }),
  ))
let named = (heading: string) => [{
  entity: { eid: mint() },
  recipe: { heading },
}]

test('a stranger writes an open app and no other, and its owner writes any', async () => {
  let write = async (access: string, who = {}) =>
    (await forwarded('/api/apply', access, who, named(`By ${access}`))).status
  let owner = { 'x-yak-person': OWNER, 'x-yak-role': 'owner' }
  equal(await write('open'), 200)
  equal(await write('public') >= 400, true)
  equal(await write('private') >= 400, true)
  equal(await write('private', owner), 200)
})

test('a page served below its slug is based there', async () => {
  let html = await (await forwarded('/', 'public')).text()
  equal(html.includes('<base href="/recipes/">'), true)
  equal(html.includes('data-yak-at="/recipes/"'), true)
})

test('the same bytes under two names keep each name on a row of its own', async () => {
  let { page } = client()
  let sent = (name: string) =>
    page.upload(new File(['Ten dollars'], name, { type: 'text/plain' }))
  let first = await sent('team.txt'), second = await sent('other.txt')
  equal(first.eid, second.eid)
  for (let [file, name] of [[first, 'team.txt'], [second, 'other.txt']]) {
    let got = await door((file as { url: string }).url)
    await got.body?.cancel()
    equal(
      got.headers.get('content-disposition')?.includes(name as string),
      true,
    )
  }
})

// A person whose only role on the app is one of its own, as the parent
// vouches them, beside two recipes and two uploads of which it opens one each.
let teammate = {
  'x-yak-app': APP,
  'x-yak-access': 'private',
  'x-yak-person': mint(),
  'x-yak-role': 'viewer',
  'x-yak-roles': 'team',
}
let sentAs = async (name: string) =>
  await client().page.upload(
    new File([`Zucchini ${name}`], name, { type: 'text/plain' }),
  ) as { eid: string; url: string }
let ours = await sentAs('ours.txt'), theirs = await sentAs('theirs.txt')
let teamRole = mint()
await door('/apply', [
  { entity: { eid: teamRole }, app_role: { name: 'team', level: 'viewer' } },
  // A file is read through its content row and the attachment naming it.
  ...[
    '.recipe.heading=Team',
    '.attachment.name=ours.txt',
    `.blob&.entity.eid=${ours.eid}`,
  ].map((query) => ({
    entity: { eid: mint() },
    app_ability: { role: teamRole, act: 'read', query },
  })),
  ...named('Team'),
  ...named('Secret'),
])

test('a custom role reads the rows its abilities select through /query', async () => {
  let got = async (q: string) =>
    await (await forwarded(`/api/query?q=${q}`, 'private', teammate)).json()
  equal((await got('.recipe')).map((r: Row) => r.recipe.heading), ['Team'])
  equal(
    (await got('.attachment')).map((r: { attachment: Comp }) =>
      r.attachment.name
    ),
    ['ours.txt'],
  )
})

test('a custom role hears the rows its abilities select over a socket', async () => {
  let { page, connected } = client(teammate)
  let seen: string[][] = []
  let heard = Promise.withResolvers<void>()
  let stop = page.subscribe('.recipe', (rows: Row[]) => {
    seen.push(rows.map((r) => r.recipe.heading))
    if (rows.length == 2) heard.resolve()
  })
  await stop.ready
  await connected()
  await door('/apply', [...named('Hidden'), ...named('Team')])
  await heard.promise
  equal([...new Set(seen.flat())], ['Team'])
})

test('a custom role opens the uploads it reads and no others', async () => {
  let got = async ({ url }: { url: string }) => {
    let { pathname, search } = new URL(url, origin)
    let res = await forwarded(pathname + search, 'private', teammate)
    await res.body?.cancel()
    return [
      res.status,
      !!res.headers.get('content-disposition')?.includes('ours.txt'),
    ]
  }
  equal(await got(ours), [200, true])
  equal(await got(theirs), [404, false])
})

test('a custom role writes nothing its abilities do not', async () => {
  let res = await forwarded('/api/apply', 'private', teammate, named('Team'))
  equal(res.status >= 400, true)
})
