import { whole } from '@yaks/query'
import { relayAppAccount } from '@yaks/cloudflare/app-account'
import { CallError } from '@yaks/tools/errors'
import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import * as apps from './apps.ts'
import { provision } from '@yaks/directory/app-bindings'
import { resourceName, SCOPES } from '@yaks/cloudflare/app-resources'
import { deployWorker } from './deploy_worker.ts'
import { configured } from '@yaks/store/app-worker-config'
import { ANSWERS } from '@yaks/release/app-worker-run'
import { WARMING } from '@yaks/release/app-worker-shim'
import { stamp, storeName } from './directory.ts'
import type { Env } from './env.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { erased } from './erase.ts'
import { meta } from './speaks.ts'
import { call, type Ctx } from './tools.ts'
import type { Listed } from '@yaks/directory/app-list-tool'
import { connect, envOf, need } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { ctxOf } from './connections.ts'
import type { Config } from '@yaks/store/app-worker-config'

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

let PERSON = 'a0000000-0000-4000-8000-0000000000ad'
let who = { 'x-yak-person': PERSON, 'x-yak-role': 'owner' }
let where = { space: 'ada', app: 'cookbook' }
let configuration = {
  main: 'dist/server.mjs',
  compatibility_date: '2026-01-01',
  vars: { TITLE: 'Cookbook', SETTINGS: { shared: false } },
  d1_databases: [{ binding: 'DB', database_id: 'somebody-elses-database' }],
  r2_buckets: [{ binding: 'MEDIA', bucket_name: 'somebody-elses-bucket' }],
  vectorize: [{
    binding: 'SEARCH',
    index_name: 'somebody-elses-index',
    dimensions: 3,
    metric: 'cosine',
  }],
} satisfies Config

// Worker decisions take their files as data, before a release stages them.
let sources = (config: unknown, files: Record<string, string> = {}) => ({
  'worker.js': 'export default { fetch() {} }',
  'dist/server.mjs': 'export default { fetch() {} }',
  'wrangler.jsonc': JSON.stringify(config),
  ...files,
})

let refusal = (result: { ready: boolean; lines: string[] }) => {
  assertEquals(result.ready, false)
  return result.lines.join('\n')
}

// Resource lifecycle through the tools. Controlled Cloudflare API replies
// expose resource requests and multipart uploads.
let fixture = async (vault = false) => {
  let scenario = platform('bindings-probe', {
    CF_ACCOUNT: 'acct',
    CF_WORKERS_TOKEN: 'test-token',
    ...vault
      ? {
        VAULT: d1() as unknown as D1Like,
        VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
      }
      : {},
  })
  let { env, dir } = scenario
  await dir.apply({
    entities: [
      { entity: { eid: PERSON }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'Ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: PERSON, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Cookbook' },
        app: {
          slug: 'cookbook',
          space: '$space',
          store: 'ada/cookbook.abc123',
          version: 0,
          access: 'public',
        },
        former: { slug: 'cookbook' },
      },
    ],
  }, who)
  let ctx = { env, dir, person: PERSON } as Ctx
  let space = (await dir.space('ada'))!
  let app = (await dir.app(space, 'cookbook'))!
  let tool = async (name: string, args: Record<string, unknown> = {}) =>
    (await call(ctx, name, {
      ...where,
      ...name == 'app_deploy'
        ? { message: 'Release the fixture with its new bindings.' }
        : {},
      ...args,
    })).text
  let write = (config: unknown, path = 'wrangler.jsonc') =>
    tool('app_files', {
      files: [
        { path: 'index.html', content: '<h1>The files keep serving</h1>' },
        { path: 'worker.js', content: 'export default { fetch() {} }' },
        { path: 'dist/server.mjs', content: 'export default { fetch() {} }' },
        { path, content: JSON.stringify(config) },
      ],
    })
  let calls: { method: string; path: string; body: Record<string, unknown> }[] =
    []
  let uploads: Record<string, unknown>[] = []
  let uploadedFiles: FormData[] = []
  let state = {
    fail: '',
    failMessage: 'Authentication error: test-token\n',
    failedFile: '',
    readFailure: 'private file error',
    objects: new Set<string>(),
    scripts: new Map<string, string[]>(),
    beforeCreate: undefined as (() => Promise<unknown>) | undefined,
    beforeUploadReply: undefined as (() => Promise<unknown>) | undefined,
  }
  let resources = new Map<string, Record<string, unknown>>()
  let was = globalThis.fetch
  let fetching = (async (input: string | Request, init?: RequestInit) => {
    let url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname != 'api.cloudflare.com') return was(input, init)
    let request = input instanceof Request
      ? new Request(input, init)
      : undefined
    let method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    let path = url.pathname.replace('/client/v4/accounts/acct', '')
    // Inspect what the uploader hands fetch; multipart byte encoding belongs
    // to fetch. A caller handing a Request is read through that interface.
    if (init?.body instanceof FormData) {
      assertEquals(
        new Headers(init.headers).has('content-type'),
        false,
        'fetch supplies the multipart boundary',
      )
    }
    let form = init?.body instanceof FormData
      ? init.body
      : request?.headers.get('content-type')?.startsWith('multipart/')
      ? await request.formData()
      : undefined
    let multipart = form != null
    if (form) uploadedFiles.push(form)
    let body = form
      ? JSON.parse(await (form.get('metadata') as File).text())
      : ['POST', 'PUT'].includes(method)
      ? typeof init?.body == 'string'
        ? JSON.parse(init.body)
        : await (request ?? new Request(input, init)).json()
      : {}
    calls.push({ method, path, body })
    if (state.fail && path.includes(state.fail)) {
      return Response.json({
        success: false,
        errors: [{
          code: 10000,
          message: state.failMessage,
        }],
      }, { status: 403 })
    }
    let result: Record<string, unknown> = {}
    if (multipart) {
      let before = state.beforeUploadReply
      state.beforeUploadReply = undefined
      await before?.()
      uploads.push(body)
      state.scripts.set(path, body.tags ?? [])
      result = { version_id: `worker-${uploads.length}` }
    } else if (method == 'POST') {
      let before = state.beforeCreate
      state.beforeCreate = undefined
      await before?.()
      result = path == '/d1/database'
        ? {
          uuid: 'owned-database-id',
          name: body.name,
          num_tables: 2,
          file_size: 4096,
        }
        : { name: body.name, config: body.config }
      resources.set(`${path}/${result.uuid ?? result.name}`, result)
    } else if (path.includes('/objects')) {
      if (method == 'GET') {
        return Response.json({
          success: true,
          result: [...state.objects].map((key) => ({ key, size: 512 })),
        })
      }
      state.objects.delete(decodeURIComponent(path.split('/objects/')[1]))
    } else if (method == 'GET') {
      // An uploaded script's secrets: names only, and none set here.
      if (path.endsWith('/secrets') && state.scripts.has(path.slice(0, -8))) {
        return Response.json({ success: true, result: [] })
      }
      // The namespace's scripts that wear a tag (`?tags=a:yes`).
      if (path.endsWith('/scripts')) {
        let [tag] = (url.searchParams.get('tags') ?? '').split(':')
        return Response.json({
          success: true,
          result: [...state.scripts].filter(([, tags]) => tags.includes(tag))
            .map(([at]) => ({ id: at.split('/scripts/')[1] })),
        })
      }
      if (path == '/d1/database') {
        return Response.json({
          success: true,
          result: [...resources.values()].filter((r) =>
            r.uuid && r.name == url.searchParams.get('name')
          ),
        })
      }
      if (path.endsWith('/info')) {
        return Response.json({ success: true, result: { vectorCount: 3 } })
      }
      let found = resources.get(path)
      return found
        ? Response.json({ success: true, result: found })
        : Response.json({ success: false, result: null }, { status: 404 })
    } else if (method == 'DELETE') {
      resources.delete(path)
      state.scripts.delete(path)
    }
    return Response.json({ success: true, errors: [], result })
  }) as typeof fetch
  globalThis.fetch = fetching
  // The dispatch namespace a page asks for the app's worker, which answers as
  // a worker that passes to the files; `asked` is every script asked for.
  let asked: string[] = []
  let serving = {
    ...env,
    DISPATCH: {
      get: (name: string) => {
        asked.push(name)
        return {
          fetch: () => Promise.resolve(new Response(null, { status: 404 })),
        }
      },
    },
  } as typeof env
  return {
    settled: scenario.settled,
    env,
    worker: async (files: Record<string, string>) => {
      let read = (path: string) =>
        path == state.failedFile
          ? Promise.reject(Error(state.readFailure))
          : Promise.resolve(
            path in files ? new TextEncoder().encode(files[path]) : null,
          )
      let space = (await dir.space('ada'))!
      return deployWorker(env, space, app, read, await configured(read))
    },
    provision: (config: Parameters<typeof provision>[4]) =>
      provision(env, meta(env), app, storeName(space, app), config),
    serving,
    asked,
    dir,
    app,
    tool,
    // The erase the trash's thirty days end in (erase.ts `erased`); no tool
    // reaches it.
    erase: async () => {
      let space = (await dir.space('ada'))!
      let app = (await dir.app(space, 'cookbook'))!
      return erased(env, dir, space, app, { person: PERSON, role: 'owner' })
    },
    // The app's bindings, as app_list answers them as data.
    bound: async () =>
      ((await call(ctx, 'app_list', {})).value as { spaces: Listed[] })
        .spaces[0].apps[0].bindings,
    write,
    calls,
    uploads,
    uploadedFiles,
    resources,
    state,
    rows: (q: string) => meta(env).query(whole(q)),
    done: () => {
      globalThis.fetch = was
      return scenario[Symbol.asyncDispose]()
    },
  }
}

test('a tokenless host releases a worker and its resources through the account owner', async () => {
  let k = await fixture()
  try {
    let namespace = 'yak-apps-staging'
    let caller = 'test-token'
    let send = globalThis.fetch
    delete k.env.CF_WORKERS_TOKEN
    k.env.DISPATCH_NAMESPACE = namespace
    k.env.APP_DISPATCH = {
      fetch: () => {
        throw Error('app dispatch is not the account relay')
      },
      appAccount: (req) => {
        assertEquals(req.headers.has('authorization'), false)
        return relayAppAccount(k.env, caller, namespace, req, (input, init) => {
          assertEquals(
            (input as Request).headers.get('authorization'),
            `Bearer ${caller}`,
          )
          return send(input, init)
        })
      },
    }
    let deployed = await k.worker(sources(configuration))
    assertEquals(deployed.ready, true)
    assertEquals(deployed.worker, 'worker-1')
    assertEquals(k.calls.filter((c) => c.method == 'POST').length, 3)
    assert(
      k.calls.some((c) => c.path.includes(`/namespaces/${namespace}/scripts/`)),
    )
    let bindings = k.uploads[0].bindings as { name: string }[]
    assertEquals(bindings.some((b) => b.name == 'APP_DISPATCH'), false)
    assertEquals(JSON.stringify(k.uploads).includes(caller), false)
  } finally {
    await k.done()
  }
})

// The namespace refuses a script for seconds after its upload is confirmed
// (bug e1871a99). `answer` is what each start sent to it meets.
let released = async (answer: (sent: number) => Promise<Response>) => {
  let k = await fixture()
  try {
    let time = clock(), sent = 0, uploadsAtStart = 0, done = false
    k.env.CLOCK = time
    k.env.DISPATCH = {
      get: () => ({
        fetch: (req: Request) => {
          assert(req.headers.has(WARMING), 'the app was asked something')
          uploadsAtStart = k.uploads.length
          return answer(++sent)
        },
      }),
    } as unknown as typeof k.env.DISPATCH
    let from = time.now()
    let work = k.worker(sources({})).finally(() => done = true)
    work.catch(() => {})
    while (!done) await time.advance(100)
    let { ready } = await work
    return { ready, sent, uploadsAtStart, took: time.now() - from }
  } finally {
    await k.done()
  }
}
let notYet = () =>
  Promise.reject(new Error('internal error; reference = abc123'))

test('a release waits for the script it uploaded to answer', async () => {
  let r = await released((sent) =>
    sent < 4 ? notYet() : Promise.resolve(new Response(null, { status: 204 }))
  )
  assertEquals([r.ready, r.sent, r.uploadsAtStart], [true, 4, 1])
})

test('a release whose script never answers goes live once the wait ends', async () => {
  for (let answer of [notYet, () => new Promise<Response>(() => {})]) {
    let r = await released(answer)
    assert(r.ready)
    assert(r.sent > 0)
    assert(r.took <= ANSWERS + 1000, `waited ${r.took} ms`)
  }
})

test('app bindings survive redeploy, removal and trash until permanent deletion', async () => {
  let k = await fixture()
  try {
    await k.write(configuration)
    let deployed = await k.tool('app_deploy')
    let creates = () => k.calls.filter((c) => c.method == 'POST')
    assertEquals(creates().length, 3)
    let names = creates().map((c) => String(c.body.name))
    assertEquals(new Set(names).size, 3)
    for (let name of names) {
      assertStringIncludes(deployed, name)
      assert((await k.bound()).some((b) => b.resource == name))
    }
    for (let name of ['DB', 'MEDIA', 'SEARCH']) {
      assertStringIncludes(deployed, name)
    }
    let metadata = k.uploads[0]
    assertEquals(metadata.main_module, '__yak_entry.js')
    assertEquals(metadata.compatibility_date, '2026-01-01')
    assertEquals(metadata.keep_bindings, ['secret_text'])
    assertEquals(JSON.stringify(metadata).includes('somebody-elses'), false)
    assertStringIncludes(deployed, 'database_id')
    assertStringIncludes(deployed, 'bucket_name')
    assertStringIncludes(deployed, 'index_name')

    await k.tool('app_deploy')
    assertEquals(creates().length, 3, 'redeploy created duplicate resources')
    assertEquals(k.uploads[1], metadata)

    await k.write({ ...configuration, r2_buckets: [] })
    let removed = await k.tool('app_deploy')
    let bindings = k.uploads[2].bindings as { name: string }[]
    assertEquals(bindings.some((b) => b.name == 'MEDIA'), false)
    assertStringIncludes(removed, 'MEDIA')
    assertStringIncludes(removed, 'kept')
    assertEquals(k.calls.filter((c) => c.method == 'DELETE').length, 0)
    assertEquals((await k.rows('.binding')).length, 3)

    await k.tool('app_delete')
    assertEquals(k.calls.filter((c) => c.method == 'DELETE').length, 0)
    let space = (await k.dir.space(where.space))!
    assertEquals(await k.dir.app(space, where.app), null)
    assert((await k.dir.appId(k.app.eid, space))?.trashed)
    await k.tool('app_restore', { app: k.app.eid })
    await k.write(configuration)
    await k.tool('app_deploy')
    assertEquals(creates().length, 3)
    await k.erase()
    let deleted = k.calls.filter((c) => c.method == 'DELETE')
    for (
      let path of ['/d1/database/', '/r2/buckets/', '/vectorize/v2/indexes/']
    ) {
      assert(deleted.some((c) => c.path.startsWith(path)), path)
    }
    assertEquals((await k.rows('.binding')).length, 0)
  } finally {
    await k.done()
  }
})

test("app_list counts an app's own storage, which a release without it and a rollback both leave as it was", async () => {
  let k = await fixture()
  try {
    await k.write(configuration)
    await k.tool('app_deploy')
    let space = (await k.dir.space('ada'))!
    let first = (await k.dir.app(space, 'cookbook'))!
    let bucket = (await k.bound()).find((b) => b.name == 'MEDIA')!.resource
    let boundTo = (upload: Record<string, unknown>) =>
      (upload.bindings as { name: string; bucket_name?: string }[])
        .find((b) => b.name == 'MEDIA')?.bucket_name
    assertEquals(boundTo(k.uploads[0]), bucket)
    k.state.objects.add('letters/private-name.pdf').add('letters/two.pdf')
    let holds = async () => {
      let said = await k.tool('app_list')
      assertStringIncludes(said, `${bucket}; 2 objects, 1 KB`)
      assertStringIncludes(said, '2 tables, 4 KB')
      assertStringIncludes(said, '3 vectors')
      assertStringIncludes(said, 'is not in that figure')
      assertEquals(said.includes('private-name'), false)
    }
    await holds()

    await k.write({ ...configuration, r2_buckets: [] })
    await k.tool('app_deploy')
    assertEquals(boundTo(k.uploads[1]), undefined)
    await holds()

    // The release put back runs the script it was uploaded as, bound to the
    // bucket it had, and a later release that asks for it is given it too.
    await k.tool('app_rollback')
    assertEquals((await k.dir.app(space, 'cookbook'))!.script, first.script)
    await holds()
    await k.write({ ...configuration, vars: { TITLE: 'Again' } })
    await k.tool('app_deploy')
    assertEquals(boundTo(k.uploads.at(-1)!), bucket)
    assertEquals(k.calls.filter((c) => c.method == 'POST').length, 3)
    assertEquals(k.calls.filter((c) => c.method == 'DELETE').length, 0)

    k.state.fail = '/objects'
    assertStringIncludes(
      await k.tool('app_list'),
      `${bucket}; we couldn’t count what it holds just now`,
    )
  } finally {
    await k.done()
  }
})

test('rollback selects the kept files and worker without uploading or minting a deploy', async () => {
  let k = await fixture()
  try {
    await k.write({ main: 'worker.js' })
    await k.tool('app_deploy')
    let space = (await k.dir.space('ada'))!
    let first = (await k.dir.app(space, 'cookbook'))!
    await k.tool('app_files', {
      files: [{ path: 'index.html', content: '<h1>second</h1>' }],
    })
    await k.tool('app_deploy')
    let history = await k.dir.deploys(first)
    let scripts = k.state.scripts.size
    await k.tool('app_rollback')
    let app = (await k.dir.app(space, 'cookbook'))!
    assertEquals(app.version, 1)
    assertEquals(app.source, first.source)
    assertEquals(app.script, first.script)
    assertEquals(await k.dir.deploys(app), history)
    assertEquals(k.state.scripts.size, scripts)
    // The release it went back to built a worker, so its page asks for it.
    let page = await apps.fetch(
      new Request('https://ada.yaks.app/cookbook/'),
      k.serving,
    )
    await page.body?.cancel()
    assertEquals(k.asked.length, 1)
  } finally {
    await k.done()
  }
})

test('a release is uploaded bound to its connections, and its script is never read back', async () => {
  let k = await fixture(true)
  try {
    let space = (await k.dir.space('ada'))!
    let c = ctxOf(k.env, { person: PERSON, role: 'owner' })
    let made = await c.graph.apply(
      await need(c.graph.read, {
        owner: space.eid,
        app: k.app.eid,
        integration: 'Hub',
        hosts: ['api.hub.test'],
      }),
    )
    await connect(c, made.find((b) => b.connection)!.entity.eid, { key: 'k' })
    // Connecting binds the running app by an effect of its own.
    await k.settled()
    k.calls.length = 0
    let { HUB } = await envOf(c, k.app.eid)
    let result = await k.worker(sources({ main: 'worker.js' }))
    assertEquals(result.ready, true, result.lines.join('\n'))
    assertEquals(
      (k.uploads[0].bindings as Record<string, unknown>[])
        .filter((b) => b.type == 'secret_text'),
      [{ type: 'secret_text', name: 'HUB', text: HUB }],
    )
    assertEquals(k.calls.filter((c) => c.path.endsWith('/secrets')), [])
  } finally {
    await k.done()
  }
})

test('a release put back is bound to the connections the app has now', async () => {
  let k = await fixture(true)
  try {
    await k.write({ main: 'worker.js' })
    await k.tool('app_deploy')
    let space = (await k.dir.space('ada'))!
    let first = (await k.dir.app(space, 'cookbook'))!
    await k.tool('app_deploy')
    // Connected after both releases went out.
    let c = ctxOf(k.env, { person: PERSON, role: 'owner' })
    let made = await c.graph.apply(
      await need(c.graph.read, {
        owner: space.eid,
        app: first.eid,
        integration: 'Hub',
        hosts: ['api.hub.test'],
      }),
    )
    await connect(c, made.find((b) => b.connection)!.entity.eid, { key: 'k' })
    // Connecting binds the running app by an effect of its own.
    await k.settled()
    k.calls.length = 0
    let { HUB } = await envOf(c, first.eid)
    await k.tool('app_rollback')
    let put = k.calls.filter((c) => c.path.endsWith('/secrets'))
      .filter((c) => c.method == 'PUT')
    assertEquals(
      put.map((c) => [c.path.split('/scripts/')[1], c.body]),
      [[`${first.script}/secrets`, {
        name: 'HUB',
        text: HUB,
        type: 'secret_text',
      }]],
    )
  } finally {
    await k.done()
  }
})

test('a vpc_services door needs a tunnel, and the script never holds it', async () => {
  let k = await fixture()
  try {
    let service = '66666666-7777-4888-8999-aaaaaaaaaaaa'
    let files = sources({
      vpc_services: [{ binding: 'BOX', service_id: 'theirs' }],
    })
    assertStringIncludes(refusal(await k.worker(files)), 'has no tunnel')
    assertEquals(k.uploads.length, 0)
    let space = (await k.dir.space('ada'))!
    await stamp(k.env, {
      entities: [{
        entity: { eid: space.eid },
        tunnel: { id: space.eid, service, adopted: true },
      }],
    })
    let result = await k.worker(files)
    assertEquals(result.ready, true)
    let deployed = result.lines.join('\n')
    assertStringIncludes(deployed, 'service_id: BOX reaches the machine')
    let bindings = k.uploads[0].bindings as Record<string, unknown>[]
    assertEquals(bindings.filter((b) => b.type == 'vpc_service'), [])
  } finally {
    await k.done()
  }
})

test('a static app may deploy its browser entry.js', async () => {
  let k = await fixture()
  try {
    await k.tool('app_files', {
      files: [
        { path: 'index.html', content: '<script src="./entry.js"></script>' },
        { path: 'entry.js', content: 'document.title = "Cookbook"' },
      ],
    })
    let result = await k.tool('app_deploy')
    assertEquals(result.includes('refused main'), false)
    assertEquals(k.uploads, [])
    assertEquals(k.resources.size, 0)
    let response = await apps.fetch(
      new Request('https://ada.yaks.app/cookbook/entry.js'),
      k.serving,
    )
    assertEquals(response.status, 200)
    assertEquals(await response.text(), 'document.title = "Cookbook"')
    // It built no worker, so the page asks the dispatch namespace for none.
    assertEquals(k.asked, [])
  } finally {
    await k.done()
  }
})

test('an app never released asks the dispatch namespace for no worker', async () => {
  let k = await fixture()
  try {
    await k.tool('app_new', {
      app: undefined,
      slug: 'notes',
      title: 'Notes',
      access: 'public',
    })
    for (let path of ['/notes/', '/notes/icon.png']) {
      let response = await apps.fetch(
        new Request(`https://ada.yaks.app${path}`),
        k.serving,
      )
      await response.body?.cancel()
    }
    assertEquals(k.asked, [])
  } finally {
    await k.done()
  }
})

// Deletion runs before the in-flight API call creates its remote effect.
// The late reply must compensate, since deletion could not see that resource.
for (let phase of ['beforeCreate', 'beforeUploadReply'] as const) {
  test(`permanent deletion cleans a late ${phase == 'beforeCreate' ? 'resource creation' : 'worker upload'}`, async () => {
    let k = await fixture()
    try {
      k.state[phase] = () => k.erase()
      await assertRejects(() => k.worker(sources(configuration)))
      assertEquals(await k.rows(`.entity.eid=${k.app.eid}&.app`), [])
      assertEquals(await k.rows('.binding'), [])
      assertEquals(k.resources.size, 0)
      assertEquals(k.state.scripts.size, 0)
    } finally {
      await k.done()
    }
  })
}

let namingStore = `app.${'a'.repeat(64)}`
let bindingNames = ['DB', 'db', 'D_B', 'D-B', 'B'.repeat(64)]
// Resource suffixes are durable handles. Preserve the original WebCrypto
// UTF-8 digest when computing them synchronously in the worker.
let namingSuffixes = await Promise.all(bindingNames.map(async (name) => {
  let hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${namingStore}\0${name}`),
  )
  return [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 10)
}))

test('resource names fit every product and distinguish normalized binding names', async () => {
  let store = namingStore
  let names = await Promise.all(
    bindingNames.map((name) => resourceName(store, name)),
  )
  assertEquals(names.map((name) => name.slice(-10)), namingSuffixes)
  assertEquals(new Set(names).size, names.length)
  for (let name of names) {
    assert(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name))
  }
  assertEquals(await resourceName(store, 'DB'), names[0])
  assert(await resourceName('app.bbb', 'DB') != names[0])
})

test('a refused provisioning scope keeps draft files private and uploads no worker', async () => {
  for (
    let [path, scope, config] of [
      ['/d1/', 'D1 Edit', { d1_databases: configuration.d1_databases }],
      ['/r2/', 'R2 Edit', { r2_buckets: configuration.r2_buckets }],
      ['/vectorize/', 'Vectorize Edit', { vectorize: configuration.vectorize }],
    ] as const
  ) {
    let k = await fixture()
    try {
      k.state.fail = path
      await k.write(config)
      let error = await assertRejects(() => k.tool('app_deploy'), Error)
      assertStringIncludes(error.message, scope)
      assertStringIncludes(error.message, SCOPES)
      assertStringIncludes(error.message, 'creation pending')
      assert((await k.bound()).some((b) => b.pending))
      assertEquals(error.message.includes('test-token'), false)
      assertEquals(k.uploads.length, 0)
      let response = await apps.fetch(
        new Request('https://ada.yaks.app/cookbook/'),
        k.env,
      )
      assertEquals(response.status, 404)
      await response.body?.cancel()
      k.state.fail = ''
      await k.tool('app_deploy')
      assertEquals(k.uploads.length, 1)
    } finally {
      await k.done()
    }
  }
})

test('worker preparation reports a failed module read and preserves a script refusal', async () => {
  let k = await fixture()
  try {
    k.state.failedFile = 'helper.js'
    let result = await k.worker(sources({}, {
      'worker.js': "import './helper.js'; export default { fetch() {} }",
      'helper.js': 'export const helper = 1',
    }))
    assertStringIncludes(refusal(result), 'modules')
    assertEquals(k.uploads.length, 0)
    k.state.fail = '/scripts/'
    k.state.failMessage = 'worker.js:1:2 failed loading module'
    await k.write({})
    let error = await assertRejects(() => k.tool('app_deploy'), CallError)
    assertEquals(error.code, 'app')
    assertStringIncludes(error.message, 'worker.js:1:2')
  } finally {
    await k.done()
  }
})

test('a module read the runtime cut off by moving the object is thrown for its owner to run again', async () => {
  let k = await fixture()
  try {
    k.state.failedFile = 'helper.js'
    k.state.readFailure = 'Network connection lost.'
    await assertRejects(
      () =>
        k.worker(sources({}, {
          'worker.js': "import './helper.js'; export default { fetch() {} }",
          'helper.js': 'export const helper = 1',
        })),
      Error,
      'Network connection lost',
    )
    assertEquals(k.uploads.length, 0)
  } finally {
    await k.done()
  }
})

test('a refused release upload reports the shared storage code already uploaded', async () => {
  let k = await fixture()
  try {
    await k.write({
      durable_objects: { bindings: [{ name: 'ROOM', class_name: 'Room' }] },
    })
    k.state.beforeUploadReply = () => {
      k.state.fail = '/scripts/'
      return Promise.resolve()
    }
    let error = await assertRejects(() => k.tool('app_deploy'), Error)
    assertEquals(k.uploads.length, 1)
    assertStringIncludes(error.message, 'Shared storage code was updated')
    assertEquals((await k.dir.deploys(k.app)).length, 0)
  } finally {
    await k.done()
  }
})

test('an interrupted worker upload names the kept draft and allows the same release to be retried', async () => {
  let k = await fixture()
  try {
    await k.write({})
    let [draft] = await k.dir.drafts(k.app)
    k.state.fail = '/scripts/'
    let error = await assertRejects(() => k.tool('app_deploy'), Error)
    assertStringIncludes(error.message, draft.eid)
    assertStringIncludes(error.message, 'upload')
    assertEquals(error.message.includes('test-token'), false)
    assertEquals((await k.dir.deploys(k.app)).length, 0)
    k.state.fail = ''
    await k.tool('app_deploy', { draft: draft.eid })
    assertEquals((await k.dir.deploys(k.app)).length, 1)
  } finally {
    await k.done()
  }
})

test('a missing explicit main refuses before resource creation, upload or deletion', async () => {
  let k = await fixture()
  try {
    await k.write({ ...configuration, main: 'missing/server.js' })
    let error = await assertRejects(() => k.tool('app_deploy'), Error)
    assertStringIncludes(
      error.message,
      'refused main: missing/server.js is not an app file',
    )
    assertStringIncludes(
      error.message,
      'upload the server source at that path',
    )
    assertEquals(k.calls, [])
    assertEquals(k.uploads, [])
    assertEquals(await k.rows('.binding'), [])
  } finally {
    await k.done()
  }
})

test('JSONC takes precedence over JSON and neither config is served publicly', async () => {
  let k = await fixture()
  try {
    await k.write({ compatibility_date: '2025-01-01' }, 'wrangler.json')
    await k.tool('app_deploy')
    assertEquals(k.uploads[0].compatibility_date, '2025-01-01')
    await k.tool('app_files', {
      files: [
        { path: 'wrangler.json', content: '{invalid JSON, deliberately}' },
        {
          path: 'wrangler.jsonc',
          content: '{ // this file wins\n"compatibility_date": "2026-01-01",}',
        },
      ],
    })
    let result = await k.tool('app_deploy')
    assertStringIncludes(
      result,
      'ignored wrangler.json: wrangler.jsonc takes precedence',
    )
    assertEquals(k.uploads[1].compatibility_date, '2026-01-01')
    for (
      let path of [
        'wrangler.json',
        'wrangler.jsonc',
        '%77rangler.json',
        '%77rangler.jsonc',
      ]
    ) {
      let response = await apps.fetch(
        new Request(`https://ada.yaks.app/cookbook/${path}`),
        k.env,
      )
      assertEquals(response.status, 404, path)
      await response.body?.cancel()
    }
  } finally {
    await k.done()
  }
})

test('malformed JSONC keeps the prior worker and never falls back to JSON', async () => {
  let k = await fixture()
  try {
    let result = await k.worker(sources(configuration))
    assertEquals(result.ready, true)
    let calls = k.calls.length
    let error = refusal(
      await k.worker(sources(configuration, {
        'wrangler.jsonc': '{"d1_databases": [',
        'wrangler.json': '{"d1_databases": [{"binding": "NEW"}]}',
      })),
    )
    assertStringIncludes(
      error,
      'refused wrangler config: expected valid JSON or JSONC',
    )
    assertStringIncludes(error, 'the prior worker is unchanged')
    assertEquals(k.calls.length, calls)
    assertEquals(k.uploads.length, 1)
    assertEquals((await k.rows('.binding')).length, 3)
  } finally {
    await k.done()
  }
})

test('a partial resource creation is recorded and reused on retry', async () => {
  let k = await fixture()
  try {
    k.state.fail = '/r2/'
    assertStringIncludes(
      refusal(await k.worker(sources(configuration))),
      'R2 Edit',
    )
    assertEquals(k.uploads.length, 0)
    assertEquals((await k.rows('.binding')).length, 2)
    k.state.fail = ''
    let result = await k.worker(sources(configuration))
    assertEquals(result.ready, true)
    assertEquals(k.uploads.length, 1)
    assertEquals(
      k.calls.filter((c) => c.method == 'POST' && c.path == '/d1/database')
        .length,
      1,
    )
    assertEquals((await k.rows('.binding')).length, 3)
  } finally {
    await k.done()
  }
})

test('permanent deletion empties R2 and keeps ownership through a failed retry', async () => {
  let k = await fixture()
  try {
    await k.provision(configuration)
    k.state.objects.add('first.txt').add('folder/second file.txt')
    k.state.fail = '/objects/folder/second%20file.txt'
    await assertRejects(
      () => k.erase(),
      Error,
      'R2 Edit',
    )
    assertEquals([...k.state.objects], ['folder/second file.txt'])
    assertEquals((await k.rows('.binding')).length, 2)
    assertEquals(
      (await k.rows(`.app&.entity.eid=${k.app.eid}`)).length,
      1,
    )
    k.state.fail = ''
    await k.erase()
    assertEquals(k.state.objects.size, 0)
    assertEquals((await k.rows('.binding')).length, 0)
    assertEquals(
      k.calls.filter((c) =>
        c.method == 'DELETE' && c.path == '/d1/database/owned-database-id'
      ).length,
      1,
    )
  } finally {
    await k.done()
  }
})

test('main deploys the chosen nested source and its imports, never the default worker', async () => {
  let k = await fixture()
  try {
    await k.write({ main: './dist/server.mjs' })
    await k.tool('app_files', {
      files: [
        {
          path: 'dist/server.mjs',
          content: `import { value } from '../entry.js'
export { Room } from './room.js'
export default { fetch() { return new Response(value) } }`,
        },
        { path: 'entry.js', content: `export let value = 'custom server'` },
        { path: 'dist/room.js', content: 'export class Room {}' },
        {
          path: 'worker.js',
          content: 'this default source must not be uploaded',
        },
      ],
    })
    let result = await k.tool('app_deploy')
    assertStringIncludes(result, 'worker: dist/server.mjs answers first')
    assertStringIncludes(
      result,
      'main is the server source; default worker.js',
    )
    assertStringIncludes(result, 'wrapper is platform-owned')
    let form = k.uploadedFiles[0]
    assertEquals([...form.keys()], [
      'metadata',
      '__yak_entry.js',
      'dist/server.mjs',
      'entry.js',
      'dist/room.js',
    ])
    let wrapper = await (form.get('__yak_entry.js') as File).text()
    assertStringIncludes(wrapper, 'import app from "./dist/server.mjs"')
    assertStringIncludes(wrapper, 'export * from "./dist/server.mjs"')
    assertEquals(wrapper.includes('./worker.js'), false)
    for (let path of ['dist/server.mjs', 'dist/%73erver.mjs']) {
      let res = await apps.fetch(
        new Request('https://ada.yaks.app/cookbook/' + path),
        k.env,
      )
      assertEquals(
        res.status,
        404,
        'configured server source must not be public',
      )
    }
    let browser = await apps.fetch(
      new Request('https://ada.yaks.app/cookbook/entry.js'),
      k.env,
    )
    assertEquals(browser.status, 200, 'entry.js is now an ordinary app file')
    await browser.body?.cancel()
  } finally {
    await k.done()
  }
})

test('explicit worker.js and entry.js are valid server sources', async () => {
  let k = await fixture()
  try {
    for (let main of ['worker.js', 'entry.js']) {
      let deployed = await k.worker(sources({ main }, {
        [main]: 'export default { fetch() {} }',
      }))
      assertEquals(deployed.ready, true)
      let result = deployed.lines.join('\n')
      assertStringIncludes(result, `worker: ${main} answers first`)
      let form = k.uploadedFiles.at(-1)!
      assertEquals([...form.keys()], ['metadata', '__yak_entry.js', main])
    }
  } finally {
    await k.done()
  }
})

test('invalid main leaves the prior script intact even with no default source', async () => {
  let k = await fixture()
  try {
    await k.tool('app_files', {
      files: [{ path: 'wrangler.jsonc', content: '{"main":"../server.js"}' }],
    })
    await assertRejects(() => k.tool('app_deploy'), Error, 'refused main:')
    assertEquals(k.calls, [])
  } finally {
    await k.done()
  }
})

test('R2 creation retains incomplete uploads before publishing a binding and retries configuration without recreating it', async () => {
  let k = await fixture()
  try {
    let config = { r2_buckets: configuration.r2_buckets }
    k.state.fail = '/lifecycle'
    await assertRejects(() => k.provision(config), Error, 'R2 Edit')
    let [intent] = await k.rows('.binding')
    assertEquals((intent.binding as { id: string }).id, '')
    assertEquals(k.uploads.length, 0)
    let created = k.calls.filter((c) => c.method == 'POST')
    assertEquals(created.length, 1)
    let resource = String(created[0].body.name)
    k.state.fail = ''
    let [bound] = await k.provision(config)
    assertEquals(bound.resource, resource)
    assertEquals(k.calls.filter((c) => c.method == 'POST').length, 1)
    assertEquals(
      k.calls.filter((c) => c.method == 'PUT' && c.path.endsWith('/lifecycle'))
        .map((c) => c.body),
      [{ rules: [] }, { rules: [] }],
    )
  } finally {
    await k.done()
  }
})
