import { clock, equal, ok, test, throws, until } from '@yaks/testing'
import { short } from '@yaks/id'
import { appStore, releaseOf, storeName } from './directory.ts'
import { declarationOf, keepDeclaration } from './declaration.ts'
import { handler } from './kernel.ts'
import { viewport } from '@yaks/release/app-preview-tool'
import { fetch as preview } from './preview.ts'
import { system } from '@yaks/fp'
import { connectorTools } from './connector-tools.ts'
import { seeded } from './testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { manage } from './manage.ts'
import { parseHTML } from 'linkedom'
import { preparedPlatform as platform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { type Ctx, TOOLS } from './tools.ts'
import { digest } from '@yaks/graph/sha256'
import { addressOf, START } from '@yaks/blob'
import { createElement as h } from 'react'
import { client } from '@yaks/client'
import { store } from '@yaks/store/client'
import { stub } from '@std/testing/mock'
import { host } from '@yaks/react/host'
import { loadVocab } from '@yaks/vocab'
import { CustomEvent, stage } from '../../packages/react/test-dom.ts'

let tools = connectorTools.filter(({ name }) => name == 'app_preview')

let kernel = (req: Request, env: Parameters<typeof handler.fetch>[1]) =>
  handler.fetch(req, env)

let runtime = platform(SECRET, { BUILDER: operators })
let scenario = runtime
let { env } = scenario
let { dir, space } = await seeded(env, 'public', runtime.dir)
let ctx: Ctx = { env, dir, person: ADA }
let run = (name: string, args: Record<string, unknown>) =>
  TOOLS.find((t) => t.name == name)!.run(
    ctx,
    name == 'app_deploy'
      ? { message: 'Publish the previewed changes.', ...args }
      : args,
  )
await run('app_new', { slug: 'draft', title: 'Draft', access: 'public' })
await run('app_files', {
  app: 'draft',
  files: [
    {
      path: 'index.html',
      content:
        '<html><head></head><body>Private draft<script src="main.js"></script></body></html>',
    },
    {
      path: 'about/index.html',
      content:
        '<html><head></head><body>About the draft<link rel="stylesheet" href="../style.css"></body></html>',
    },
    { path: 'main.js', content: 'console.log("draft loaded")' },
    { path: 'style.css', content: 'body { color: teal }' },
    {
      path: 'vocab.json',
      content: JSON.stringify({
        $defs: {
          draft_note: { properties: { text: { type: 'string' } } },
          draft_image: { properties: { text: { type: 'string' } } },
        },
      }),
    },
    {
      path: 'seed.json',
      content: JSON.stringify([
        {
          entity: { eid: '$note' },
          draft_note: { text: 'seeded privately' },
        },
        {
          entity: { eid: '$image' },
          draft_image: { text: 'private image' },
        },
      ]),
    },
  ],
})
let out = await tools[0].run(ctx, { app: 'draft', screenshot: false })
let url = String(out.value!.url)
let code = new URL(url).pathname.split('/')[2].slice(1)
let app = (await dir.app(space, 'draft'))!
let request = (path = '', init: RequestInit = {}) =>
  kernel(new Request(new URL(path, url), init), env)

test('preview accepts an app’s exact title and opens its style guide', async () => {
  let out = await tools[0].run(ctx, {
    space: space.slug,
    app: 'Draft',
    path: 'style-guide.html',
    dark: true,
    screenshot: false,
  })
  let address = String(out.value!.url)
  let guide = await kernel(new Request(address), env)
  let moved = guide.headers.get('location')
  if (moved) guide = await kernel(new Request(new URL(moved, address)), env)
  equal(guide.status, 200)
  ok((await guide.text()).includes('id="guide-dark"'))
})

test('a legacy page filename redirects within its draft preview', async () => {
  let res = await request('about/index.html?lang=en#title')
  equal(res.status, 308)
  equal(res.headers.get('location'), './?lang=en#title')
  equal((await request('about/?lang=en')).status, 200)
})

test('feedback on a shared draft belongs to the visitor holding its receipt', async () => {
  let post = (body: object) =>
    request('api/feedback', {
      method: 'POST',
      headers: { origin: 'null', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  let res = await post({ text: 'The preview needs more contrast.' })
  equal(res.status, 200)
  equal(res.headers.get('access-control-allow-origin'), '*')
  let { thread, receipt } = await res.json()
  ok(receipt)
  equal((await post({ thread })).status, 403)
  equal((await (await post({ thread: receipt })).json()).thread, thread)
})

for (let q of ['.draft_note%7C.draft_image', '(.draft_note%7C.draft_image)']) {
  test(`a preview answers an escaped OR query: ${q}`, async () => {
    let res = await request('api/query?' + q)
    equal(res.status, 200)
    let rows = await res.json()
    equal(
      rows.map((
        r: { draft_note?: { text: string }; draft_image?: { text: string } },
      ) => (r.draft_note ?? r.draft_image)!.text).sort(),
      ['private image', 'seeded privately'],
    )
  })
}

test('preview recovers a failed WebSocket handshake and forwards its socket with private headers', async () => {
  let socket = {}
  let upgrade = Object.assign(new Response(null, { status: 101 }), {
    webSocket: socket,
  })
  Object.defineProperty(upgrade, 'headers', {
    value: Response.error().headers,
  })
  let time = clock(Date.now())
  let tries = 0
  let bindings = {
    ...env,
    CLOCK: time,
    STORE: {
      ...env.STORE,
      get: (id: unknown) => ({
        fetch: (req: Request) => {
          if (new URL(req.url).pathname != '/ws') {
            return env.STORE.get(id).fetch(req)
          }
          return ++tries == 1
            ? Promise.reject(new Error('internal error; reference = abc123'))
            : Promise.resolve(upgrade)
        },
      }),
    },
  }
  let answer = preview(
    new Request(new URL('api/ws', url), { headers: { upgrade: 'websocket' } }),
    bindings,
  )
  void answer.catch(() => {})
  // The retry's pause starts once the first handshake has failed.
  await until(() => tries == 1 && time.pending() > 0)
  await time.advance(100)
  let res = await answer
  equal(res.status, 101)
  equal(tries, 2)
  equal((res as Response & { webSocket: unknown }).webSocket, socket)
  equal(res.headers.get('cache-control'), 'private, no-store')
  equal(res.headers.get('referrer-policy'), 'no-referrer')
  equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
})

test('preview serves an unreleased draft and leaves its release pointer alone', async () => {
  equal((await dir.app(space, 'draft'))!.version, 0)
  let res = await request()
  equal(res.status, 200)
  let html = await res.text()
  ok(html.includes('Private draft'))
  ok(html.includes(`<base href="${new URL(url).pathname}">`), html)
  equal(res.headers.get('cache-control'), 'private, no-store')
  equal(res.headers.get('referrer-policy'), 'no-referrer')
  equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
  let live = await kernel(new Request('https://ada.yaks.app/draft/'), env)
  ok(!(await live.text()).includes('Private draft'))
})

test('preview serves nested pages and their relative assets', async () => {
  let res = await request('about/')
  equal(res.status, 200)
  ok(
    (await res.text()).includes(`<base href="${new URL(url).pathname}about/">`),
  )
  equal(await (await request('style.css')).text(), 'body { color: teal }')
})

test('preview installs vocabulary and seed data in a separate store before first deploy', async () => {
  let res = await request('api/query?q=.draft_note')
  equal(res.status, 200)
  let rows = await res.json()
  equal(rows.length, 1)
  equal(rows[0].draft_note.text, 'seeded privately')
  let live = appStore(env.STORE, space, app, env)
  let words = await live.consume('/vocab', (res) => res.json(), {}, ADA_OWNS)
  equal(words, {})
})

test("a draft's page asks its link's ./api/ who it is and what it holds, through the platform client", async () => {
  using _ = stub(
    globalThis,
    'fetch',
    (to, init) => kernel(new Request(to, init), env),
  )
  let page = store(new URL('api/', url))
  let [me, notes] = await Promise.all([
    page.me(),
    page.query('.draft_note'),
  ])
  equal([me.person, me.writes], [null, true])
  equal(notes.map((r: { draft_note: { text: string } }) => r.draft_note.text), [
    'seeded privately',
  ])
})

test('preview writes stay on the draft’s branch, and the live app never sees them', async () => {
  let res = await request('api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      entities: [{ entity: { eid: '$edit' }, doc: { title: 'Preview edit' } }],
    }),
  })
  equal(res.status, 200)
  let preview = await request('api/query?q=.doc.title="Preview edit"')
  equal((await preview.json()).length, 1)
  let live = appStore(env.STORE, space, app, env)
  let rows = await live.consume(
    '/query?q=.doc',
    (res) => res.json(),
    {},
    ADA_OWNS,
  )
  equal(rows, [])
})

test('a preview ticket never exposes server source or another app', async () => {
  equal((await request('vocab.json')).status, 404)
  equal((await request('seed.json')).status, 404)
  equal(
    (await kernel(
      new Request(url.replace('ada.yaks.app', 'stranger.yaks.app')),
      env,
    )).status,
    404,
  )
  let policy = (await request()).headers.get('content-security-policy')!
  ok(policy.includes('sandbox allow-scripts'))
  ok(!policy.includes('allow-same-origin'))
  equal(
    (await kernel(new Request(url.replace('/draft/', '/cookbook/')), env))
      .status,
    404,
  )
  let tampered = code.slice(0, -1) + (code.endsWith('x') ? 'y' : 'x')
  equal(
    (await kernel(new Request(url.replace(code, tampered)), env)).status,
    404,
  )
})

// The link is a short random code naming a stored row, opened with no
// sign-in (a TV's, another device's); deleting the row revokes it.
test('a link opens with no sign-in for as long as it stands, and opens nothing once it is revoked', async () => {
  ok(/^https:\/\/ada\.yaks\.app\/draft\/~[a-z0-9]{12}\/$/.test(url), url)
  let year = 365 * 86_400_000
  let later = { ...env, CLOCK: { ...system, now: () => Date.now() + year } }
  equal((await kernel(new Request(url), later)).status, 200)
  let again = await tools[0].run({ ...ctx, env: later }, {
    app: 'draft',
    screenshot: false,
  })
  equal(again.value!.url, url)
  let draft = String(out.value!.draft)
  let revoke = (args = {}) =>
    tools[0].run(ctx, { app: 'draft', revoke: true, ...args })
  equal((await revoke({ draft: short(draft) })).value, { revoked: 1 })
  equal((await request()).status, 404)
  equal((await revoke()).value, { revoked: 0 })
  let next = await tools[0].run(ctx, { app: 'draft', screenshot: false })
  ok(String(next.value!.url) != url)
  url = String(next.value!.url)
  code = new URL(url).pathname.split('/')[2].slice(1)
})

test("a discarded draft's link opens nothing, never the live app", async () => {
  await run('app_new', { slug: 'dropped', title: 'Dropped', access: 'public' })
  await run('app_files', {
    app: 'dropped',
    files: [{ path: 'index.html', content: '<html><body>Mine</body></html>' }],
  })
  let made = await tools[0].run(ctx, { app: 'dropped', screenshot: false })
  let { url: at, draft } = made.value as { url: string; draft: string }
  equal((await kernel(new Request(at), env)).status, 200)
  await run('app_files', { app: 'dropped', op: 'discard', draft })
  equal((await kernel(new Request(at), env)).status, 404)
  await run('app_delete', { app: 'dropped' })
})

test('a walled preview page gets the platform localStorage, kept in the preview store', async () => {
  let opaque = { origin: 'null', 'content-type': 'application/json' }
  let html = await (await request()).text()
  ok(html.includes('id="yak-storage"'), html)
  ok(html.includes(`<script src="${new URL(url).pathname}api/storage.js">`))
  equal((await request('api/storage.js', { headers: opaque })).status, 200)
  let saved = await request('api/storage', {
    method: 'POST',
    headers: opaque,
    body: JSON.stringify({ set: { theme: 'dark' } }),
  })
  equal(saved.status, 200)
  await saved.body?.cancel()
  ok((await (await request()).text()).includes('"theme":"dark"'))
  let live = appStore(env.STORE, space, app, env)
  equal(
    await live.consume('/storage', (res) => res.json(), {}, ADA_OWNS),
    {},
  )
})

test('preview API cannot publish live files or use live platform connections', async () => {
  let said: [string, string, number][] = []
  for (
    let [method, path] of [
      ['POST', 'public'],
      ['PUT', 'files/index.html'],
      ['POST', 'fetch?url=https://example.com'],
      ['POST', 'tunneled'],
      ['POST', 'copy/suggest'],
      ['POST', 'save'],
      ['POST', 'pay/quotes'],
      ['GET', 'pay/references/ready'],
      ['POST', 'pay/checkout'],
    ]
  ) {
    let res = await request('api/' + path, {
      method,
      ...method == 'GET' ? {} : {
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
    })
    await res.body?.cancel()
    said.push([method, path, res.status])
  }
  equal(said, [
    ['POST', 'public', 401],
    ['PUT', 'files/index.html', 401],
    ['POST', 'fetch?url=https://example.com', 403],
    ['POST', 'tunneled', 404],
    ['POST', 'copy/suggest', 403],
    ['POST', 'save', 401],
    ['POST', 'pay/quotes', 403],
    // The seller's worker asks this one, never a shopper's page.
    ['GET', 'pay/references/ready', 403],
    // No sandbox account is connected here, so nothing is charged.
    ['POST', 'pay/checkout', 409],
  ])
  equal(
    (await request('api/query?q=.draft_note', { headers: { origin: 'null' } }))
      .status,
    200,
  )
})

test("a draft link's page uploads a file whole and in parts, its rows on the draft's branch", async () => {
  let bytes = Uint8Array.from(
    atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
    (c) => c.charCodeAt(0),
  )
  let whole = await request('api/blob', {
    method: 'POST',
    headers: { 'content-type': 'image/gif' },
    body: bytes,
  })
  equal(whole.status, 200)
  let file = await whole.json()
  let read = await kernel(new Request(new URL(file.url, url)), env)
  equal(read.status, 200)
  equal(new Uint8Array(await read.arrayBuffer()), bytes)
  let other = bytes.slice()
  other[other.length - 2] ^= 1
  let sha = await addressOf(other)
  let stand = () =>
    request(`api/blob/${sha}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        bytes: other.length,
        name: 'b.gif',
        mime: 'image/gif',
      }),
    })
  let begun = await stand()
  equal(begun.status, 200)
  equal((await begun.json()).need, [1])
  let part = await request(`api/blob/${sha}/1`, {
    method: 'PUT',
    headers: { 'x-yak-state': START, 'content-length': String(other.length) },
    body: other,
  })
  equal(part.status, 200)
  await part.body?.cancel()
  let done = await stand()
  equal(done.status, 200)
  let parted = await done.json()
  equal(parted.bytes, other.length)
  let live = appStore(env.STORE, space, app, env)
  for (let eid of [file.eid, parted.eid]) {
    equal(
      await live.consume(
        `/query?q=${encodeURIComponent(`.entity.eid=${eid}&.blob`)}`,
        (r) => r.json(),
        {},
        ADA_OWNS,
      ),
      [],
    )
  }
})

test("a draft link keeps what its visitor has typed on the draft's branch, never in the live app", async () => {
  let first = await request('api/drafts')
  equal(first.status, 200)
  let { principal, drafts } = await first.json()
  equal(drafts, [])
  let kept = await request('api/drafts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      principal,
      place: 'book:prompt',
      text: 'A fox at sea',
      over: '',
    }),
  })
  equal(kept.status, 200)
  await kept.body?.cancel()
  let again = await (await request('api/drafts')).json()
  equal(
    again.drafts.map((d: { draft: { text: string } }) => d.draft.text),
    ['A fox at sea'],
  )
  equal(
    await appStore(env.STORE, space, app, env).consume(
      `/query?q=${encodeURIComponent('.draft')}`,
      (r) => r.json(),
      {},
      ADA_OWNS,
    ),
    [],
  )
})

// The branch of the app's store a draft's link pages are on.
let branchOf = async (link: string) =>
  (await dir.drafts(app)).find((d) => d.eid == link)!.branch

// A socket on a draft's link, as its branch holds one: what it was sent.
let heard = async (link: string) => {
  let sent: {
    draft: { link: string; draft: string | null; files: unknown }
  }[] = []
  let branch = await branchOf(link)
  scenario.states.get(storeName(space, app))!.acceptWebSocket({
    readyState: 1,
    send: (data: string) => void sent.push(JSON.parse(data)),
    close: () => {},
    serializeAttachment: () => {},
    deserializeAttachment: () => null,
  } as never, [`branch:${branch}`])
  return sent
}
let write = (path: string, content: string) =>
  run('app_files', { app: 'draft', path, content })

test('the link follows the draft: each write is told to its pages and served on the next request, and the released page stays as it was', async () => {
  await run('app_deploy', { app: 'draft' })
  await write('style.css', 'body { color: plum }')
  let out = await tools[0].run(ctx, { app: 'draft', screenshot: false })
  let link = String(out.value!.url)
  let draft = String(out.value!.draft)
  let at = (path = '') => kernel(new Request(new URL(path, link)), env)
  let page = await (await at()).text()
  ok(page.includes(`data-yak-draft="${draft}"`), page)
  equal(await (await at('style.css')).text(), 'body { color: plum }')
  let sent = await heard(draft)
  await write('style.css', 'body { color: tomato }')
  await write(
    'index.html',
    '<html><head></head><body>Soup tonight</body></html>',
  )
  equal(await (await at('style.css')).text(), 'body { color: tomato }')
  ok((await (await at()).text()).includes('Soup tonight'))
  await until(() => sent.length >= 2)
  equal(sent.map((m) => [m.draft.link, m.draft.draft]), [
    [draft, draft],
    [draft, draft],
  ])
  equal(sent[0].draft.files, [{
    path: 'style.css',
    sha: await digest('body { color: tomato }'),
  }])
  let live = await kernel(new Request('https://ada.yaks.app/draft/'), env)
  let released = await live.text()
  ok(released.includes('Private draft') && !released.includes('Soup'))
  ok(!released.includes('data-yak-draft="'))
})

test('a page host takes a write of its views module from the link in place: the module the link serves, drawn in the same root over the same page graph', async () => {
  let views = (word: string) =>
    `import { define } from ${
      JSON.stringify(import.meta.resolve('@yaks/render'))
    }\n` +
    "export let views = define([{ view: 'Page', match: true, " +
    `render: (b, h) => h('p', null, '${word} ' + b.entity.eid) }])`
  await write('views.js', views('Soup'))
  let out = await tools[0].run(ctx, { app: 'draft', screenshot: false })
  let link = String(out.value!.url)
  let sent = await heard(String(out.value!.draft))
  let { root, document, free } = stage()
  Object.defineProperty(document, 'baseURI', {
    value: link,
    configurable: true,
  })
  let front = client(
    loadVocab([{
      $defs: { pot: { component: true, sync: 'none', properties: {} } },
    }]),
    [],
    { vault: false, wireVault: false, provenance: false },
  )
  await front.mutate([{ entity: { eid: 'pot' }, pot: {} }])
  let graph = front.graph
  // Import the served bytes in Deno, with the fixture naming its render
  // dependency by URL: a data: module has no package resolution context.
  let load = async (url: string) => {
    let text = await (await kernel(new Request(url), env)).text()
    return import('data:text/javascript,' + encodeURIComponent(text))
  }
  let page = await host({
    root,
    views: 'views.js',
    vocab: front.vocab,
    store: front.ent,
    draw: (Entity) => h(Entity, { eid: 'pot', view: 'Page' }),
    load,
  })
  try {
    equal(root.textContent, 'Soup pot')
    let drawn = root.firstChild
    await write('views.js', views('Stew'))
    // A page is told of a write once the write has answered.
    let stew = await digest(views('Stew'))
    await until(() => JSON.stringify(sent.at(-1) ?? '').includes(stew))
    let news = sent.at(-1)!.draft as unknown as {
      files: { path: string; sha: string }[]
    }
    equal(news.files, [{
      path: 'views.js',
      sha: stew,
    }])
    let reloads = 0
    let event = Object.assign(
      new CustomEvent('yak-draft', {
        cancelable: true,
        detail: {
          ...news,
          files: news.files.map((f) => ({
            ...f,
            url: String(new URL(f.path, link)),
          })),
        },
      }),
      { reload: () => reloads++ },
    )
    equal(document.defaultView!.dispatchEvent(event), false)
    await page.settled()
    equal([root.textContent, reloads], ['Stew pot', 0])
    ok(root.firstChild == drawn && front.graph == graph)
  } finally {
    page.close()
    front.close()
    free()
  }
})

test("an app no release has seeded takes its draft's seed on the branch, and an edited seed rewrites those rows, never adding them again", async () => {
  let seed = (text: string) =>
    run('app_files', {
      app: 'sown',
      files: [{
        path: 'seed.json',
        content: JSON.stringify([{
          entity: { eid: '$note' },
          draft_note: { text },
        }]),
      }],
    })
  await run('app_new', { slug: 'sown', title: 'Sown', access: 'public' })
  await run('app_files', {
    app: 'sown',
    files: [
      { path: 'index.html', content: '<html><body>Sown</body></html>' },
      {
        path: 'vocab.json',
        content: JSON.stringify({
          $defs: { draft_note: { properties: { text: { type: 'string' } } } },
        }),
      },
    ],
  })
  await seed('seeded privately')
  let out = await tools[0].run(ctx, { app: 'sown', screenshot: false })
  let link = String(out.value!.url)
  let notes = async () =>
    (await (await kernel(
      new Request(new URL('api/query?q=.draft_note', link)),
      env,
    )).json()).map((r: { draft_note: { text: string } }) => r.draft_note.text)
  await kernel(new Request(link), env)
  equal(await notes(), ['seeded privately'])
  await seed('seeded again')
  await kernel(new Request(link), env)
  equal(await notes(), ['seeded again'])
})

test("an open link rides through its draft's release: its pages hear it and see what was released, and the next draft has a link of its own", async () => {
  await write('index.html', '<html><head></head><body>Before</body></html>')
  let out = await tools[0].run(ctx, { app: 'draft', screenshot: false })
  let link = String(out.value!.url)
  let draft = String(out.value!.draft)
  let at = (path = '') => kernel(new Request(new URL(path, link)), env)
  ok((await (await at()).text()).includes('Before'))
  let sent = await heard(draft)
  await run('app_deploy', { app: 'draft' })
  app = (await dir.app(space, 'draft'))!
  equal((await dir.drafts(app)).map((d) => d.eid), [])
  await until(() => sent.length)
  equal(sent.map((m) => [m.draft.link, m.draft.draft, m.draft.files]), [
    [draft, null, []],
  ])
  let page = await at()
  equal(page.status, 200)
  ok((await page.text()).includes('Before'))
  // Released, the link reads the live rows and never writes them.
  equal((await at('api/query?q=.doc')).status, 200)
  let wrote = await kernel(
    new Request(new URL('api/apply', link), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        entities: [{ entity: { eid: '$x' }, doc: { title: 'Through' } }],
      }),
    }),
    env,
  )
  equal(wrote.status, 403)
  await wrote.body?.cancel()
  await write('index.html', '<html><head></head><body>After</body></html>')
  let next = (await dir.drafts(app)).map((d) => d.eid)
  equal(next.length, 1)
  ok(next[0] != draft)
  ok((await (await at()).text()).includes('Before'))
  let then = await tools[0].run(ctx, { app: 'draft', screenshot: false })
  equal(then.value!.draft, next[0])
  ok(String(then.value!.url) != link)
  ok(
    (await (await kernel(new Request(String(then.value!.url)), env)).text())
      .includes('After'),
  )
})

test("a version's page says what its release changed and opens that version as it shipped, read-only, beside the live app", async () => {
  await write('index.html', '<html><head></head><body>Version A</body></html>')
  await run('app_deploy', { app: 'draft', message: 'Says **A** now.' })
  let shipped = (await dir.app(space, 'draft'))!.version!
  await write('index.html', '<html><head></head><body>Version B</body></html>')
  await run('app_deploy', { app: 'draft', message: 'Says B.' })
  let page = async (n: number) => {
    let res = await manage(
      new Request(`https://yaks.app/ada/versions/draft/${n}`, {
        headers: { cookie: await as(ADA) },
      }),
      env,
    )
    equal(res.status, 200)
    return parseHTML(await res.text()).document
  }
  let then = await page(shipped)
  equal(
    then.querySelector('.Version_Notes')!.textContent,
    'Says A now.',
  )
  let [view, open] = [...then.querySelectorAll('.Version_Acts a')]
    .map((a) => a.getAttribute('href')!)
  equal(open, 'https://ada.yaks.app/draft/')
  let at = (path = '', init?: RequestInit) =>
    kernel(new Request(new URL(path, view), init), env)
  // It shipped with no worker, so its release's files answer: nothing is built
  // for the link.
  let built: string[] = []
  let put = env.BLOBS.put.bind(env.BLOBS)
  {
    using _ = stub(
      env.BLOBS,
      'put',
      ((...args: Parameters<typeof put>) => {
        if (args[0].includes('/.releases/')) built.push(args[0])
        return put(...args)
      }) as typeof put,
    )
    ok((await (await at()).text()).includes('Version A'))
  }
  equal(built, [])
  let wrote = await at('api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      entities: [{ entity: { eid: '$x' }, doc: { title: 'Through' } }],
    }),
  })
  equal(wrote.status, 403)
  await wrote.body?.cancel()
  let typed = await at('api/drafts', { method: 'POST', body: '{}' })
  equal(typed.status, 403)
  await typed.body?.cancel()
  let now = await page(shipped + 1)
  equal(
    [...now.querySelectorAll('.Version_Acts a')].map((a) => a.textContent),
    ['Open the app'],
  )
  let missing = await manage(
    new Request(`https://yaks.app/ada/versions/draft/${shipped + 2}`, {
      headers: { cookie: await as(ADA) },
    }),
    env,
  )
  equal(missing.status, 404)
  await missing.body?.cancel()
})

test('two drafts of one app preview side by side, each at its own link on its own branch', async () => {
  let one = await run('app_files', {
    app: 'draft',
    path: 'index.html',
    content: '<html><body>Warm</body></html>',
  })
  let two = await run('app_files', {
    app: 'draft',
    draft: 'new',
    path: 'index.html',
    content: '<html><body>Plain</body></html>',
  })
  let shown = async (draft: unknown) => {
    let out = await tools[0].run(ctx, {
      app: 'draft',
      draft,
      screenshot: false,
    })
    return {
      url: String(out.value!.url),
      text: await (await kernel(new Request(String(out.value!.url)), env))
        .text(),
    }
  }
  let [warm, plain] = [
    await shown(one.value!.draft),
    await shown(two.value!.draft),
  ]
  ok(warm.url != plain.url)
  ok(warm.text.includes('Warm') && !warm.text.includes('Plain'))
  ok(plain.text.includes('Plain') && !plain.text.includes('Warm'))
  let branches = await Promise.all(
    [one.value!.draft, two.value!.draft].map((d) => branchOf(String(d))),
  )
  ok(branches[0] != branches[1], branches.join(' '))
})

test('a preview names the files its draft and a release since its base both changed', async () => {
  let files = (title: string) => [{
    path: 'index.html',
    content: `<html><body>${title}</body></html>`,
  }]
  await run('app_new', { slug: 'mixed', title: 'Mixed', access: 'public' })
  await run('app_files', { app: 'mixed', files: files('First') })
  await run('app_deploy', { app: 'mixed' })
  let [ours, theirs] = [
    await run('app_files', { app: 'mixed', draft: 'new', files: files('A') }),
    await run('app_files', { app: 'mixed', draft: 'new', files: files('B') }),
  ].map((out) => out.value!.draft)
  let shown = () =>
    tools[0].run(ctx, { app: 'mixed', draft: ours, screenshot: false })
  equal((await shown()).value!.crossed, undefined)
  await run('app_deploy', { app: 'mixed', draft: theirs })
  let after = await shown()
  equal(after.value!.crossed, ['index.html'])
  ok(after.text.includes('changed index.html'), after.text)
  // The free plan's apps are few, and later tests make their own.
  await run('app_delete', { app: 'mixed' })
})

// The platform declares `event` (@yaks/events). An app that declared it first
// keeps it (vocab.ts `unsaid`), in its draft's link as in its deploys.
test('a draft keeps a platform word its app held before the platform declared it, and a new app may not take it', async () => {
  let event = { properties: { starts: { type: 'string' } } }
  let vocab = {
    path: 'vocab.json',
    content: JSON.stringify({ $defs: { event } }),
  }
  let page = { path: 'index.html', content: '<html><body>Held</body></html>' }
  for (let slug of ['held', 'taker']) {
    await run('app_new', { slug, title: slug, access: 'public' })
    await run('app_files', { app: slug, files: [page] })
    await run('app_deploy', { app: slug })
  }
  let held = (await dir.app(space, 'held'))!
  let was = await declarationOf(env, space, held)
  await keepDeclaration(env, space, held, releaseOf(held), {
    ...was,
    vocab: { $defs: { ...was.vocab.$defs, event } },
  })
  let shown = async (slug: string) => {
    await run('app_files', { app: slug, files: [vocab] })
    let out = await tools[0].run(ctx, { app: slug, screenshot: false })
    return kernel(new Request(String(out.value!.url)), env)
  }
  equal((await shown('held')).status, 200)
  await throws(
    () => shown('taker'),
    'event is a component the platform already declares',
  )
})

test('preview viewport uses CSS pixels at phone and desktop widths, and settles unless told how long to wait', async () => {
  equal(viewport({ width: 390, height: 844, wait: 0 }), {
    width: 390,
    height: 844,
    wait: 0,
  })
  equal(viewport({}), { width: 1280, height: 900, wait: 1000, settle: true })
  equal(viewport({ wait: 1000 }), { width: 1280, height: 900, wait: 1000 })
  await throws(() => viewport({ width: 0 }))
  await throws(() => viewport({ height: 3000 }))
})

test('a stylesheet from a new draft state answers while its branch cannot take new words', async () => {
  await using runtime = platform(SECRET, { BUILDER: operators })
  let { env } = runtime
  let { dir } = await seeded(env, 'public', runtime.dir)
  let ctx: Ctx = { env, dir, person: ADA }
  let run = (name: string, args: Record<string, unknown>) =>
    TOOLS.find((t) => t.name == name)!.run(
      ctx,
      name == 'app_deploy'
        ? { message: 'Publish the previewed changes.', ...args }
        : args,
    )
  await run('app_new', {
    slug: 'preview-css',
    title: 'Styles',
    access: 'public',
  })
  await run('app_files', {
    app: 'preview-css',
    files: [{
      path: 'index.html',
      content: '<html><body>Styles</body></html>',
    }],
  })
  let link = (await tools[0].run(ctx, {
    app: 'preview-css',
    screenshot: false,
  })).value!.url as string
  await run('app_files', {
    app: 'preview-css',
    files: [
      { path: 'style.css', content: 'body { color: teal }' },
      {
        path: 'vocab.json',
        content:
          '{"$defs":{"draft_style":{"properties":{"tone":{"type":"string"}}}}}',
      },
    ],
  })
  let namespace = env.STORE!
  let attempted = 0
  let failing = {
    ...env,
    STORE: {
      ...namespace,
      get(id: Parameters<typeof namespace.get>[0]) {
        let base = namespace.get(id)
        return {
          fetch(request: Request) {
            if (new URL(request.url).pathname == '/vocab') {
              attempted++
              return Promise.resolve(
                new Response('Store offline', { status: 500 }),
              )
            }
            return base.fetch(request)
          },
        }
      },
    },
  }
  let ask = (path: string, bind = failing) =>
    preview(new Request(new URL(path, link)), bind)
  let css = await ask('style.css')
  equal([css.status, await css.text(), attempted], [
    200,
    'body { color: teal }',
    0,
  ])
  await throws(() => ask(''), 'Store offline')
  equal(attempted, 1)
  equal((await preview(new Request(link), env)).status, 200)
})
test('a preview shows shared data but no personal rows, before or after release', async () => {
  await using runtime = platform(SECRET, { BUILDER: operators })
  let { env } = runtime
  let { dir } = await seeded(env, 'private', runtime.dir)
  let ctx: Ctx = { env, dir, person: ADA }
  let run = (name: string, args: Record<string, unknown>) =>
    TOOLS.find((t) => t.name == name)!.run(ctx, {
      message: 'Preview privacy',
      ...args,
    })
  let slug = 'preview-privacy'
  await run('app_new', { slug, title: 'Preview privacy', access: 'private' })
  await run('app_files', {
    app: slug,
    files: [
      { path: 'index.html', content: '<p>Before</p>' },
      {
        path: 'vocab.json',
        content: JSON.stringify({
          $defs: {
            known: {
              personal: 'by',
              properties: {
                by: { type: 'string', ref: 'entity', death: 'keep' },
                text: { type: 'string' },
              },
            },
          },
        }),
      },
    ],
  })
  await run('app_deploy', { app: slug })
  let live = (path: string) => `https://ada.yaks.app/${slug}/api/${path}`
  let signed = { cookie: await as(ADA) }
  let post = (url: string, body: object, headers = {}) =>
    kernel(
      new Request(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
    )
  let applied = await post(live('apply'), [
    { entity: { eid: '$personal' }, known: { text: 'Only Ada' } },
    { entity: { eid: '$shared' }, doc: { title: 'Shared' } },
  ], signed)
  equal(applied.status, 200)
  let ids = (await applied.json()).map((row: { entity: { eid: string } }) =>
    row.entity.eid
  )
  let personal = `query?q=.entity.eid=${ids[0]}%20.known`
  let shared = `query?q=.entity.eid=${ids[1]}%20.doc`
  await run('app_files', {
    app: slug,
    path: 'index.html',
    content: '<p>After</p>',
  })
  let out = await tools[0].run(ctx, { app: slug, screenshot: false })
  let link = String(out.value!.url)
  let at = (path: string) => new URL('api/' + path, link).href
  let query = async (url: string, headers = {}) => {
    let res = await kernel(new Request(url, { headers }), env)
    equal(res.status, 200, await res.clone().text())
    return await res.json()
  }
  equal((await query(live('query?q=.known'), signed)).length, 1)
  let check = async () => {
    equal(await query(at(personal)), [])
    equal(await query(at(personal), signed), [])
    equal(await query(at(personal + '%20.count')), { count: 0 })
    equal((await query(at(shared))).length, 1)
  }
  await check()
  let guest = await post(at('apply'), [{
    entity: { eid: '$guest' },
    known: { text: 'Link instrument' },
  }])
  equal(guest.status, 200)
  let rows = await guest.json()
  if (rows.length) {
    equal(
      await query(at(`query?q=.entity.eid=${rows[0].entity.eid}%20.known`)),
      [],
    )
  }
  await check()
  await run('app_deploy', { app: slug })
  await check()
  equal(await query(at('query?q=.known')), [])
  let refused = await post(at('apply'), [{ doc: { title: 'Not live' } }])
  equal(refused.status, 403)
  await refused.body?.cancel()
  equal((await query(live('query?q=.known'), signed)).length, 1)
})
