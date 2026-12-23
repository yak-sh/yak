// app_files' write path, at its seams (T-34337). The tool itself runs
// through the whole kernel (mcp_test.ts), which is where the whole gesture is held; what is
// here is the four pieces a caller actually gets wrong — the op it did not
// say, the file it miscounted, the patch that matched twice, the URL it
// reached for — each a function, so a case is a line.
import { addressOf, bucketObjects, PIECE, streamOf } from '@yaks/blob'
import { memoryBucket } from '../../packages/blob/testing.ts'
import { test, until } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import {
  call,
  type Ctx,
  edits,
  type Listed,
  opOf,
  type Out,
  parses,
  pinning,
  recover,
  sri,
  stored,
  TOOLS,
} from './tools.ts'
import { patching } from '@yaks/platform/app-patch'
import { digest } from '@yaks/graph/sha256'
import { owned } from './directory-fixture.ts'
import { platform as rows } from './directory-rows-probe.ts'
import { lifecycleStores } from './app-lifecycle-probe.ts'
import { operators } from './operator-service-probe.ts'
import { driver } from '@yaks/durable-object'
import { durable } from '../../packages/durable-object/testing.ts'
import { snapshot } from '../../packages/sqlite/testing.ts'
import { storage } from '@yaks/sqlite'
import { hop } from '@yaks/workerd/hops'
import { appStore, directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { inApp } from './tool.ts'
import { accept } from './invite.ts'
import { narrowed } from './grants.ts'
import type { Address, Binding } from '@yaks/cloudflare-mail'
import { outgoing } from './post.ts'
import { letters } from './letters.ts'
import { invokePackage } from './package-tools.ts'
import { type Graph, graph, mint } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { type Effects, effects } from '@yaks/effects'
import { mailbox, mailDoc } from '@yaks/mail'
import { runs as mailRuns } from '@yaks/mail/tools'
import { ram } from '@yaks/ram'
import { cleanup } from '@yaks/testing'
import { stores } from './app-store-probe.ts'
import { clock } from '@yaks/workerd/timing'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { stages } from '../../bin/app-deploy-time.ts'
import { running } from './agent.ts'
import { copyOf, type ServingCopyDoor } from '@yaks/platform/directory-copy'
import { ServingCopy } from '@yaks/durable-object/serving-copy'
import { within } from '@yaks/workerd/defects'

// Every app app_list answered as data, across its spaces.
let apps = (out: Out) =>
  (out.value as { spaces: Listed[] }).spaces.flatMap((s) => s.apps)

// The kernel opens an invocation around each connector request. The directory
// batches that invocation's reads, and the clock counts its own trips.
let measured = async (ctx: Ctx, run: (ctx: Ctx) => Promise<unknown>) => {
  let c = clock()
  await within(ctx.env, {}, () => c.counting(() => run({ ...ctx, clock: c })))
  return stages(c.header())
}

// These fixtures count SQL and store doors, so the directory and app API keep
// SQLite and its production driver while leaving Store deployment duties out.
let platform = (secret: string, vars: Partial<Env> = {}) => {
  let count = () => hop('stmts')
  let runtime = rows(secret, { BUILDER: operators, ...vars }, {
    copy: copyOf(vars),
    storage: (vocab) => {
      let db = durable(snapshot(vocab))
      cleanup(() => db[Symbol.dispose]())
      return storage(driver(db, undefined, count), vocab, {
        schemaReady: () => true,
      })
    },
  })
  let host = lifecycleStores(runtime.env, (_name, from) => durable(from), count)
  return {
    ...runtime,
    settled: async () => {
      await runtime.settled()
      await host.settled()
    },
  }
}

test('staging tool URLs and app mail use the same configured host', async () => {
  let delivered: { to: string | string[]; from: Address }[] = []
  let pools = new WeakMap<Graph, Effects>()
  let { env } = rows('staging-tool-secret', {
    APEX: 'yaks.fyi',
    MAIL: {
      send: (letter) => {
        delivered.push({ to: letter.to, from: letter.from })
        return Promise.resolve({ messageId: 'sent' })
      },
    } satisfies Binding,
  })
  stores(env, undefined, {
    declaration: {},
    graph: (vocab) => {
      let fx = effects(vocab, {
        write: (rows) => g.apply(rows, { trusted: true }),
      })
      let g = graph({
        vocab,
        storage: ram(vocab),
        plugins: [
          fx,
          mailbox({
            domain: env.APEX,
            sender: outgoing(env),
            effects: fx,
          }),
        ],
      })
      pools.set(g, fx)
      cleanup(() => fx.stop())
      return g
    },
    settled: async (g) => {
      let fx = pools.get(g)!
      await fx.work(g)
      await fx.idle()
    },
    tools: () =>
      loadTools([mailDoc], mailRuns(null, { domain: env.APEX }))
        .filter((t) => t.name == 'mail_send'),
  })
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ctx: Ctx = {
    env,
    dir,
    person: 'a0000000-0000-4000-8000-0000000000ad',
  }
  let space = await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  assertStringIncludes(space.text, 'https://ada.yaks.fyi/')
  let made = await call(ctx, 'app_new', {
    space: 'ada',
    slug: 'recipes',
    title: 'Recipes',
  })
  assertStringIncludes(made.text, 'https://ada.yaks.fyi/')
  let draft = made.value?.draft
  assert(typeof draft == 'string')
  assertEquals(made.value, {
    eid: (made.value as { eid: string }).eid,
    url: 'https://ada.yaks.fyi/recipes/',
    deployed: false,
    draft,
  })
  let listed = await call(ctx, 'app_list', {})
  assertStringIncludes(listed.text, 'https://ada.yaks.fyi/recipes/')
  assertEquals(apps(listed)[0].mailbox, 'ada.recipes@yaks.fyi')
  assertStringIncludes(
    (await call(ctx, 'about', {})).text,
    'yourname.yaks.fyi/<app>/',
  )
  await call(ctx, 'app_files', {
    space: 'ada',
    app: 'recipes',
    path: 'dishes.csv',
    content: 'title\nPudding\n',
  })
  await assertRejects(
    () =>
      call(ctx, 'store_load', {
        space: 'ada',
        app: 'recipes',
        path: 'dishes.csv',
        as: 'undeclared',
      }),
    Error,
    'https://yaks.fyi/docs.md',
  )
  await assertRejects(
    () =>
      call(ctx, 'domain_attach', { space: 'ada', hostname: 'test.yaks.fyi' }),
    Error,
    'test.yaks.fyi is on yaks.fyi',
  )

  let [listing] = letters(ctx)
  assertStringIncludes(listing.description!, '<space>.<app>@yaks.fyi')
  let out = await invokePackage(ctx, 'mail_send', {
    space: 'ada',
    app: 'recipes',
    to: 'ana@books.example',
    subject: 'Dinner',
    body: 'Bring pudding.',
  }) as unknown as { mail?: { from: string } }[]
  assertEquals(out.find((b) => b.mail)?.mail?.from, 'ada.recipes@yaks.fyi')
  // A tool takes the call, its arguments on it, and the graph (@yaks/tools):
  // mail_list answers the letters themselves.
  let asked = (args: Record<string, unknown>) =>
    [{ entity: { eid: 'c1' }, call: { args } }, {} as Graph] as const
  let sent = await listing.run(
    ...asked({ space: 'ada', app: 'recipes', direction: 'sent' }),
  ) as unknown as { mail: { from: string } }[]
  assertEquals(sent.map((l) => l.mail.from), ['ada.recipes@yaks.fyi'])
  let { store } = await inApp(ctx, { space: 'ada', app: 'recipes' })
  let read = await store('/query?q=.mail', {}, {
    'x-yak-person': ctx.person,
    'x-yak-role': 'owner',
  })
  assertEquals(read.status, 200)
  assertEquals((await read.json())[0].mail.from, 'ada.recipes@yaks.fyi')
  assertEquals(delivered, [{
    to: 'ana@books.example',
    from: 'ada.recipes@yaks.fyi',
  }])
})

// The listing answers who the caller is in each space it lists, off the
// directory's own `member` row (T-35384). It is the only door that says a role
// for every space at once: before this, a client had to ask each space's front
// app `/who`, one round trip apiece, for a fact the directory already held.
test('app_list says the caller’s role in each space it lists', async () => {
  let { env } = rows('member-role-secret', {
    MAIL: { send: () => Promise.resolve({ messageId: 'sent' }) },
  })
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let hers = 'a0000000-0000-4000-8000-00000000ada0'
  let ada: Ctx = { env, dir, person: hers }
  await call(ada, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ada, 'member_add', {
    space: 'ada',
    email: 'bo@books.example',
    role: 'viewer',
  })
  let bo = { env, dir, person: (await dir.personAt('bo@books.example'))! }
  await call(bo, 'space_new', { slug: 'bo', title: 'Bo' })
  // Invited is not in: the seat is his once he accepts (invite.ts).
  let space = (await dir.space('ada'))!
  assertEquals(await dir.spaces(bo.person), [(await dir.space('bo'))!])
  let invite = (await dir.invite(space.eid, bo.person))!
  await accept(dir, { ...invite, person: bo.person }, { space, app: null })

  // The seat is on the space's own line — a tool answers words and the
  // bundles they ride on, and a second structured copy of them is gone.
  let seen = async (as: Ctx) =>
    (await call(as, 'app_list', {})).text
      .split('\n')
      .filter((l) => l.includes(' — you are '))
      .map((l) => [l.split(' — ')[0], l.split(' — you are ')[1]])
  assertEquals(await seen(ada), [['ada', 'an owner']])
  // Hers is her own; his is the seat she gave him, said as the directory
  // says it — never guessed at from the fact that he can see it at all.
  assertEquals(await seen(bo), [['ada', 'a viewer'], ['bo', 'an owner']])
  // A custom-domain visitor may hold a session for a space without a seat
  // in it. Naming that space never makes the visitor its owner.
  let his = (await dir.space('bo'))!
  assertEquals(
    await seen({
      ...ada,
      dir: narrowed(dir, his.slug, his.eid),
      who: { person: hers, via: 'session', space: his.slug, spaceEid: his.eid },
    }),
    [],
  )
})

let bytes = (s: string) => new TextEncoder().encode(s)

// The tool as an agent reads it, since the description is the contract and
// the builder gets it through the same roster (builder.ts).
let app_files = TOOLS.find((t) => t.name == 'app_files')!

test('file arguments select an unambiguous operation', () => {
  assertEquals(opOf({ path: 'index.html', content: '<h1>hi' }), 'write')
  assertEquals(opOf({ path: 'a.wasm', base64: 'AGFzbQ==' }), 'write')
  assertEquals(opOf({ files: [{ path: 'index.html', content: '' }] }), 'write')
  // An empty string is content: a file may be emptied without being deleted.
  assertEquals(opOf({ path: 'x.css', content: '' }), 'write')
  // What the caller said always wins over what it looks like.
  assertEquals(opOf({ op: 'read', path: 'index.html' }), 'read')
  assertEquals(opOf({ op: 'patch', path: 'a', content: 'b' }), 'patch')
  assertEquals(opOf({ app: 'recipes' }), 'list')
  assertEquals(opOf({ app: 'recipes', draft: 'new' }), 'list')
  assertEquals(opOf({ path: 'index.html' }), 'read')
  assertEquals(opOf({ paths: ['index.html'] }), 'read')
  assertEquals(opOf({ path: 'index.html', find: 'old', replace: '' }), 'patch')
  assertEquals(
    opOf({ edits: [{ path: 'index.html', find: 'old', replace: '' }] }),
    'patch',
  )
  assertEquals(opOf({ path: 'index.html', content: 'new', find: 'old' }), '')
})

// Hashing supplies the stored answer; its formatting and parsing are the subject.
let [pageSha, jsSha, jsonSha, brokenSha, yamlSha] = await Promise.all([
  '<!doctype html><h1>hi</h1>',
  '{',
  '{"serves": 4}',
  '{"a": [1, 2, 3}',
  'recipe:\n  serves: number\n',
].map((text) => digest(bytes(text))))
let page = bytes('<!doctype html><h1>hi</h1>')

test('a write answers what it stored, and json answers whether it parses', () => {
  assertEquals(
    stored('index.html', page, pageSha),
    '26 bytes, sha256 ' + pageSha,
  )
  // Only a declaration file is parsed: a .js file full of braces is not JSON
  // and saying so of it would be noise on every write.
  assertEquals(
    stored('app.js', bytes('{'), jsSha),
    `1 bytes, sha256 ${jsSha}`,
  )
  let ok = bytes('{"serves": 4}')
  assertStringIncludes(stored('vocab.json', ok, jsonSha), ', parsed')
  // The bracket run miscounted in a transcription: the verdict rides the
  // same answer, and it carries the position.
  let broke = bytes(`{"a": [1, 2, 3}`)
  let said = stored('data.json', broke, brokenSha)
  assertStringIncludes(said, '15 bytes, sha256 ')
  assertStringIncludes(said, 'NOT valid JSON')
  assertStringIncludes(said, 'position 14')
  // A file cut short has its position too — the end of what arrived.
  assertStringIncludes(
    parses('data.json', bytes('{"a": ')),
    'NOT valid JSON',
  )
  assertEquals(parses('data.json', bytes('[]')), 'parsed')
  // And a .yml is read in its own language (@yaks/yaml, M-34605), so the
  // format an app writes its words in is checked where it is written.
  let yml = bytes('recipe:\n  serves: number\n')
  assertStringIncludes(stored('vocab.yml', yml, yamlSha), ', parsed')
  assertStringIncludes(
    parses('vocab.yml', bytes('recipe:\n - a\n  b: c\n')),
    'NOT valid YAML',
  )
})

test('a patch replaces exactly one match, or refuses saying how many', () => {
  let page = '<h1>Old</h1>\n<p>Old news</p>\n'
  let patch = (was: string, find: string, replace: string) =>
    patching({ 'index.html': was }, [{ path: 'index.html', find, replace }])
      .texts['index.html']
  assertEquals(
    patch(page, '<h1>Old</h1>', '<h1>New</h1>'),
    '<h1>New</h1>\n<p>Old news</p>\n',
  )
  // Empty removes, which is how a line goes away.
  assertEquals(
    patch(page, '<p>Old news</p>\n', ''),
    '<h1>Old</h1>\n',
  )
  // A replacement is text: `$&` is two characters, not a back-reference.
  assertEquals(patch('a b', 'b', '$& $`'), 'a $& $`')
  assertStringIncludes(
    assertThrows(() => patch(page, 'Nowhere', 'x'), Error).message,
    'find matched 0 times in index.html — a patch replaces exactly one: ' +
      'read the file back',
  )
})

test('an ambiguous patch gives the count and the starting line of each match', () => {
  let page = 'before Old\r\ntext\r\n\r\nafter Old\r\ntext'
  let why = assertThrows(() =>
    patching({ 'index.html': page }, [{
      path: 'index.html',
      find: 'Old\r\ntext',
      replace: 'New',
    }]), Error).message
  assertStringIncludes(why, 'find matched 2 times in index.html')
  assertStringIncludes(why, 'Add surrounding text to find')
  assertStringIncludes(why, 'all: true to replace every match')
  assertStringIncludes(
    why,
    '\nline 1, column 8: before Old\nline 4, column 7: after Old',
  )
})

test('an ambiguous patch gives context for each match even across many lines', () => {
  let page = Array.from({ length: 12 }, (_, i) => `Item ${i + 1}`).join('\n')
  let { message } = assertThrows(
    () =>
      patching({ 'items.txt': page }, [{
        path: 'items.txt',
        find: 'Item',
        replace: 'Entry',
      }]),
    Error,
  )
  assertEquals(
    message.split('\n').slice(1),
    page.split('\n').map((item, i) => `line ${i + 1}, column 1: ${item}`),
  )
})

test('a batch patch locates repeated matches on the same line after earlier edits', () => {
  let path = 'worker.js'
  let texts = { [path]: 'send(old); send(old);' }
  let { message } = assertThrows(() =>
    patching(texts, [
      { path, find: 'send(old);', replace: 'send(old, first);', all: true },
      { path, find: 'old', replace: 'fresh' },
    ]), Error)
  assertStringIncludes(message, 'find matched 2 times in worker.js (edits[1])')
  assertStringIncludes(message, '\nline 1, column 6: send(old, first);')
  assertStringIncludes(message, '\nline 1, column 24: send(old, first);')
  assertEquals(texts[path], 'send(old); send(old);')
})

test('a patch takes a list of edits across files, in order, all or none', () => {
  let texts = {
    'a.css': 'h1 { color: red }\np { color: red }\n',
    'b.html': '<h1>Old</h1>',
  }
  let list = edits({
    edits: [
      {
        path: 'a.css',
        find: 'h1 { color: red }',
        replace: 'h1 { color: blue }',
      },
      { path: '/b.html', find: 'Old', replace: 'New' },
      // A later edit to a file sees the earlier one.
      { path: 'a.css', find: 'color: red', replace: 'color: green' },
    ],
  })
  assertEquals(patching(texts, list), {
    texts: {
      'a.css': 'h1 { color: blue }\np { color: green }\n',
      'b.html': '<h1>New</h1>',
    },
    results: [
      { path: 'a.css', line: 1, hits: 1 },
      { path: 'b.html', line: 1, hits: 1 },
      { path: 'a.css', line: 2, hits: 1 },
    ],
  })
  // The lone form is a list of one.
  assertEquals(edits({ path: 'a', find: 'x', replace: '' }), [
    { path: 'a', find: 'x', replace: '' },
  ])
  let refused = (args: Record<string, unknown>, t = texts) =>
    assertThrows(() => patching(t, edits(args)), Error).message
  let missed = refused({ edits: [list[0], { ...list[0], replace: '' }] })
  assertStringIncludes(missed, 'find matched 0 times in a.css (edits[1])')
  assertStringIncludes(missed, 'Edits apply in order')
  assertStringIncludes(missed, 'text left by any earlier edits')
  assertEquals(texts['a.css'], 'h1 { color: red }\np { color: red }\n')
  assertStringIncludes(
    refused({ edits: [list[0], { path: 'c.js', find: 'x', replace: '' }] }),
    'no file c.js (edits[1]); it holds a.css, b.html',
  )
  assertStringIncludes(
    refused({ edits: [{ path: 'a.css', find: 'x' }] }),
    'edits[0].replace is required',
  )
  assertStringIncludes(
    refused({ path: 'a.css', old_string: 'x', new_string: 'y' }),
    'send old_string as find and new_string as replace',
  )
  assertStringIncludes(refused({ edits: [] }), 'edits: a list of')
})

test('an all patch replaces every non-overlapping match with literal text', () => {
  let edit = { path: 'a.txt', find: 'xx', replace: '$&', all: true }
  assertEquals(patching({ 'a.txt': 'xxx\nxx' }, [edit]), {
    texts: { 'a.txt': '$&x\n$&' },
    results: [{ path: 'a.txt', line: 1, hits: 2 }],
  })
  assertThrows(
    () => patching({ 'a.txt': 'none' }, [edit]),
    Error,
    'find matched 0 times',
  )
})

let emptyDigest = await digest(new Uint8Array())

test('an integrity hash is base64 of the same digest, not the hex', () => {
  // The empty string's sha256, in the encoding an <script integrity> wants.
  assertEquals(
    sri(emptyDigest),
    '47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=',
  )
})

test('the tool teaches every op it answers', () => {
  let input = app_files.input as {
    properties: Record<string, { enum?: string[] }>
  }
  assertEquals(input.properties.op.enum, [
    'list',
    'read',
    'write',
    'patch',
    'fetch',
    'delete',
    'history',
    'restore',
    'discard',
    'describe',
  ])
  for (let arg of ['find', 'replace', 'url', 'sha', 'at', 'draft']) {
    assertEquals(typeof input.properties[arg], 'object', `${arg} is described`)
  }
  // Every op is taught in the description itself, the destructive ones with
  // their way back (history, restore; T-34508, T-34509): an agent reading the
  // tool is told before it hesitates, not after.
  for (let op of input.properties.op.enum!) {
    assertMatch(app_files.description, new RegExp(`\\b${op}( \\([^)]*\\))?: `))
  }
  for (let word of ['sha256', 'parses']) {
    assertStringIncludes(app_files.description, word)
  }
})

// Each app's SQLite API accepts its initial declaration before the measured
// gesture: installing its graph is setup, not a round trip of the gesture.
let booted = async (ctx: Ctx) => {
  for (let space of await ctx.dir.spaces(ctx.person)) {
    for (let app of await ctx.dir.apps(space)) {
      let deployed = await appStore(ctx.env.STORE, space, app)('/vocab', {
        method: 'POST',
        body: '{}',
      }, KERNEL)
      assertEquals(deployed.status, 200, await deployed.text())
    }
  }
}

// How many round trips a deploy took, on its own answer (@yaks/workerd/timing, hops.ts):
// `hops` is the store doors it went through (door.ts), `stmts` their SQL,
// and `r2` the bucket operations (@yaks/platform/bucket `counted`).
// The numbers are asserted exactly, and that is the point of the test: a
// duration says a deploy got slower, and only a count says it got slower
// because something started asking one file at a time. Read back through the
// bench's own parser (bin/app-deploy-time.ts `stages`), so what a run records
// is what the header says.
// Measure the deployment and bucket/cache scenarios once during setup.
let deployRoundTrips = await (async () => {
  let { env } = platform('hops-secret')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ADA = 'a0000000-0000-4000-8000-0000000000ad'
  let setup: Ctx = { env, dir, person: ADA }
  await call(setup, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(setup, 'app_new', {
    space: 'ada',
    slug: 'recipes',
    title: 'R',
    blank: true,
  })
  await booted(setup)

  // A request is one Ctx and one clock (mcp.ts), so each gesture below gets
  // its own — a per-request memo shared across two calls would count the
  // second one short.
  let costs = (name: string, args: Record<string, unknown>) =>
    measured(setup, (ctx) => call(ctx, name, args))

  let write = {
    space: 'ada',
    app: 'recipes',
    files: [
      { path: 'index.html', content: '<h1>hi</h1>' },
      { path: 'style.css', content: 'h1{color:teal}' },
    ],
  }
  let written = await costs('app_files', write)
  let resent = await costs('app_files', write)
  let deploy = await costs('app_deploy', {
    space: 'ada',
    app: 'recipes',
    message: 'Release the recipes page.',
  })
  let list = { space: 'ada', app: 'recipes', op: 'list' }
  let listing = await costs('app_files', list)
  let read = {
    space: 'ada',
    app: 'recipes',
    op: 'read',
    path: 'index.html',
  }
  await costs('app_files', read)
  let reread = await costs('app_files', read)
  let listed = await call(setup, 'app_files', list)
  return { written, resent, deploy, listing, reread, listed }
})()
// A deploy whose run died holding its fence (a restart cut it off past the
// take) leaves no release, and its recovery lifts that fence, so the release
// asked next takes its turn at once rather than waiting the fence out
// (versions.ts `ABANDONED`). Another release's fence stays.
test('a deploy that died holding its fence lifts it as it recovers', async () => {
  let { env } = platform('dead-fence-secret')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ctx: Ctx = { env, dir, person: 'a0000000-0000-4000-8000-0000000000ad' }
  await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ctx, 'app_new', {
    space: 'ada',
    slug: 'site',
    title: 'Site',
    blank: true,
  })
  await booted(ctx)
  let target = { space: 'ada', app: 'site' }
  await call(ctx, 'app_files', {
    ...target,
    files: [{ path: 'index.html', content: '<h1>hi</h1>' }],
  })
  let fence = async () => {
    dir.reread()
    return (await dir.app((await dir.space('ada'))!, 'site'))!.fence ?? null
  }
  // The run stops for good once it holds the fence, as one a restart ended.
  let c = clock()
  let died: Ctx = {
    ...ctx,
    call: mint(),
    clock: {
      ...c,
      time: (name, work, said) =>
        name == 'staged' ? new Promise(() => {}) : c.time(name, work, said),
    },
  }
  void call(died, 'app_deploy', target)
  let held = await until(fence, { label: 'the dead run took its fence' })
  let unreleased = { deployed: false, live: 0, interrupted: true }
  assertEquals(
    (await recover({ ...ctx, call: mint() }, 'app_deploy', target))?.value,
    unreleased,
  )
  assertEquals(await fence(), held)
  // With no release committed under its call, the recovery says so for
  // certain, so its caller sends it again rather than guessing.
  assertEquals((await recover(died, 'app_deploy', target))?.value, unreleased)
  assertEquals(await fence(), null)
  let asked = { ...ctx, call: mint() }
  let next = await call(asked, 'app_deploy', target)
  assertEquals(next.value?.version, 1)
  // A run in the caller's own process (the Operator's) keeps the receipt
  // too, so its recovery finds the release that committed.
  assertEquals((await recover(asked, 'app_deploy', target))?.value?.version, 1)
})

test('a deploy says how many round trips it took', async () => {
  let { written, resent, deploy, listing, reread, listed } = deployRoundTrips
  for (let { stmts } of [written, resent, deploy, listing]) assert(stmts > 0)
  // The first draft writes its Git objects and content-addressed files using
  // the bytes already in hand, in one apply that asks the git store nothing
  // first. A resend reuses the same draft without touching the bucket.
  assertEquals({ hops: written.hops, r2: written.r2 }, { hops: 4, r2: 5 })
  assertEquals(resent.r2, 0)
  assert(deploy.hops <= 33, JSON.stringify(deploy))
  // Deploy reads the page once, for validation and packing alike, opens the
  // stylesheet to check its references, and puts the release index,
  // declaration, app commit and space commit. No asset has left service on
  // this first release, so it writes no pointer.
  assertEquals(deploy.r2, 10)
  assertEquals(listing.r2, 0)
  // Once the release's index is held, reading a file costs only its bytes.
  assertEquals(reread.r2, 1)
  assertEquals(listed.value?.files, [
    {
      path: 'index.html',
      sha: await digest('<h1>hi</h1>'),
    },
    {
      path: 'style.css',
      sha: await digest('h1{color:teal}'),
    },
  ])
  assertEquals(listed.value?.unreleased, false)
})

// The same change through the connector's own door (mcp.ts): a signed
// directory over the serving copy, opened again after each directory commit
// (`reopen`), and the tool answered as the door answers it (agent.ts
// `running`). Every directory read is a round trip from wherever the request
// landed, a hundred milliseconds from Stockholm (T-130730), so the count is
// what holds a deploy's time: a request asks each question once until it
// writes, and a target it holds is read again in one.
let signedRoundTrips = await (async () => {
  let core = new ServingCopy({
    persistence: { read: () => undefined, write: () => {} },
  })
  // The copy's object answers a miss as null (index.ts `PublicDirectory`).
  let missed = <T>(read: () => T) => {
    try {
      return Promise.resolve(read())
    } catch {
      return Promise.resolve(null)
    }
  }
  let door: ServingCopyDoor = {
    begin: () => Promise.resolve(core.begin()),
    finish: (n) => Promise.resolve(core.finish(n)),
    revision: () => Promise.resolve(core.revision),
    settle: (n, committed) => Promise.resolve(core.settle(n, committed)),
    valid: (n) => Promise.resolve(core.valid(n)),
    publish: (n, key, body) => Promise.resolve(core.publish(n, key, body)),
    put: (n, key, body) => Promise.resolve(core.put(n, key, body)),
    read: (key) => missed(() => core.read(key)),
    get: (key) => missed(() => core.get(key)),
  }
  let { env } = platform('signed-hops-secret', {
    SERVING_COPY: { idFromName: (name) => name, get: () => door },
  })
  let reopen = () =>
    directory({ fetch: (r) => dirPart.fetch(r, env) }, { copy: copyOf(env) })
  let ADA = 'a0000000-0000-4000-8000-0000000000ad'
  let setup: Ctx = { env, dir: reopen(), reopen, person: ADA }
  await call(setup, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(setup, 'app_new', { space: 'ada', slug: 'recipes', title: 'R' })
  await booted(setup)
  let hops = async (name: string, args: Record<string, unknown>) => {
    let tool = TOOLS.find((t) => t.name == name)!
    let said = await measured(
      { ...setup, dir: reopen() },
      (ctx) => running(ctx, tool)(args),
    )
    return said.hops
  }
  let app = { space: 'ada', app: 'recipes' }
  return {
    files: await hops('app_files', {
      ...app,
      files: [{ path: 'index.html', content: '<h1>hi</h1>' }],
    }),
    deploy: await hops('app_deploy', {
      ...app,
      message: 'Release the recipes page.',
    }),
    set: await hops('app_set', { ...app, title: 'Recipes' }),
  }
})()
test('a deploy through the connector asks the directory each thing once until it writes', () => {
  assert(signedRoundTrips.files <= 14, JSON.stringify(signedRoundTrips))
  assert(signedRoundTrips.deploy <= 38, JSON.stringify(signedRoundTrips))
  // Admitted, written, the app read again, the news: its answer stands on the
  // seat read after the write rather than reading it twice.
  assert(signedRoundTrips.set <= 4, JSON.stringify(signedRoundTrips))
})

// And what a listing costs (T-35431, T-123502). The shape is what the exact
// numbers are here to hold: the directory is asked a fixed number of times
// however many spaces and apps the answer has — the caller's seats, the apps
// across them, what is bound to those apps, who is in the spaces the caller
// owns (T-123886) — and no app's store at all, since what is
// broken in each is the space's tracker's to say. A listing that woke every
// store spent the month's requests of apps nobody had opened.
test('a listing asks the directory a fixed number of times', async () => {
  let p = platform('listing-hops-secret', {
    MAIL: { send: () => Promise.resolve({ messageId: 'sent' }) },
  })
  let { env } = p
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ADA = 'a0000000-0000-4000-8000-0000000000ad'
  let setup: Ctx = { env, dir, person: ADA }
  await call(setup, 'space_new', { slug: 'one', title: 'one' })
  await owned(setup, 'two')
  await owned(setup, 'three')
  let spaces = await dir.spaces(ADA)
  await dir.apply({
    entities: spaces.flatMap((space) =>
      ['a', 'b', 'c'].map((app) => ({
        entity: { eid: `$${space.slug}-${app}` },
        doc: { title: app },
        app: {
          slug: `${app}-app`,
          space: space.eid,
          version: 0,
          access: 'public',
        },
        former: { slug: `${app}-app` },
      }))
    ),
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  // Bo sits in one, Cy is a guest of one of its apps, and Di is still invited.
  let seated = async (email: string, app?: string) => {
    await call(setup, 'member_add', {
      space: 'one',
      email,
      app,
      role: 'viewer',
    })
    let person = (await dir.personAt(email))!
    let space = (await dir.space('one'))!
    let at = app ? (await dir.app(space, app))! : null
    let to = (await dir.invite(at?.eid ?? space.eid, person))!
    await accept(dir, { ...to, person }, { space, app: at })
  }
  await seated('bo@books.example')
  await seated('cy@books.example', 'a-app')
  await call(setup, 'member_add', {
    space: 'one',
    email: 'di@books.example',
    role: 'editor',
  })
  // What the setup's writes owed runs after them; only the listing is counted.
  await p.settled()
  // Each request opens its own directory client, as the connector does.
  let costs = async (name: string, args: Record<string, unknown>) => {
    let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
    let said = await measured({ ...setup, dir }, (ctx) => call(ctx, name, args))
    if (name == 'about') assertEquals(said.stmts, 0)
    else assertEquals(said.stmts > 0, true)
    return { hops: said.hops, stmts: said.stmts, r2: said.r2 }
  }
  // Her seats, the apps, their bindings, who is in the spaces she owns and
  // what to call them are one read (directory.ts `listing`), and nothing per
  // app; a space named is found among the same seats.
  assertEquals(await costs('about', {}), { hops: 0, stmts: 0, r2: 0 })
  let all = await costs('app_list', {})
  assertEquals({ hops: all.hops, r2: all.r2 }, { hops: 1, r2: 0 })
  let one = await costs('app_list', { space: 'one', people: true })
  assertEquals({ hops: one.hops, r2: one.r2 }, { hops: 1, r2: 0 })
  let said = (await call(setup, 'app_list', { space: 'one', people: true }))
    .text
  for (let email of ['bo', 'cy', 'di']) {
    assertStringIncludes(said, `${email}@books.example`)
  }
})

// The other half of asking once: every row of the one answer has to find its
// way back to the app it is about. A binding names its own app, so it does.
test('one read of the bindings still lands each on its own app', async () => {
  let { env } = rows('listing-bindings-secret')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ADA = 'a0000000-0000-4000-8000-0000000000ad'
  let ctx: Ctx = { env, dir, person: ADA }
  await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ctx, 'app_new', { space: 'ada', slug: 'recipes', title: 'R' })
  await call(ctx, 'app_new', { space: 'ada', slug: 'garden', title: 'G' })
  let [space] = await dir.spaces(ADA)
  let [recipes] = await dir.apps(space)
  await meta(env).apply([{
    entity: { eid: '$binding' },
    binding: {
      app: recipes.eid,
      name: 'DB',
      type: 'd1',
      id: '',
      resource: 'recipes-db',
    },
  }], KERNEL)
  let said = apps(await call(ctx, 'app_list', {}))
  let on = (slug: string) => said.find((a) => a.slug == slug)!.bindings
  assertEquals(on('recipes'), [
    { name: 'DB', type: 'd1', resource: 'recipes-db', pending: true },
  ])
  assertEquals(on('garden'), [])
  // The app asked about is listed alone, and its words say it in full.
  let one = await call(ctx, 'app_list', { app: 'recipes' })
  assertStringIncludes(one.text, 'binding: DB (d1) — recipes-db; creation')
  assertStringIncludes(one.text, 'email ada.recipes@')
  assertEquals(one.text.includes('/garden/'), false)
  let qualified = await call(ctx, 'app_list', { app: 'ada/recipes' })
  assertEquals(apps(qualified).map((a) => a.slug), ['recipes'])
  // A space's slug given as the app lists that space.
  let whole = await call(ctx, 'app_list', { app: 'ada' })
  assertEquals(apps(whole).map((a) => a.slug).sort(), ['garden', 'recipes'])
  await assertRejects(
    () => call(ctx, 'app_list', { space: 'elsewhere', app: 'ada/recipes' }),
    Error,
    'app ada/recipes names space ada',
  )
})

// What is broken is said of the apps listed, so a space whose apps are all in
// the trash, or that has none, asks its tracker nothing.
let trackerAsked = await (async () => {
  let { env } = rows('listing-tracker-secret')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let ctx: Ctx = { env, dir, person: 'a0000000-0000-4000-8000-0000000000ad' }
  await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ctx, 'app_new', { space: 'ada', slug: 'recipes', title: 'R' })
  await owned(ctx, 'bin')
  await call(ctx, 'app_new', { space: 'bin', slug: 'old', title: 'Old' })
  await call(ctx, 'app_delete', { space: 'bin', app: 'old' })
  await owned(ctx, 'bare')
  let asked: string[] = []
  let tracker = env.TRACKER!
  env.TRACKER = {
    fetch: (r: Request) => {
      asked.push(new URL(r.url).searchParams.get('scope')!)
      return tracker.fetch(r)
    },
  } as typeof tracker
  return { ctx, asked, ada: (await dir.space('ada'))!.eid }
})()
test('a listing asks the tracker only of spaces with an app to list', async () => {
  let { ctx, asked, ada } = trackerAsked
  let said = (await call(ctx, 'app_list', {})).text
  assertStringIncludes(said, 'In the trash: Old (old)')
  assertEquals(asked, [ada])
})

// A tracker is asked by the space's eid, which the directory's answer tells,
// so a listing asks again the trackers its last listing read beside that
// answer, not after it, and says how long it waited on them.
test('a listing asks the trackers it last read beside the directory', async () => {
  let { env } = rows('listing-ahead-secret')
  let ADA = 'a0000000-0000-4000-8000-0000000000ad'
  let plain = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let setup: Ctx = { env, dir: plain, person: ADA }
  await call(setup, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(setup, 'app_new', { space: 'ada', slug: 'recipes', title: 'R' })
  let said: string[] = []
  let asked = Promise.withResolvers<void>()
  let tracker = env.TRACKER!
  env.TRACKER = {
    fetch: (r: Request) => {
      said.push('tracker')
      asked.resolve()
      return tracker.fetch(r)
    },
  } as typeof tracker
  // The directory holds its answer until the tracker is asked, or a moment.
  let held = async (r: Request) => {
    let res = await dirPart.fetch(r, env)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      asked.promise,
      new Promise((done) => timer = setTimeout(done, 50)),
    ]).finally(() => clearTimeout(timer))
    said.push('directory')
    return res
  }
  let list = async (args: Record<string, unknown>) => {
    said = []
    asked = Promise.withResolvers<void>()
    let dir = directory({ fetch: held })
    let timing = await measured(
      { env, dir, person: ADA },
      (ctx) => call(ctx, 'app_list', args),
    )
    return { said, waited: 'tracker_wait' in timing }
  }
  assertEquals(await list({}), { said: ['directory', 'tracker'], waited: true })
  for (let args of [{}, { space: 'ada' }, { app: 'recipes' }]) {
    assertEquals(await list(args), {
      said: ['tracker', 'directory'],
      waited: true,
    })
  }
  // A space the last listing did not track is not read ahead.
  await assertRejects(() => list({ space: 'nowhere' }))
  assertEquals(said.includes('tracker'), false)
})

test('free custom domains return plan settings before provisioning', async () => {
  const { env } = rows('domain-plan-test', { APEX: 'yaks.fyi' })
  const dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  const ctx: Ctx = { env, dir, person: 'a0000000-0000-4000-8000-0000000000ad' }
  await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ctx, 'app_new', {
    space: 'ada',
    slug: 'recipes',
    title: 'Recipes',
  })
  for (const args of [{}, { app: 'recipes' }]) {
    const result = await call(ctx, 'domain_attach', {
      space: 'ada',
      hostname: 'recipes.example.com',
      ...args,
    })
    assertStringIncludes(
      result.text,
      'Custom domains require the Plus plan',
    )
    assertStringIncludes(
      result.text,
      'https://yaks.fyi/manage/ada/billing',
    )
    assertStringIncludes(result.text, 'Sign in if asked')
    assertEquals(result.text.includes('checkout'), false)
    assertEquals(await dir.serves('recipes.example.com'), null)
  }
})

test('paid and comped domain attachment still provisions normally', async () => {
  const { env } = rows('domain-paid-test', {
    CF_ZONE: 'test-zone',
    CF_HOSTNAMES_TOKEN: 'test-only',
  })
  const dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  const ctx: Ctx = { env, dir, person: 'a0000000-0000-4000-8000-0000000000ad' }
  const original = globalThis.fetch
  let provisions = 0
  // DNS answers for the first name and fails for the second, whose site record
  // is held back; Cloudflare has given neither its ownership record yet.
  globalThis.fetch = (input, init) => {
    if (String(input).includes('/dns-query')) {
      return Promise.resolve(
        String(input).includes('yourname')
          ? new Response('down', { status: 503 })
          : Response.json({ Status: 0 }),
      )
    }
    assertStringIncludes(String(input), '/zones/test-zone/custom_hostnames')
    assertEquals(init?.method, 'POST')
    provisions++
    const host = JSON.parse(String(init?.body)).hostname
    return Promise.resolve(Response.json({
      success: true,
      result: {
        id: 'fake-host',
        hostname: host,
        status: 'pending',
        ssl: { status: 'initializing' },
      },
    }))
  }
  try {
    for (const slug of ['paid', 'yourname']) {
      await call(ctx, 'space_new', { slug, title: slug })
      if (slug == 'paid') {
        const space = (await dir.space(slug))!
        await dirPart.stamp(env, {
          entities: [{ entity: { eid: space.eid }, plan: { tier: 'plus' } }],
        })
      }
      const result = await call(ctx, 'domain_attach', {
        space: slug,
        hostname: slug + '.example.com',
      })
      assertStringIncludes(
        result.text,
        slug == 'paid' ? 'CNAME' : 'Leave the record for yourname.example.com',
      )
      assertEquals(result.text.includes('require the Plus plan'), false)
      assertEquals((await dir.serves(slug + '.example.com'))?.space.slug, slug)
    }
    assertEquals(provisions, 2)
  } finally {
    globalThis.fetch = original
  }
})

// A drop pins its files as they stream in (drop.ts), and what bounds its
// memory is that a pin answers, letting the next file be read, only once no
// more than the bound waits on puts. Each put here waits until it is let go.
let boundedPins = await (async () => {
  let gates: (() => void)[] = []
  let second = Promise.withResolvers<void>()
  let pins = pinning({
    ...bucketObjects(memoryBucket().bucket),
    put: () =>
      new Promise<void>((go) => {
        if (gates.push(go) == 2) second.resolve()
      }),
  }, 2)
  let file = (path: string) => ({ path, bytes: new TextEncoder().encode(path) })
  await pins.pin(file('ab'))
  let next = pins.pin(file('cd'))
  // Once the second put is made, a pin with no bound answers within a few
  // turns; this one is still waiting for the first.
  let early = await Promise.race([
    next.then(() => true),
    second.promise.then(async () => {
      for (let i = 0; i < 9; i++) await null
      return false
    }),
  ])
  gates[0]()
  await next
  gates[1]()
  return { early, paths: (await pins.pinned()).map((f) => f.path) }
})()
test('a pin answers once no more than its bound waits on puts', () => {
  assertEquals(boundedPins.early, false)
  assertEquals(boundedPins.paths, ['ab', 'cd'])
})

test('a file larger than a pin holds streams to its address', async () => {
  let { bucket, held } = memoryBucket()
  let streams: string[] = []
  // It takes no multipart uploads, so every write is a put.
  let objects = bucketObjects({
    ...bucket,
    createMultipartUpload: undefined,
    resumeMultipartUpload: undefined,
    put: (key, value) => {
      if (value instanceof ReadableStream) streams.push(key.split('/')[0])
      return bucket.put(key, value)
    },
  })
  let bytes = new Uint8Array(PIECE + 1).fill(7)
  let pins = pinning(objects, 2)
  await pins.pin({ path: '/big.bin', bytes: streamOf(bytes) })
  let [file] = await pins.pinned()
  assertEquals(file, {
    path: 'big.bin',
    sha: await addressOf(bytes),
    size: PIECE + 1,
  })
  assertEquals(held.get(`sha/${file.sha}`)?.length, PIECE + 1)
  assertEquals([...held.keys()].length, 1)
  assertEquals(streams, ['staging', 'sha'])
})
