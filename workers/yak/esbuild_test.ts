// The deploy's compile step through app_deploy and the door that serves the
// app (@yaks/esbuild/app-compiler): what is asked of the compiler, what serves after, and what
// a refusal leaves standing. The compiler is yak-esbuild behind a binding, a
// Worker in front of a container, so here it is a stand-in answering what the
// test says it compiled; @yaks/esbuild's own tests hold the plan and the
// compile.
import { refresh as refreshed } from './app-pages.ts'
import { test } from '@yaks/testing'
import { system } from '@yaks/fp'
import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Answer, Ask } from '@yaks/esbuild'
import { compile as compiler } from '@yaks/esbuild/compile'
import { catalogFor, catalogKey, toolkits } from '@yaks/esbuild/plan'
import { compiled, compiled as compiledFile, strip } from '@yaks/esbuild/strip'
import {
  APP_MODULES,
  type FileOptions,
  heldIn,
  MODULES_AT,
  PACKER,
  servedAppModule,
  sourcesOf,
  Unexported,
} from '@yaks/esbuild/file'
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { unheard } from '@yaks/graph/errors'
import { within } from '@yaks/workerd/defects'
import * as ui from '@yaks/ui/ui'
import type { Catalog } from '@yaks/esbuild'
import { unexported } from '../../packages/esbuild/shared.ts'
import { DIGEST, PACKED_BY, sealed, UNKNOWN } from '@yaks/esbuild/container'
import { Unsent } from '@yaks/host/senders'
import { CallError } from '@yaks/tools/errors'
import * as apps from './apps.ts'
import {
  hashedModules as modulesBy,
  job,
  packageEntries as entriesBy,
  writeResources,
} from '@yaks/esbuild/app-compiler'
import {
  compiling,
  host,
  packed,
  pagePack,
  toolkitCompiled,
} from '@yaks/release/compiler'
import {
  compiledModules,
  type Hashed,
  hashedModules as hashedFrom,
} from '@yaks/esbuild/hashed'
import { pins } from '@yaks/esbuild'
import { PACKS } from '@yaks/esbuild/packs'
import { type Assets, IMPORTS } from '@yaks/platform/fingerprint'
import { r2Objects } from '@yaks/platform/bucket'
import type { Env } from './env.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA } from '../../packages/identity/testing.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { call, type Ctx } from './tools.ts'
import { handler } from './kernel.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { answering, ask, remade, type Remake } from './remake.ts'
import { releaseHost } from './release-host.ts'
import { recompileRelease } from '@yaks/release/app-rerelease'
import { effects as releasing } from '@yaks/release/effects'
import type { Ended } from '@yaks/workerd/ended'
import { drawn, fenced, unfenced } from '@yaks/release/release-record'
import { addressed, SHA } from '@yaks/platform/versions'
import { digest } from '@yaks/graph/sha256'
import { SECONDS } from '@yaks/platform/plans'
import { stamp } from './directory.ts'

// A worker whose rings leave its runs owed.
let unanswered = {
  fetch: () => Promise.resolve(new Response(null, { status: 202 })),
}

// A platform whose kernel ships `catalog` to its compiler. The remakes its
// directory owes are left to the tests, which make each one themselves.
let platform = (secret: string, vars: Partial<Env>, catalog: Catalog) => {
  let p = preparedPlatform(secret, {
    BUILDER: operators,
    BUILD: unanswered,
    ...vars,
  })
  let assets = p.env.ASSETS
  p.env.ASSETS = {
    fetch: (req) => {
      let path = new URL(req.url).pathname
      return path == '/_compiler/packages.json'
        ? Promise.resolve(Response.json(catalog))
        : path == '/_compiler/toolkit.json'
        ? Promise.resolve(Response.json(toolkits(catalog)))
        : assets.fetch(req)
    },
  }
  return p
}

let hashedModules = modulesBy(host)
let packageEntries = entriesBy(host)

let OWNER = { person: null, role: 'owner', administrative: true } as const

let WORKER = 'export default { fetch: () => new Response("compiled") }'

let PAGE = '<script type="module" src="main.ts"></script>'

let catalog: Catalog = {
  '@yaks/client': {
    files: { 'mod.ts': 'export let query = () => []', 'look.css': 'b{}' },
    dependencies: {},
    version: 'client-source-sha',
  },
}

// A deployed app backed by `compile` and a Cloudflare API that accepts uploads.
let scenario = async (
  compile: (ask: Ask) =>
    | Partial<Answer>
    | Response
    | Promise<Partial<Answer>> = () => ({}),
  compiler = true,
  vars: Partial<Env> = {},
) => {
  let asks: Ask[] = []
  let ESBUILD = {
    fetch: async (r: Request) => {
      let job = await r.json() as {
        ask: Ask
        catalog: typeof catalog
        shared: boolean
        origin: string
      }
      assertEquals(job.catalog, catalogFor(job.ask, catalog))
      assertEquals(job.shared, true)
      assertEquals(job.origin, 'https://yaks.app')
      let ask = job.ask
      asks.push(ask)
      let out = await compile(ask)
      return out instanceof Response ? out : Response.json({
        pages: {},
        assets: {},
        installed: [],
        notes: [],
        errors: [],
        ...out,
      })
    },
    strip,
    compiled: compiledFile,
  }
  let p = platform('a probe secret', {
    CF_ACCOUNT: 'acct',
    CF_WORKERS_TOKEN: 'a-token',
    ...(compiler ? { ESBUILD } : {}),
    ...vars,
  } as Partial<Env>, catalog)
  let { dir } = await seeded(p.env, 'public', p.dir)
  let ctx = { env: p.env, dir, person: ADA } as Ctx
  let answer = (name: string, args: Record<string, unknown> = {}) =>
    call(ctx, name, {
      space: 'ada',
      app: 'cookbook',
      ...name == 'app_deploy' ? { message: 'Release the built cookbook.' } : {},
      ...args,
    })
  let tool = async (name: string, args?: Record<string, unknown>) =>
    (await answer(name, args)).text
  let write = (files: Record<string, string>) =>
    tool('app_files', {
      files: Object.entries(files).map(([path, content]) => ({
        path,
        content,
      })),
    })
  let uploads: FormData[] = []
  let was = globalThis.fetch
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname != 'api.cloudflare.com') return was(input, init)
    // The upload's files are the compiler's result; fetch owns their encoding.
    if (init?.body instanceof FormData) {
      assertEquals(new Headers(init.headers).has('content-type'), false)
      uploads.push(init.body)
    } else if (input instanceof Request) {
      let request = new Request(input, init)
      if (request.headers.get('content-type')?.startsWith('multipart/')) {
        uploads.push(await request.formData())
      }
    }
    return Response.json({ success: true, errors: [], result: {} })
  }) as typeof fetch
  // What a browser gets at the path: a worker app's package file moves to
  // its fingerprint first, never asking the worker.
  let served = async (path: string) => {
    let res = await response(path)
    let moved = res.status == 307 && res.headers.get('location')
    if (moved) res = await apps.fetch(visit(moved), p.env)
    return { type: res.headers.get('content-type'), body: await res.text() }
  }
  let response = (path: string, init: RequestInit = {}) =>
    apps.fetch(visit(`/cookbook/${path}`, init), p.env)
  let seconds = async () => (await dir.space('ada'))!.meter?.seconds ?? 0
  return {
    env: p.env,
    dir,
    asks,
    uploads,
    answer,
    tool,
    write,
    served,
    response,
    release: async () => {
      let space = (await dir.space('ada'))!
      return (await dir.app(space, 'cookbook'))!.source!.split('/').pop()!
    },
    seconds,
    settled: p.settled,
    [Symbol.asyncDispose]: () => {
      globalThis.fetch = was
      return p[Symbol.asyncDispose]()
    },
  }
}

let compiles = (ask: Ask): Partial<Answer> => ({
  worker: ask.worker && { main: 'worker.js', code: WORKER },
  pages: Object.fromEntries(ask.pages.map((p) => [p, `/* ${p} */`])),
  lock: '{"lockfileVersion": 3}\n',
  installed: ['three@0.186.1'],
})

test('a UI Kits page can deploy with the default composition', async () => {
  let spec = '@yaks/ui/ui'
  let origin = 'https://yaks.app'
  let path = `__packages/${'a'.repeat(64)}/ui.js`
  let url = `${origin}/${path}`
  // The compiler boundary checks the names the browser entry really exports.
  let shared = { [path]: `export let ${Object.keys(ui).join(', ')}` }
  await using s = await scenario((ask) => {
    let [entry] = ask.pages
    let source = ask.files[entry].replace(spec, url)
    return {
      errors: unexported(source, shared, origin, { [spec]: url }),
      pages: { [entry]: source },
    }
  })
  await s.write({
    'index.html': PAGE,
    'main.ts': `import { composition } from '${spec}'
export default composition`,
    'package.json': '{"dependencies":{"@yaks/ui":"platform"}}',
  })
  assertStringIncludes(await s.tool('app_deploy'), 'compiled main.ts')
  assertStringIncludes((await s.served('main.ts')).body, url)
})

test("a page's import map supplies preact and a toolkit package the app does not declare", async () => {
  await using s = await scenario((ask) => compiler(ask, catalog))
  await s.write({
    'index.html': `<script type=importmap>{"imports": {` +
      `"preact": "https://esm.sh/preact@10.29.1", ` +
      `"@yaks/kernel/vocab": "https://esm.sh/jsr/@yaks/kernel/vocab"}}` +
      `</script>${PAGE}`,
    'main.ts': `import { h } from 'preact'
import { kernelDoc } from '@yaks/kernel/vocab'
export let page = (): unknown => [h, kernelDoc, import('preact')]`,
  })
  let said = await s.tool('app_deploy')
  assertStringIncludes(said, 'compiled main.ts')
  let { body } = await s.served('main.ts')
  assertStringIncludes(body, '"preact"')
  assertStringIncludes(body, '"@yaks/kernel/vocab"')
})

test('TypeScript and npm imports compile at deploy, and serve as JavaScript', async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': PAGE,
    'main.ts': `import * as THREE from 'three'\nlet n: number = 1`,
    'clip.ts': 'ABCDEFGH',
    'worker.ts': `export default { fetch: (r: Request) => new Response('') }`,
    'package.json': '{"dependencies": {"three": "^0.186.0"}}',
  })
  let said = await s.tool('app_deploy')
  assert(said.includes('compiled worker.ts, main.ts'), said)
  assertEquals(s.asks.length, 1)
  assertEquals(s.asks[0].worker?.entry, 'worker.ts')
  assertEquals(s.asks[0].pages, ['main.ts'])
  // The page's script serves compiled, at its own address, as JavaScript,
  // while the file the agent wrote is still the one it reads back.
  assertEquals(await s.served('main.ts'), {
    type: 'text/javascript; charset=utf-8',
    body: '/* main.ts */',
  })
  let head = await s.response('main.ts', { method: 'HEAD' })
  assertEquals(
    head.headers.get('content-type'),
    'text/javascript; charset=utf-8',
  )
  assertEquals(head.headers.get('content-length'), '13')
  assertEquals(await head.text(), '')
  let part = await s.response('main.ts', {
    headers: { range: 'bytes=0-3' },
  })
  assertEquals(part.status, 206)
  assertEquals(
    part.headers.get('content-type'),
    'text/javascript; charset=utf-8',
  )
  assertEquals(await part.text(), '/* m')
  // A .ts no page loads is TypeScript source, served as text a browser shows.
  let source = await s.response('clip.ts', { method: 'HEAD' })
  assertEquals(source.headers.get('content-type'), 'text/plain; charset=utf-8')
  assertEquals(source.headers.get('content-length'), '8')
  assert((await s.tool('app_files', { op: 'read', path: 'main.ts' }))
    .includes('let n: number'))
  // The lock the compile left is an app file, so the version pins it.
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'package-lock.json' }),
    '{"lockfileVersion": 3}\n',
  )
  // The compiled module goes up in place of the source, under a JavaScript
  // name the platform's wrapper imports.
  let form = s.uploads.at(-1)!
  assertEquals(await (form.get('worker.js') as File).text(), WORKER)
  assert(!form.has('worker.ts'))
  assert((await (form.get('__yak_entry.js') as File).text())
    .includes(`from "./worker.js"`))
  // And the compile's time is on the space's meter.
  assert(await s.seconds() >= 1)
})

// A later kernel's toolkit, with other source for @yaks/client, through an
// assets binding of its own; `back` returns to the toolkit before it.
let later = (s: { env: Awaited<ReturnType<typeof scenario>>['env'] }) => {
  let was = catalog['@yaks/client'].version
  let assets = s.env.ASSETS
  catalog['@yaks/client'].version = 'client-source-sha-2'
  s.env.ASSETS = { fetch: (req) => assets.fetch(req) } as typeof assets
  s.env.CF_VERSION_METADATA = { id: 'a later kernel' }
  return () => {
    catalog['@yaks/client'].version = was
    s.env.ASSETS = assets
  }
}

// The compiler assets of the kernel serving now, as a process still on its
// deploy goes on reading them once `later` deploys another.
let before = (
  assets: Env['ASSETS'],
  kept = structuredClone(catalog),
): Env['ASSETS'] => {
  let served: Record<string, unknown> = {
    '/_compiler/packages.json': kept,
    '/_compiler/toolkit.json': toolkits(kept),
  }
  return {
    fetch: (req: Request) => {
      let body = served[new URL(req.url).pathname]
      return body ? Promise.resolve(Response.json(body)) : assets.fetch(req)
    },
  } as Env['ASSETS']
}

// Run each deployment history once per module load; timed cases check the
// observations captured before the next edit changes the app.
let reuse = await (async () => {
  // As the compiler does, a compile of pages alone answers no package
  // resources: they stand beside the worker that reads them.
  let KIT = '__packages/@yaks/kit/Button.css'
  await using s = await scenario((ask) => ({
    ...compiles(ask),
    assets: ask.worker ? { [KIT]: '.Button {}' } : {},
  }))
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'other.html': '<script type="module" src="other.ts"></script>',
    'other.ts': 'let m: number = 1',
    'worker.ts': 'export default { fetch: () => new Response("one") }',
    'style.css': 'body { color: blue }',
  })
  await s.tool('app_deploy')
  let served = await s.served('main.ts')
  let kit = await s.served(KIT)
  let worker = await (s.uploads.at(-1)!.get('worker.js') as File).text()
  let spent = await s.seconds()

  let get = s.env.BLOBS.get.bind(s.env.BLOBS)
  let sourceReads: string[] = []
  s.env.BLOBS.get = ((key: string) => {
    if (/\/(?:main|worker)\.ts$/.test(key)) sourceReads.push(key)
    return get(key)
  }) as typeof s.env.BLOBS.get
  await s.write({ 'style.css': 'body { color: red }' })
  await s.tool('app_deploy')
  let unchanged = {
    asks: s.asks.length,
    sourceReads: [...sourceReads],
    spent: await s.seconds(),
    served: await s.served('main.ts'),
    worker: await (s.uploads.at(-1)!.get('worker.js') as File).text(),
  }

  await s.write({ 'main.ts': 'let n: number = 2' })
  await s.tool('app_deploy')
  let pageChanged = {
    asks: s.asks.length,
    ask: s.asks.at(-1)!,
    worker: await (s.uploads.at(-1)!.get('worker.js') as File).text(),
    kit: await s.served(KIT),
  }

  await s.write({
    'worker.ts': 'export default { fetch: () => new Response("two") }',
  })
  await s.tool('app_deploy')
  let workerChanged = s.asks.at(-1)!

  // A later kernel with the same toolkit and compiler compiles nothing.
  let asked = s.asks.length
  s.env.CF_VERSION_METADATA = { id: 'a later kernel, the same toolkit' }
  await s.write({ 'style.css': 'body { color: green }' })
  await s.tool('app_deploy')
  let kernelChanged = s.asks.length - asked

  let back = later(s)
  try {
    await s.write({ 'style.css': 'body { color: black }' })
    await s.tool('app_deploy')
  } finally {
    back()
  }
  let toolkitChanged = s.asks.at(-1)!
  return {
    served,
    kit,
    worker,
    spent,
    unchanged,
    pageChanged,
    workerChanged,
    kernelChanged,
    toolkitChanged,
  }
})()

test('a deploy reuses unchanged compiled entries', () => {
  let {
    served,
    kit,
    worker,
    spent,
    unchanged,
    pageChanged,
    workerChanged,
    kernelChanged,
    toolkitChanged,
  } = reuse
  assertEquals(unchanged.asks, 1)
  assertEquals(unchanged.sourceReads, [])
  assertEquals(unchanged.spent, spent)
  assertEquals(unchanged.served, served)
  assertEquals(unchanged.worker, worker)
  assertEquals(pageChanged.asks, 2)
  assertEquals(pageChanged.ask.worker, undefined)
  // The app's pages share one pack of shared modules, so they compile
  // together when one of them changes.
  assertEquals(pageChanged.ask.pages, ['main.ts', 'other.ts'])
  assertEquals(pageChanged.worker, worker)
  assertEquals(kit.body, '.Button {}')
  assertEquals(pageChanged.kit, kit)
  assertEquals(workerChanged.worker?.entry, 'worker.ts')
  assertEquals(workerChanged.pages, [])
  assertEquals(kernelChanged, 0)
  assertEquals(toolkitChanged.worker?.entry, 'worker.ts')
  assertEquals(toolkitChanged.pages, ['main.ts', 'other.ts'])
})

test('a changed lock or previously plain script replans a release', async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': PAGE + '<script type="module" src="plain.js"></script>',
    'main.ts': 'let n: number = 1',
    'plain.js': 'export let x = 1',
    'package.json': '{"dependencies": {"three": "^0.186.0"}}',
  })
  await s.tool('app_deploy')
  await s.write({ 'package-lock.json': '{"lockfileVersion": 2}\n' })
  await s.tool('app_deploy')
  assertEquals(s.asks.length, 2)
  assertEquals(
    s.asks.at(-1)?.files['package-lock.json'],
    '{"lockfileVersion": 2}\n',
  )

  await s.write({ 'plain.js': "import 'three'" })
  await s.tool('app_deploy')
  assertEquals(s.asks.at(-1)?.pages, ['main.ts', 'plain.js'])
})

// A page served from a release whose toolkit has moved on has the release
// made again, as itself, by the toolkit serving it now (@yaks/esbuild/compiler-toolkit).
let remakes = await (async () => {
  let n = 0
  await using s = await scenario((ask) => ({
    pages: Object.fromEntries(ask.pages.map((p) => [p, `/* ${++n} */`])),
  }))
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json': '{"dependencies": {"@yaks/client": "platform"}}',
  })
  await s.tool('app_deploy')
  let dir = s.dir
  let at = async () => {
    let space = (await dir.space('ada'))!
    return { space, app: (await dir.app(space, 'cookbook'))! }
  }
  let page = async () => {
    await (await s.response('')).text()
    let { space, app } = await at()
    await refreshed(s.env, space, app)
  }
  await page()
  let same = { asks: s.asks.length, release: await s.release() }
  await s.write({ 'main.ts': 'let n: number = 2' })
  // A new kernel, whose toolkit has other source for @yaks/client.
  let was = catalog['@yaks/client'].version
  catalog['@yaks/client'].version = 'client-source-sha-2'
  let assets = s.env.ASSETS
  s.env.ASSETS = { fetch: (req) => assets.fetch(req) } as typeof assets
  s.env.CF_VERSION_METADATA = { id: 'a later kernel' }
  let asked: Remake[] = []
  let spent = await s.seconds()
  try {
    await page()
    // What the page asked for, done as the directory's alarm does it.
    asked = (await meta(s.env).query('.release_remake'))
      .map((row) => row.release_remake as Remake)
    for (let job of asked) await remade(s.env, job)
  } finally {
    catalog['@yaks/client'].version = was
  }
  return {
    same,
    charged: await s.seconds() - spent,
    asked,
    asks: s.asks.slice(1),
    release: await s.release(),
    version: (await at()).app.version,
    served: (await s.served('main.ts')).body,
    draft: await s.tool('app_files', { op: 'read', path: 'main.ts' }),
  }
})()

test('a release compiled by an older toolkit is made again as itself', () => {
  let { same, charged, asked, asks, release, version, served, draft } = remakes
  assertEquals(same.asks, 1)
  assertEquals(charged, 0)
  assertEquals(asked.map((job) => job.source.split('/').pop()), [same.release])
  assertEquals(asks.map((ask) => ask.pages), [['main.ts']])
  assertEquals(asks[0].files['main.ts'], 'let n: number = 1')
  assertEquals(release == same.release, false)
  assertEquals(version, 1)
  assertEquals(served, '/* 2 */')
  assertStringIncludes(draft, 'let n: number = 2')
})

let remadeAssets = await (async () => {
  await using s = await scenario()
  let image = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
  await s.write({
    'index.html': '<img src="img/photo.svg" loading="lazy">',
    'img/photo.svg': image,
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let remake = async () => {
    let app = (await s.dir.app(space, 'cookbook'))!
    await remade(s.env, { app: app.eid, source: app.source! })
  }
  await remake()
  let page = await (await s.response('')).text()
  let address = /src="([^" ]*img\/photo.svg)"/.exec(page)![1]
  await remake()
  let res = await s.response(address.slice('/cookbook/'.length))
  return { status: res.status, body: await res.text(), image }
})()

test('a lazy image from an open page loads after another toolkit remake', () => {
  assertEquals(remadeAssets.status, 200)
  assertEquals(remadeAssets.body, remadeAssets.image)
})

// The runs a remake's fired wake owes, and that wake as its worker leaves it
// having ended them.
let owedRuns = (env: Env) =>
  meta(env).query(
    '.effect.handler=remake_release&.effect.state=pending',
  )
let ranOut = async (
  s: { env: Env; settled: () => Promise<void> },
  entity: Bundle['entity'],
) => {
  await s.settled()
  let runs = await owedRuns(s.env)
  await meta(s.env).apply([
    { entity, wake: { at: null } },
    ...runs.map(({ entity }) => ({ entity, $delete: true })),
  ] as Bundle[], KERNEL)
}

// One run of the remake a page asked for, as yak-build makes it: the kernel
// answers over an RPC, and what it says to wait for is the run's to retry.
let remakeRun = async (
  env: Env,
  remake = async (job: Remake): Promise<Ended> =>
    structuredClone(await answering(env, structuredClone(job))),
) => {
  let graph = meta(env)
  let [row] = await graph.query('.release_remake')
  let event = { at: new Date().toISOString(), entity: row.entity }
  let tx = {
    get: (eids: string[]) =>
      graph.query(line`.entity.eid=${eids}&?release_remake`),
  }
  try {
    await releasing(null, { remakes: { remake } }).remake_release(
      event as never,
      tx as never,
      ((bundles: Bundle[]) => graph.apply(bundles, KERNEL)) as never,
    )
  } catch (e) {
    let { retry } = e as { retry?: { defer?: boolean } }
    if (!retry?.defer) throw e
    return 'waits'
  }
  return 'done'
}

test('a stopped compiler leaves the remake queued with the live release and draft intact', async () => {
  let fail = false
  await using s = await scenario((ask) =>
    fail
      ? new Response("esbuild's process ended while building __pack.js", {
        status: 503,
      })
      : compiles(ask)
  )
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json': '{"dependencies":{"@yaks/client":"platform"}}',
  })
  await s.tool('app_deploy')
  let live = await s.release()
  let paid = await s.seconds()
  await s.write({ 'main.ts': 'let n: number = 2' })
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let job = { app: app.eid, source: app.source! }
  let graph = meta(s.env)
  let rows = () => graph.query('.release_remake&?wake&?sweep')
  let restore = later(s)
  try {
    await ask(s.env, job)
    fail = true
    assertEquals(await remakeRun(s.env), 'waits')
    assertEquals((await rows()).length, 1)
    assertEquals(await s.release(), live)
    assertEquals((await s.dir.app(space, 'cookbook'))!.fence, null)

    fail = false
    assertEquals(await remakeRun(s.env), 'done')
    assertEquals(await rows(), [])
    assert(await s.release() != live)
    assertEquals((await s.dir.app(space, 'cookbook'))!.version, app.version)
    assertEquals(await s.seconds(), paid)
    assertEquals(s.asks.map((a) => a.files['main.ts']), [
      'let n: number = 1',
      'let n: number = 1',
      'let n: number = 1',
    ])
    assertStringIncludes(
      await s.tool('app_files', { op: 'read', path: 'main.ts' }),
      'let n: number = 2',
    )
  } finally {
    restore()
  }
})

// A deploy that replaces the kernel cuts off a remake it was making.
test('a remake the kernel was replaced under waits, and any other failure is thrown', async () => {
  await using s = await scenario(compiles)
  await ask(s.env, { app: 'an app', source: 'a release' })
  let failing = (error: Error) =>
    remakeRun(s.env, () => Promise.reject(error)).catch((e) => e.message)
  assertEquals(
    await failing(
      Object.assign(new Error('cut off'), { retryable: true }),
    ),
    'waits',
  )
  assertEquals(await failing(new Error('broken')), 'broken')
  assertEquals((await meta(s.env).query('.release_remake')).length, 1)
})

// A page served by a kernel whose toolkit moved on asks for a remake, and the
// directory whose alarm makes it can still be on the deploy before. A remake
// there would compile the old source again and leave the release behind, so
// every later page asked again; it waits for the toolkit instead.
let behindDirectory = await (async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json': '{"dependencies": {"@yaks/client": "platform"}}',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let release = await s.release()
  let asks = s.asks.length
  let job = { app: app.eid, source: app.source! }
  let now = Date.now()
  s.env.CLOCK = { ...system, now: () => now }
  let earlier = { ...s.env, ASSETS: before(s.env.ASSETS) }
  let graph = meta(s.env)
  let queued = () => graph.query('.release_remake&?wake')
  let due = async () =>
    !!((await queued())[0]?.wake as { at?: string })?.at ||
    !!(await owedRuns(s.env)).length
  let back = later(s)
  try {
    await refreshed(s.env, space, app)
    let [row] = await queued()
    await remade(earlier, job)
    let kept = {
      asked: s.asks.length - asks,
      same: await s.release() == release,
    }
    // The old directory completed its alarm while the release stayed live.
    await ranOut(s, row.entity)
    await refreshed(s.env, space, app)
    let coalesced = !await due()
    now += 60_000
    await refreshed(s.env, space, app)
    let retried = await due()
    if (retried) await remade(s.env, job)
    return { kept, coalesced, retried, remade: await s.release() != release }
  } finally {
    back()
  }
})()

test('a later page wakes the remake again after an older directory left the release live', () => {
  assertEquals(behindDirectory.kept, { asked: 0, same: true })
  assert(behindDirectory.coalesced)
  assert(behindDirectory.retried)
  assert(behindDirectory.remade)
})

// A remake whose compile pins other versions writes its own lock into the
// release it makes, and nobody's draft holds anything unreleased for it.
test('a remake that writes a new lock leaves nothing unreleased', async () => {
  let n = 0
  await using s = await scenario((ask) => ({
    ...compiles(ask),
    lock: `{"lockfileVersion": ${++n}}\n`,
  }))
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json':
      '{"dependencies": {"three": "^0.186.0", "@yaks/client": "platform"}}',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let back = later(s)
  try {
    await remade(s.env, { app: app.eid, source: app.source! })
  } finally {
    back()
  }
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'package-lock.json' }),
    '{"lockfileVersion": 2}\n',
  )
  let { value } = await s.answer('app_files', { op: 'list' })
  let { version, draft, drafts, unreleased } = value!
  assertEquals({ version, draft, drafts, unreleased }, {
    version: 1,
    draft: null,
    drafts: [],
    unreleased: false,
  })
  assertStringIncludes(
    await s.tool('app_deploy', { base: 0 }),
    'Would replace: (none)',
  )
})

// A page whose ask for a remake is refused (a Store still on the last
// deploy's code does not know the remake's words) has the next page ask again,
// and a remake that fired and left the release serving is woken again.
let asksAgain = await (async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json': '{"dependencies": {"@yaks/client": "platform"}}',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let graph = meta(s.env)
  let refusals = 1
  s.env.META = {
    ...graph,
    apply: (...args: Parameters<typeof graph.apply>) => {
      if (refusals-- > 0) throw new Error('unknown component release_remake')
      return graph.apply(...args)
    },
  } as typeof graph
  // A new kernel, whose toolkit has other source for @yaks/client.
  let assets = s.env.ASSETS
  s.env.ASSETS = { fetch: (req) => assets.fetch(req) } as typeof assets
  s.env.CF_VERSION_METADATA = { id: 'a later kernel' }
  let rows = () => graph.query('.release_remake&?wake')
  let was = catalog['@yaks/client'].version
  catalog['@yaks/client'].version = 'client-source-sha-2'
  let refused, row
  try {
    await refreshed(s.env, space, app)
    refused = (await rows()).length
    await refreshed(s.env, space, app)
    ;[row] = await rows()
  } finally {
    catalog['@yaks/client'].version = was
  }
  await ranOut(s, row.entity)
  let job = { app: app.eid, source: app.source! }
  await ask(s.env, job)
  let at = async () => ((await rows())[0].wake as { at?: string }).at
  // Its wake fires, and the run it owes is under way.
  await s.settled()
  let woken = (await owedRuns(s.env)).length == 1
  await ask(s.env, job)
  return { refused, asked: !!row, woken, running: await at() }
})()

test('a refused remake is asked again, and a fired one woken again', () => {
  assertEquals(asksAgain.refused, 0)
  assert(asksAgain.asked)
  assert(asksAgain.woken)
  assertEquals(asksAgain.running, undefined)
})

// A remake that finds a deploy holding the app's fence leaves the release to
// it, rather than waiting a minute on it and refusing.
let leftToDeploy = await (async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let release = await s.release()
  let asks = s.asks.length
  await fenced(s.dir, app, null, OWNER)
  let began = Date.now()
  await remade(s.env, { app: app.eid, source: app.source! })
  return {
    waited: Date.now() - began,
    asked: s.asks.length - asks,
    same: await s.release() == release,
  }
})()

test('a remake leaves a release under way to its deploy', () => {
  assert(leftToDeploy.waited < 1000)
  assertEquals(leftToDeploy.asked, 0)
  assert(leftToDeploy.same)
})

// A deploy kills the remake under way in the directory's alarm, holding the
// release's fence. The run the restart fires again lifts exactly that fence,
// kept on its row before it took it, rather than wait it out or leave it.
let lifted = await (async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'package.json': '{"dependencies": {"@yaks/client": "platform"}}',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = (await s.dir.app(space, 'cookbook'))!
  let release = await s.release()
  let left = drawn()
  await ask(s.env, { app: app.eid, source: app.source! })
  let [row] = await meta(s.env).query('.release_remake')
  await meta(s.env).apply([{
    entity: row.entity,
    release_remake: { fence: left },
  }], KERNEL)
  await fenced(s.dir, app, null, OWNER, left)
  ;[row] = await meta(s.env).query('.release_remake')
  let back = later(s)
  try {
    await remade(s.env, row.release_remake as Remake)
  } finally {
    back()
  }
  return {
    fence: (await s.dir.app(space, 'cookbook'))!.fence,
    remade: await s.release() != release,
  }
})()

test('a remake lifts the fence its dead run left, and makes the release', () => {
  assertEquals(lifted.fence, null)
  assert(lifted.remade)
})

let failedCompile = await (async () => {
  let broken = false
  await using s = await scenario((ask) =>
    broken
      ? { errors: ['main.ts:1:9: Expected ";" but found "number"'] }
      : compiles(ask)
  )
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  broken = true
  await s.write({ 'main.ts': 'let n number = 1' })
  let refusal = await s.tool('app_deploy').then(
    () => null,
    (error: unknown) => error,
  )
  return { refusal, served: (await s.served('main.ts')).body }
})()

test('a compile that fails refuses the deploy, and the last release serves', () => {
  assertInstanceOf(failedCompile.refusal, Error)
  assertStringIncludes(
    failedCompile.refusal.message,
    'main.ts:1:9: Expected ";" but found "number"',
  )
  assertEquals(failedCompile.served, '/* main.ts */')
})

let privateDraft = await (async () => {
  let broken = false
  await using s = await scenario((ask) =>
    broken ? { errors: ['main.ts cannot compile'] } : compiles(ask)
  )
  let page = (name: string) => `<h1>${name}</h1>${PAGE}`
  await s.write({
    'index.html': page('first'),
    'main.ts': 'let n: number = 1',
  })
  await s.tool('app_deploy')
  await s.write({
    'index.html': page('second'),
    'main.ts': 'let n: number = 2',
  })
  let draft = {
    served: (await s.served('')).body,
    file: await s.tool('app_files', { op: 'read', path: 'index.html' }),
  }
  await s.tool('app_deploy')
  broken = true
  await s.write({ 'index.html': page('candidate'), 'main.ts': 'let n number' })
  let candidate = (await s.served('')).body
  let refusal = await s.tool('app_deploy').then(
    () => null,
    (error: unknown) => error,
  )
  let refused = {
    served: (await s.served('')).body,
    script: (await s.served('main.ts')).body,
    versions: await s.tool('app_versions'),
  }
  broken = false
  await s.tool('app_deploy')
  let accepted = {
    served: (await s.served('')).body,
    versions: await s.tool('app_versions'),
  }
  await s.tool('app_rollback', { version: 2 })
  let rolledBack = {
    served: (await s.served('')).body,
    versions: await s.tool('app_versions'),
  }
  return { page, draft, candidate, refusal, refused, accepted, rolledBack }
})()

test('draft files stay private through a refused deploy and rollback', () => {
  let { page, draft, candidate, refusal, refused, accepted, rolledBack } =
    privateDraft
  assert(draft.served.includes('first'))
  assertEquals(draft.file, page('second'))
  assert(candidate.includes('second'))
  assertInstanceOf(refusal, Error)
  assertStringIncludes(refusal.message, 'cannot compile')
  assert(refused.served.includes('second'))
  assertEquals(refused.script, '/* main.ts */')
  assert(refused.versions.includes('2 versions'))
  assert(accepted.served.includes('candidate'))
  assert(accepted.versions.includes('3 versions'))
  assert(rolledBack.served.includes('second'))
  assert(rolledBack.versions.includes('3 versions'))
})

test('concurrent first edits share one private draft', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': '<h1>old</h1>', 'main.ts': 'let n = 1' })
  await s.tool('app_deploy')
  await Promise.all([
    s.write({ 'index.html': '<h1>new</h1>' }),
    s.write({ 'main.ts': 'let n = 2' }),
  ])
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'index.html' }),
    '<h1>new</h1>',
  )
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'main.ts' }),
    'let n = 2',
  )
  assert((await s.served('')).body.includes('<h1>old</h1>'))
  await s.tool('app_deploy')
  assert((await s.served('')).body.includes('<h1>new</h1>'))
})

// Another release takes the fence between a deploy's read of the app and its
// own take of it. The deploy waits its turn behind that release and releases
// after it, rather than failing its caller.
test('a deploy overtaken for the fence waits its turn', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n = 1' })
  await s.tool('app_deploy')
  await s.write({ 'main.ts': 'let n = 2' })
  let space = (await s.dir.space('ada'))!
  let app = async () => (await s.dir.app(space, 'cookbook'))!
  let other: Promise<unknown> | undefined
  let dir = new Proxy(s.dir, {
    get: (target, key) => {
      let value = Reflect.get(target, key)
      if (key != 'stamp') {
        return typeof value == 'function' ? value.bind(target) : value
      }
      return async (...args: Parameters<typeof target.stamp>) => {
        let taking = args[0].entities.some((e) =>
          (e.app as { fence?: string } | undefined)?.fence
        )
        if (taking && !other) {
          let held = await fenced(s.dir, await app(), null, OWNER)
          other = new Promise((done) => setTimeout(done, 300))
            .then(async () => unfenced(s.dir, await app(), held, OWNER))
        }
        return await target.stamp(...args)
      }
    },
  })
  let out = await call({ env: s.env, dir, person: ADA } as Ctx, 'app_deploy', {
    message: 'Release the rebuilt script.',
    space: 'ada',
    app: 'cookbook',
  })
  await other
  assertEquals(out.value!.version, 2)
  assertEquals((await app()).fence, null)
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'main.ts' }),
    'let n = 2',
  )
})

test('a released app stages changed files over its source', async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': '<h1>old</h1>',
    'style.css': 'h1{color:blue}',
    'main.ts': 'let n = 1',
  })
  await s.tool('app_deploy')
  // An edit stores the one file it changed, once, at its address.
  let keys = async () =>
    (await s.env.BLOBS.list({ prefix: SHA })).objects.map((o) => o.key)
  let before = new Set(await keys())
  await s.write({ 'index.html': '<h1>new</h1>' })
  assertEquals(
    (await keys()).filter((key) => !before.has(key)),
    [addressed(await digest('<h1>new</h1>'))],
  )
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'main.ts' }),
    'let n = 1',
  )
  await s.tool('app_files', { op: 'delete', path: 'style.css' })
  assertEquals(
    (await s.tool('app_files', { op: 'list' })).split('\n')
      .filter((line) => line.includes(' — sha256 '))
      .map((line) => line.split(' — ')[0]),
    ['index.html', 'main.ts'],
  )
  await assertRejects(
    () => s.tool('app_files', { op: 'read', path: 'style.css' }),
    Error,
    'no file',
  )
  await s.tool('app_deploy')
  assert((await s.served('')).body.includes('new'))
  assertEquals(
    (await apps.fetch(visit('/cookbook/style.css'), s.env)).status,
    404,
  )
})

test('an edit crossing deployment is replayed into the next draft', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': '<h1>old</h1>' })
  await s.tool('app_deploy')
  await s.write({ 'style.css': 'body{}' })
  let put = s.env.BLOBS.put.bind(s.env.BLOBS)
  let entered = Promise.withResolvers<void>()
  let resume = Promise.withResolvers<void>()
  let held = false
  let late = addressed(await digest('<h1>late</h1>'))
  s.env.BLOBS.put = async (key, value) => {
    if (!held && key == late) {
      held = true
      entered.resolve()
      await resume.promise
    }
    return put(key, value)
  }
  let edit = s.write({ 'index.html': '<h1>late</h1>' })
  await entered.promise
  try {
    await s.tool('app_deploy')
  } finally {
    resume.resolve()
  }
  await edit
  assert((await s.served('')).body.includes('<h1>old</h1>'))
  assertEquals(
    await s.tool('app_files', { op: 'read', path: 'index.html' }),
    '<h1>late</h1>',
  )
  await s.tool('app_deploy')
  assert((await s.served('')).body.includes('<h1>late</h1>'))
})

test('a page that no longer needs compiling serves as written', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  await s.write({ 'index.html': '<h1>no scripts</h1>' })
  await s.tool('app_deploy')
  assertEquals((await s.served('main.ts')).body, 'let n: number = 1')
})

test('an app with nothing to compile never calls the compiler', async () => {
  await using s = await scenario(compiles)
  await s.write({
    'index.html': '<script type="module" src="app.js"></script>',
    'app.js': `import { apply } from './api/client.js'`,
    'worker.js': WORKER,
  })
  let said = await s.tool('app_deploy')
  assertEquals(s.asks, [])
  assert(!said.includes('compiled'), said)
  assertEquals(await s.seconds(), 0)
  assertEquals(
    await (s.uploads.at(-1)!.get('worker.js') as File).text(),
    WORKER,
  )
})

test('a spent compute allowance still lets the app release plain files', async () => {
  await using s = await scenario(compiles)
  let space = (await s.dir.space('ada'))!
  await stamp(s.env, {
    entities: [{
      entity: { eid: space.eid },
      meter: {
        month: new Date().toISOString().slice(0, 7),
        seconds: SECONDS.free,
      },
    }],
  })
  let plain =
    '<h1>Plain release</h1><script type="module" src="app.js"></script>'
  await s.write({ 'index.html': plain, 'app.js': 'console.log(1)' })
  await s.tool('app_deploy')
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  let no = await assertRejects(
    () => s.tool('app_deploy'),
    Error,
    'This release needs to compile main.ts.',
  )
  assertStringIncludes(no.message, 'deploy plain HTML, CSS and JavaScript')
  assertStringIncludes(no.message, 'A platform admin can grant a comp')
  assertStringIncludes(no.message, 'the Plus plan in Settings')
  assertStringIncludes((await s.served('')).body, '<h1>Plain release</h1>')
  assertEquals(s.asks, [])
})

test('a killed compiler is reported and the last release serves', async () => {
  let fails: (() => Response) | null = null
  await using s = await scenario((ask) => fails ? fails() : compiles(ask))
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  await s.write({ 'main.ts': 'let n: number = 2' })
  for (
    let [failure, said] of [
      [
        () => new Response('killed', { status: 507 }),
        "compiler's container was killed while compiling main.ts",
      ],
      [
        () => new Response('Failed to start container', { status: 500 }),
        'could not reach the compiler',
      ],
    ] as const
  ) {
    fails = failure
    await assertRejects(() => s.tool('app_deploy'), Error, said)
  }
  assertEquals((await s.served('main.ts')).body, '/* main.ts */')
})

test('a compiler with no container free, out of reach, or cut off did not answer for now', async () => {
  let fails: (() => Response) | null = null
  await using s = await scenario((ask) => fails ? fails() : compiles(ask))
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  await s.write({ 'main.ts': 'let n: number = 2' })
  for (
    let failure of [
      () => new Response('no Container instance available', { status: 503 }),
      () => {
        throw new Error('Network connection lost.')
      },
      // An answer cut off on its way back, as a deploy replacing the
      // compiler can: it ends early, or breaks off.
      () => new Response('{"errors":[],"notes":["a"'),
      () =>
        new Response(
          new ReadableStream({
            start: (c) => c.error(new Error('Network connection lost.')),
          }),
        ),
    ]
  ) {
    fails = failure
    let e = await assertRejects(
      () => s.tool('app_deploy'),
      Error,
      'could not reach the compiler',
    )
    assert(unheard(e), String(e))
  }
  assertEquals((await s.served('main.ts')).body, '/* main.ts */')
})

test('an unavailable or mismatched compiler catalog leaves the deploy retryable', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  let assets = s.env.ASSETS
  // Two kernels neither of which a compile here has read yet.
  let kernel = (version: string) => {
    let made = structuredClone(catalog)
    made['@yaks/client'].version = version
    return made
  }
  let served: Record<string, unknown> = {
    '/_compiler/packages.json': kernel('client-source-sha-3'),
    '/_compiler/toolkit.json': toolkits(kernel('client-source-sha-4')),
  }
  let unavailable = true
  s.env.ASSETS = {
    fetch: (req: Request) => {
      let path = new URL(req.url).pathname
      if (unavailable && path == '/_compiler/packages.json') {
        return Promise.resolve(new Response(null, { status: 500 }))
      }
      let body = served[path]
      return body ? Promise.resolve(Response.json(body)) : assets.fetch(req)
    },
  } as Env['ASSETS']
  let failed = await assertRejects(
    () => s.tool('app_deploy'),
    Error,
    'compiler catalog 500',
  )
  assert(unheard(failed), String(failed))
  unavailable = false
  // Kernels that still disagree after every try are ours to fix: a bug, told
  // once, though the caller may ask again.
  let sent: Bundle[] = []
  let ERRORS = {
    send: (rows: Bundle[]) => {
      sent.push(...rows)
      return Promise.resolve()
    },
  }
  let e = await assertRejects(
    () => within({ ERRORS }, {}, () => s.tool('app_deploy')),
    Error,
    'between two versions',
  )
  assert(unheard(e), String(e))
  assertEquals(
    sent.flatMap((row) => row.error ? [(row.error as Comp).level] : []),
    ['error'],
  )
})

test('a compile that reads the toolkit of the kernel a deploy replaces reads both again', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  let assets = s.env.ASSETS
  let before = structuredClone(catalog)
  before['@yaks/client'].version = 'client-source-sha-before'
  // The kernel before answers toolkit.json until the one after has answered
  // packages.json, as two kernels did 400 ms apart in bug 4116e0b6.
  let replaced = false
  s.env.ASSETS = {
    fetch: (req: Request) => {
      let path = new URL(req.url).pathname
      if (path == '/_compiler/packages.json') replaced = true
      if (!replaced && path == '/_compiler/toolkit.json') {
        return Promise.resolve(Response.json(toolkits(before)))
      }
      return assets.fetch(req)
    },
  } as Env['ASSETS']
  await s.tool('app_deploy')
  assert(replaced)
  assertEquals(s.asks.length, 1)
})

test('a compile between two kernels that go on disagreeing takes the catalog its toolkit names', async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  let assets = s.env.ASSETS
  let before = structuredClone(catalog)
  before['@yaks/client'].version = 'client-source-sha-before'
  // As a deploy leaves it in the bucket before its kernel serves.
  let back = later(s)
  let kit = JSON.stringify(toolkits(catalog))
  await s.env.BLOBS.put(
    catalogKey(await digest(kit)),
    JSON.stringify(catalog),
  )
  // toolkit.json always from the kernel after, packages.json from the one
  // before, as for 17 s in bug 8e64e994.
  let reads = 0
  s.env.ASSETS = {
    fetch: (req: Request) => {
      if (new URL(req.url).pathname != '/_compiler/packages.json') {
        return assets.fetch(req)
      }
      reads++
      return Promise.resolve(Response.json(before))
    },
  } as Env['ASSETS']
  try {
    // The scenario's compiler asserts it is handed `catalog`.
    await s.tool('app_deploy')
  } finally {
    back()
  }
  assertEquals([s.asks.length, reads], [1, 1])
})

test('the walk reads TypeScript through the compiler, and one out of reach refuses in a sentence', async () => {
  await using s = await scenario(compiles)
  let compiler = s.env.ESBUILD!
  let stripped: string[] = []
  compiler.strip = (path, source) => {
    stripped.push(path)
    return strip(path, source)
  }
  await s.write({
    'index.html': PAGE,
    'main.ts': "import './view.ts'\nlet n: number = 1",
    'view.ts': 'let v: = 1',
  })
  await s.tool('app_deploy')
  assertEquals(stripped.sort(), ['main.ts', 'view.ts'])
  assertEquals(s.asks.at(-1)!.files['view.ts'], 'let v: = 1')
  compiler.strip = () => {
    throw new Error('Network connection lost.')
  }
  await s.write({ 'main.ts': 'let n: number = 2' })
  await assertRejects(
    () => s.tool('app_deploy'),
    Error,
    'could not reach the compiler to read main.ts',
  )
  assertEquals((await s.served('main.ts')).body, '/* main.ts */')
})

test('with no compiler bound, a deploy that needs one is refused in a sentence', async () => {
  await using s = await scenario(compiles, false)
  await s.write({ 'worker.ts': 'export default {}' })
  await assertRejects(
    () => s.tool('app_deploy'),
    Error,
    'worker.ts must be compiled',
  )
})

// A gzipped npm tarball of these files, the way npm packs one.
let tgz = async (files: Record<string, Uint8Array<ArrayBuffer>>) => {
  let encode = (text: string) => new TextEncoder().encode(text)
  let blocks = Object.entries(files).flatMap(([path, body]) => {
    let head = new Uint8Array(512)
    head.set(encode(`package/${path}`))
    head.set(encode(body.length.toString(8).padStart(11, '0')), 124)
    head[156] = 48
    return [head, body, new Uint8Array((512 - body.length % 512) % 512)]
  })
  let tar = new Blob([...blocks, new Uint8Array(1024)]).stream()
  return new Uint8Array(
    await new Response(tar.pipeThrough(new CompressionStream('gzip')))
      .arrayBuffer(),
  )
}

test('package assets serve with their MIME and survive reuse and rollback', async () => {
  let css = '.Button { color: red }'
  let shared = (version: string) => `__packages/${version.repeat(64)}/kit.js`
  let first = shared('a')
  let second = shared('b')
  let pageCode = (path: string) =>
    `export { n } from 'https://yaks.app/${path}'`
  // An npm package's home, which a compile names and the door fills from the
  // registry's tarball the first time a page asks for one of its files.
  let wasm = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 255])
  let tarball = await tgz({
    'package.json': new Uint8Array(2),
    'a.wasm': wasm,
    'x.html': new TextEncoder().encode('<script>document.cookie</script>'),
    'x.svg': new TextEncoder().encode(
      '<svg><script>document.cookie</script></svg>',
    ),
  })
  let home = await digest(tarball)
  let registry = 'https://registry.npmjs.org/viewer/-/viewer-1.0.0.tgz'
  // A home its tarball is not.
  let other = 'e'.repeat(64)
  await using s = await scenario((ask) => ({
    ...compiles(ask),
    tarballs: { [home]: registry, [other]: registry },
    pages: Object.fromEntries(ask.pages.map((entry) => [
      entry,
      pageCode(ask.files['main.ts'].includes('= 2') ? second : first),
    ])),
    assets: {
      '__packages/@yaks/kit/Button.css': ask.files['main.ts'].includes('= 2')
        ? '.Button { color: green }'
        : '.Button { color: red }',
    },
    shared: {
      [ask.files['main.ts'].includes('= 2') ? second : first]:
        ask.files['main.ts'].includes('= 2')
          ? 'export let n = 2'
          : 'export let n = 1',
    },
  }))
  let publicAsset = (path: string, init: RequestInit = {}) =>
    handler.fetch(new Request(`https://yaks.app/${path}`, init), s.env)
  let fetched: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = ((input: string | Request, init?: RequestInit) => {
    let r = new Request(input, init)
    if (r.url != registry) return was(r)
    fetched.push(r.url)
    return Promise.resolve(new Response(tarball))
  }) as typeof fetch
  let bytes = async (path: string) =>
    new Uint8Array(await (await publicAsset(path)).arrayBuffer())
  let absent = await publicAsset(first)
  assertEquals(absent.status, 404)
  assertEquals(absent.headers.get('cache-control'), 'private, no-store')
  assertEquals((await publicAsset(`__packages/${home}/a.wasm`)).status, 404)
  assertEquals(fetched, [])
  await s.write({
    'index.html': PAGE,
    'main.ts': 'let n: number = 1',
    'Button.css': '.App {}',
  })
  await s.tool('app_deploy')
  let oldPage = `api/assets/${await s.release()}/main.ts`
  await s.tool('app_publish', { name: 'shared-package-cookbook' })
  let module = await publicAsset(first)
  assertEquals(await module.text(), 'export let n = 1')
  assertEquals(module.headers.get('access-control-allow-origin'), '*')
  assertEquals(
    module.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  )
  assertEquals(
    module.headers.get('content-type'),
    'text/javascript; charset=utf-8',
  )
  let sharedHead = await publicAsset(first, { method: 'HEAD' })
  assertEquals(sharedHead.headers.get('content-length'), '16')
  assertEquals(await sharedHead.text(), '')
  let sharedPart = await publicAsset(first, {
    headers: { range: 'bytes=0-5' },
  })
  assertEquals(sharedPart.status, 206)
  assertEquals(await sharedPart.text(), 'export')
  assertEquals((await publicAsset(first, { method: 'POST' })).status, 405)
  assertEquals((await publicAsset('sha/' + 'a'.repeat(64))).status, 404)
  assertEquals(await bytes(`__packages/${home}/a.wasm`), wasm)
  assertEquals(await bytes(`__packages/${home}/a.wasm`), wasm)
  for (
    let [path, type] of [
      ['x.html', 'application/octet-stream'],
      ['x.svg', 'image/svg+xml'],
    ]
  ) {
    let document = await publicAsset(`__packages/${home}/${path}`)
    assertEquals(document.status, 200)
    assertEquals(document.headers.get('content-type'), type)
    assertStringIncludes(
      document.headers.get('content-security-policy')!,
      'sandbox',
    )
    assertEquals(document.headers.get('x-content-type-options'), 'nosniff')
    await document.body?.cancel()
  }
  assertEquals((await publicAsset(`__packages/${home}/b.wasm`)).status, 404)
  assertEquals((await publicAsset(`__packages/${home}.json`)).status, 404)
  assertEquals(fetched, [registry, registry, registry])
  assertEquals((await publicAsset(`__packages/${other}/a.wasm`)).status, 500)
  let path = '__packages/@yaks/kit/Button.css'
  assertEquals(await s.served(path), {
    type: 'text/css; charset=utf-8',
    body: css,
  })
  assertEquals((await s.served('Button.css')).body, '.App {}')
  let head = await s.response(path, { method: 'HEAD' })
  assertEquals(head.headers.get('content-type'), 'text/css; charset=utf-8')
  assertEquals(head.headers.get('content-length'), String(css.length))
  assertEquals(await head.text(), '')
  let part = await s.response(path, { headers: { range: 'bytes=0-6' } })
  assertEquals(part.status, 206)
  assertEquals(part.headers.get('content-type'), 'text/css; charset=utf-8')
  assertEquals(await part.text(), '.Button')
  await s.write({ 'Button.css': '.App { color: blue }' })
  await s.tool('app_deploy')
  assertEquals(s.asks.length, 1)
  assertEquals((await s.served(path)).body, css)
  assertEquals((await s.served('main.ts')).body, pageCode(first))
  css = '.Button { color: green }'
  s.env.CF_VERSION_METADATA = { id: 'new-compiler' }
  await s.write({ 'main.ts': 'let n: number = 2' })
  await s.tool('app_deploy')
  assertEquals((await s.served('main.ts')).body, pageCode(second))
  assertEquals((await s.served(path)).body, css)
  assertEquals(await (await publicAsset(first)).text(), 'export let n = 1')
  assertEquals(await (await publicAsset(second)).text(), 'export let n = 2')
  assertEquals(
    await (await s.response(oldPage)).text(),
    pageCode(first),
  )
  await s.tool('app_install', { name: 'shared-package-cookbook', as: 'copy' })
  let published = await apps.fetch(visit('/copy/main.ts'), s.env)
  assertEquals(await published.text(), pageCode(first))
  assertEquals(s.asks.length, 2)
  await s.tool('app_publish', { name: 'shared-package-cookbook' })
  s.env.CF_VERSION_METADATA = { id: 'next-compiler' }
  await s.tool('app_update', { app: 'copy' })
  let updated = await apps.fetch(visit('/copy/main.ts'), s.env)
  assertEquals(await updated.text(), pageCode(second))
  assertEquals(s.asks.length, 2)
  await s.tool('app_rollback', { version: 2 })
  assertEquals((await s.served(path)).body, '.Button { color: red }')
  await s.write({ 'index.html': '<h1>no modules</h1>' })
  await s.tool('app_deploy')
  assertEquals((await s.response(path)).status, 404)
  assertEquals(await (await publicAsset(first)).text(), 'export let n = 1')
  assertEquals(await (await publicAsset(second)).text(), 'export let n = 2')
})

test('compiler assets cannot replace an app-owned path', async () => {
  let path = '__packages/@yaks/kit/Button.css'
  let prefix = 'ada/cookbook/'
  let app = new TextEncoder().encode('.App {}')
  let files = new Map([[prefix + path, app]])
  let writes: string[] = []
  let blobs = {
    has: (key: string) => Promise.resolve(files.has(key)),
    put: (key: string, bytes: Uint8Array<ArrayBuffer>) => {
      writes.push(key)
      files.set(key, bytes)
      return Promise.resolve()
    },
  }
  await assertRejects(
    () =>
      writeResources(blobs, prefix, ['index.html', 'main.ts', path], [path], {
        pages: { 'main.ts': '/* main.ts */' },
        assets: { [path]: '.Kit {}' },
      }),
    Error,
    'conflicts with app path',
  )
  assertEquals(new TextDecoder().decode(files.get(prefix + path)), '.App {}')
  assertEquals(writes, [])
})

test("a release's new files compile once and are kept in the bucket in one write", async () => {
  let ran: string[] = []
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: () => Promise.resolve(new Response(null, { status: 500 })),
      strip,
      warm: () => Promise.resolve(),
      compiled: (path: string, source: string, options: FileOptions) => (
        ran.push(path), compiled(path, source, options)
      ),
    },
  } as Partial<Env>, catalog)
  let puts: string[] = []
  let put = p.env.BLOBS.put.bind(p.env.BLOBS)
  p.env.BLOBS.put = ((...args: Parameters<typeof put>) => (
    puts.push(args[0]), put(...args)
  )) as typeof put
  let sources = await sourcesOf([
    { path: 'main.ts', source: "import './n.ts'\nlet a: number = 1" },
    { path: 'n.ts', source: 'export let n: number = 1' },
  ])
  let one = await compiledModules(compiling(p.env), sources)
  let name = one.names.get('n.ts')!
  assertEquals([ran.toSorted(), puts.length], [['main.ts', 'n.ts'], 1])
  let two = await compiledModules(compiling(p.env), sources, {}, {
    modules: Object.fromEntries(one.names),
    batches: one.batches,
  })
  assertEquals([ran.length, puts.length, two.batches], [2, 1, one.batches])
  let served = await servedAppModule(
    r2Objects(p.env.BLOBS),
    heldIn(two.batches, name),
  )
  assertEquals(await served?.text(), 'export let n = 1')
})

test('a package version compiles once for the platform and is served immutable from /__m/', async () => {
  let jobs: unknown[] = []
  let entry = `${'c'.repeat(64)}.js`
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (req: Request) => (
        jobs.push((await req.json()).package),
          Response.json({
            entries: { kit: entry },
            modules: { [entry]: "import 'preact'; export let kit = 1" },
            imports: ['preact'],
            links: { [entry]: ['preact'] },
            tarballs: {},
          })
      ),
      strip,
      compiled,
    },
  } as Partial<Env>, catalog)
  let { entries, imports } = await packageEntries(p.env, 'kit', '1.0.0')
  assertEquals((await packageEntries(p.env, 'kit', '1.0.0')).entries, entries)
  assertEquals([jobs, imports], [[{ name: 'kit', version: '1.0.0' }], [
    'preact',
  ]])
  let r = await handler.fetch(
    new Request(`https://yaks.app${MODULES_AT}${entries.kit}`),
    p.env,
  )
  assertEquals(
    [await r.text(), r.headers.get('cache-control')],
    [
      "import 'preact'; export let kit = 1",
      'public, max-age=31536000, immutable',
    ],
  )
})

test('a new kernel compiles its toolkit once, before any release names it', async () => {
  let jobs: unknown[] = []
  let entry = `${'d'.repeat(64)}.js`
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (req: Request) => (
        jobs.push((await req.json()).package),
          Response.json({
            entries: { '@yaks/client': entry },
            modules: { [entry]: 'export let query = () => []' },
            imports: [],
            links: { [entry]: [] },
            tarballs: {},
          })
      ),
      strip,
      compiled,
    },
  } as Partial<Env>, catalog)
  await toolkitCompiled(p.env)
  await toolkitCompiled(p.env)
  assertEquals(jobs, [{
    name: '@yaks/client',
    version: 'client-source-sha',
    toolkit: catalog['@yaks/client'],
  }])
  let { entries } = await packageEntries(
    p.env,
    '@yaks/client',
    'client-source-sha',
    catalog['@yaks/client'],
  )
  assertEquals([entries, jobs.length], [{ '@yaks/client': entry }, 1])
})

test('a subpath no export names is nothing to compile, and the compiler is asked once', async () => {
  let asked = 0
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch:
        () => (asked++, Promise.resolve(new Response('no', { status: 404 }))),
      strip,
      warm: () => Promise.resolve(),
      compiled,
    },
  } as Partial<Env>, catalog)
  for (let i = 0; i < 2; i++) {
    await assertRejects(
      () => packageEntries(p.env, 'three', '1.0.0', undefined, 'three/x.js'),
      Unexported,
    )
  }
  assertEquals(asked, 1)
})

test('a package the lock does not pin is pinned as an install would, and the release carries that lock', async () => {
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (req: Request) => {
        let { name } = (await req.json()).package
        let file = `${name == 'ui' ? 'a' : 'b'}`.repeat(64) + '.js'
        return Response.json({
          entries: { [name]: file },
          modules: { [file]: 'export {}' },
          imports: [],
          links: { [file]: [] },
          tarballs: {},
        })
      },
      strip,
      compiled,
    },
  } as Partial<Env>, catalog)
  let asked: Record<string, string>[] = []
  let texts: Record<string, string> = {
    'package.json': JSON.stringify({
      name: 'box',
      dependencies: { ui: '^1.0.0', kept: '^2.0.0' },
    }),
    'package-lock.json': JSON.stringify({
      packages: { 'node_modules/kept': { version: '2.0.0' } },
    }),
    'main.ts': "import { kit } from 'ui'",
  }
  let files = Object.fromEntries(
    await Promise.all(
      Object.entries(texts).map(async ([path, text]) =>
        [path, await digest(text)] as const
      ),
    ),
  )
  let hashed = await hashedFrom(
    {
      ...compiling(p.env),
      resolve: (want) => {
        asked.push(want)
        return Promise.resolve({ ui: '1.2.0', tslib: '2.8.1', kept: '2.9.0' })
      },
    },
    files,
    (path) => Promise.resolve(texts[path] ?? null),
  )
  assertEquals(asked, [{ ui: '^1.0.0' }])
  assertEquals(pins(hashed!.lock!), {
    kept: '2.0.0',
    tslib: '2.8.1',
    ui: '1.2.0',
  })
  assert(hashed!.imports.ui)
})

test("a page's map names each package file its packages' modules import, each compiled alone", async () => {
  // ui imports a file of lucide, which no export names, and that file
  // imports another.
  let made: Record<string, { entries: string; imports: string[] }> = {
    ui: { entries: 'a', imports: ['lucide/icons/plus.js'] },
    lucide: { entries: 'b', imports: [] },
    'lucide/icons/plus.js': { entries: 'c', imports: ['lucide/icons/x.js'] },
    'lucide/icons/x.js': { entries: 'd', imports: ['lucide'] },
    'lucide/icons/y.js': { entries: 'e', imports: [] },
  }
  let jobs: string[] = []
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (req: Request) => {
        let { name, subpath } = (await req.json()).package
        jobs.push(subpath ?? name)
        let { entries, imports } = made[subpath ?? name]
        let file = `${entries.repeat(64)}.js`
        return Response.json({
          entries: { [subpath ?? name]: file },
          modules: { [file]: 'export {}' },
          imports,
          links: { [file]: imports },
          tarballs: {},
        })
      },
      strip,
      compiled,
    },
  } as Partial<Env>, catalog)
  let texts: Record<string, string> = {
    'package.json': JSON.stringify({
      dependencies: { ui: '1.0.0', lucide: '1.0.0' },
    }),
    'package-lock.json': JSON.stringify({
      packages: {
        'node_modules/ui': { version: '1.0.0' },
        'node_modules/lucide': { version: '1.0.0' },
      },
    }),
    'main.ts': "import { kit } from 'ui'",
  }
  let release = async (main: string, previous: Hashed | null = null) => {
    texts['main.ts'] = main
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(texts).map(async ([path, text]) =>
          [path, await digest(text)] as const
        ),
      ),
    )
    jobs = []
    packed = []
    return (await hashedModules(
      p.env,
      files,
      (path) => Promise.resolve(texts[path] ?? null),
      previous,
      (stage, work, of) => (packed.push(`${stage} ${of}`), work()),
    ))!
  }
  // What each release waited on the container to pack, as its clock hears.
  let packed: string[] = []
  // A release with no scripts has no map to make.
  assertEquals(
    await hashedModules(p.env, { 'index.html': 'a' }, () => {
      throw new Error('read nothing')
    }),
    null,
  )
  let hashed = await release(texts['main.ts'])
  assertEquals(Object.keys(hashed!.imports).sort(), [
    'lucide',
    'lucide/icons/plus.js',
    'lucide/icons/x.js',
    'ui',
  ])
  assertEquals(hashed!.subpaths, ['lucide/icons/plus.js', 'lucide/icons/x.js'])
  // What a page preloads: main.ts, then ui's module, then lucide's files.
  let at = (spec: string) => hashed.imports[spec]
  assertEquals(hashed.graph, {
    './main.ts': ['ui'],
    [at('ui')]: ['lucide/icons/plus.js'],
    [at('lucide/icons/plus.js')]: ['lucide/icons/x.js'],
    [at('lucide/icons/x.js')]: ['lucide'],
    [at('lucide')]: [],
  })
  assertEquals(packed.sort(), [
    'pack lucide/icons/plus.js@1.0.0',
    'pack lucide/icons/x.js@1.0.0',
    'pack lucide@1.0.0',
    'pack ui@1.0.0',
  ])
  // The next release, of the same packages, takes that map as it stands.
  let next = await release("import { kit } from 'ui'\nlet n = 1", hashed)
  assertEquals([jobs, packed, next.imports], [[], [], hashed.imports])
  // So does one importing a platform's own specifier, which names no
  // package: no package's record is read again.
  let records: string[] = []
  let get = p.env.BLOBS.get.bind(p.env.BLOBS)
  p.env.BLOBS.get = ((key: string, ...rest: unknown[]) => (
    key.endsWith('.json') && records.push(key),
      (get as (...a: unknown[]) => unknown)(key, ...rest)
  )) as typeof get
  let own = await release(
    "import { kit } from 'ui'\nimport 'cloudflare:workers'",
    next,
  )
  p.env.BLOBS.get = get
  assertEquals([jobs, records, own.imports], [[], [], hashed.imports])
  // One importing a specifier no module did before compiles it.
  let more = await release("import 'lucide/icons/y.js'", next)
  assertEquals(jobs.filter((job) => job.includes('/')), ['lucide/icons/y.js'])
  assertEquals(more.subpaths.length, 3)
})

test('a space trying modules releases each script as its own, named in the page map', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': "import { n } from './lib/n.ts'\nlet m: number = n",
    'lib/n.ts': 'export let n: number = 1',
  })
  await s.tool('app_deploy')
  // No container: each script compiled on its own.
  assertEquals(s.asks, [])
  let page = await (await s.response('')).text()
  let map = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports
  let main = map['/cookbook/main.ts'], lib = map['/cookbook/lib/n.ts']
  // Each named with the batch its release kept both in.
  let named =
    /^\/cookbook\/(?:main|lib\/n)\.js\?v=[a-f0-9]{64}&in=([a-f0-9]{64})$/
  assert(named.test(main), main)
  assert(named.test(lib), lib)
  assertEquals(named.exec(main)![1], named.exec(lib)![1])
  assertStringIncludes(page, `src="${main}"`)
  // What main.ts imports is asked for beside it, not after it arrives.
  assertStringIncludes(
    page,
    `<link rel="modulepreload" href="${lib.replace('&', '&amp;')}">`,
  )
  // A module answers at its own path, its imports as written.
  let got = await s.response(lib.slice('/cookbook/'.length))
  assertEquals(
    [got.headers.get('content-type'), await got.text()],
    ['text/javascript; charset=utf-8', 'export let n = 1'],
  )
  assertStringIncludes(
    await (await s.response(main.slice('/cookbook/'.length))).text(),
    "from './lib/n.ts'",
  )
})

test('a hashed page refreshes once when its toolkit moves on, and one importing a path it lacks is refused', async () => {
  let spec = '@yaks/client'
  let next = 'sha256:' + 'b'.repeat(64)
  let kit = structuredClone(catalog)
  let client = kit['@yaks/client']
  client.version = 'sha256:' + 'a'.repeat(64)
  client.files['package.json'] = '{}'
  let old = 'c'.repeat(64) + '.js', file = 'd'.repeat(64) + '.js'
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
    ESBUILD: {
      fetch: async (req: Request) => {
        let job = (await req.json()).package
        if (!job) return new Response(null, { status: UNKNOWN })
        if (job.subpath) return new Response(null, { status: 404 })
        let made = job.version == next ? file : old
        return Response.json({
          entries: { [job.name]: made },
          modules: { [made]: 'export let chat = 1' },
          imports: [],
          links: { [made]: [] },
          tarballs: {},
        })
      },
      strip,
      compiled,
    },
  } as Partial<Env>)
  let assets = s.env.ASSETS
  s.env.ASSETS = before(assets, kit)
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': `import '${spec}'`,
    'package.json': '{"dependencies":{"@yaks/client":"platform"}}',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  let app = () => s.dir.app(space, 'cookbook')
  let refresh = async () => {
    await refreshed(s.env, space, (await app())!)
    return (await meta(s.env).query('.release_remake')).map((r) =>
      r.release_remake as Remake
    )
  }
  let mapped = async () => {
    let page = (await s.served('')).body
    return JSON.parse(
      /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
    ).imports[spec]
  }
  assertStringIncludes(await mapped(), old)
  await s.write({ 'main.ts': `import '${spec}/nothing'` })
  await assertRejects(
    () => s.tool('app_deploy'),
    CallError,
    `main.ts: ${spec}/nothing: the platform's ${spec} has no such browser ` +
      `export; it exports ${spec}.`,
  )
  assertEquals((await app())!.version, 1)
  await s.write({ 'main.ts': `import '${spec}'` })
  let paid = await s.seconds()
  kit['@yaks/other'] = { ...client, version: next }
  s.env.ASSETS = before(assets, kit)
  assertEquals(await refresh(), [])
  client.version = next
  s.env.ASSETS = before(assets, kit)
  let jobs = await refresh()
  assertEquals(jobs.length, 1)
  await remade(s.env, jobs[0])
  assertEquals((await refresh()).length, 1)
  assertStringIncludes(await mapped(), file)
  assertEquals((await app())!.version, 1)
  assertEquals(await s.seconds(), paid)
})

test('a live version made again serves its first page packed', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
    ESBUILD: {
      fetch: async (req: Request) => {
        let { roots } = (await req.json()).pack
        return Response.json({
          entries: Object.fromEntries(
            roots.map((root: string) => [root, 'pack-0.js']),
          ),
          files: { 'pack-0.js': 'export {}' },
          links: { 'pack-0.js': [] },
        }, { headers: packer })
      },
      strip,
      compiled,
    },
  } as Partial<Env>)
  // One of the page's two scripts is its partial's.
  let script = (name: string) =>
    `<script type="module" src="../${name}.ts"></script>`
  await s.write({
    'index.html': '<h1>Cookbook</h1>',
    'menu/index.html': '<head></head><template data-include="app"></template>' +
      script('menu'),
    '_partials/app.html': script('main'),
    'main.ts': 'let m: number = 1',
    'menu.ts': 'let n: number = 2',
  })
  await s.tool('app_deploy')
  let space = (await s.dir.space('ada'))!
  await recompileRelease(
    releaseHost({ env: s.env, dir: s.dir, person: ADA }),
    space,
    (await s.dir.app(space, 'cookbook'))!,
  )
  assertStringIncludes(
    (await s.served('menu/')).body,
    'src="/cookbook/pack-0.js?v=',
  )
})

test('a copy keeps the toolkit its publication was compiled with', async () => {
  let was = 'sha256:' + 'a'.repeat(64), next = 'sha256:' + 'b'.repeat(64)
  let kit = structuredClone(catalog)
  let client = kit['@yaks/client']
  client.version = was
  client.files['package.json'] = '{}'
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
    ESBUILD: {
      fetch: async (req: Request) => {
        let { package: job } = await req.json()
        if (!job) return new Response(null, { status: UNKNOWN })
        let file = job.version.slice(7) + '.js'
        return Response.json({
          entries: { [job.name]: file },
          modules: { [file]: 'export let query = () => []' },
          imports: [],
          links: { [file]: [] },
          tarballs: {},
        })
      },
      strip,
      compiled,
    },
  } as Partial<Env>)
  let assets = s.env.ASSETS
  s.env.ASSETS = before(assets, kit)
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': "import '@yaks/client'",
    'package.json': '{"dependencies":{"@yaks/client":"platform"}}',
  })
  await s.tool('app_deploy')
  await s.tool('app_publish', { name: 'pinned-cookbook' })
  let mapped = async () => {
    let page = await (await apps.fetch(visit('/copy/'), s.env)).text()
    return JSON.parse(
      /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
    ).imports['@yaks/client']
  }
  client.version = next
  s.env.ASSETS = before(assets, kit)
  await s.tool('app_install', { name: 'pinned-cookbook', as: 'copy' })
  assertStringIncludes(await mapped(), was.slice(7))
  let space = (await s.dir.space('ada'))!
  await refreshed(s.env, space, (await s.dir.app(space, 'copy'))!)
  assertEquals(await meta(s.env).query('.release_remake'), [])
  // The publisher's next publication brings the toolkit it was made with.
  await s.write({ 'main.ts': "import '@yaks/client'\nlet n = 2" })
  await s.tool('app_deploy')
  await s.tool('app_publish', { name: 'pinned-cookbook' })
  await s.tool('app_update', { app: 'copy' })
  assertStringIncludes(await mapped(), next.slice(7))
})

test('a hashed deploy refuses an npm dependency declared as platform and keeps serving the last release', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<h1>Serving</h1>${PAGE}`,
    'main.ts': 'export let n: number = 1',
  })
  await s.tool('app_deploy')
  await s.write({
    'index.html': `<h1>Draft</h1>${PAGE}`,
    'package.json': JSON.stringify({ dependencies: { react: 'platform' } }),
  })
  let refusal = await assertRejects(
    () => s.tool('app_deploy'),
    CallError,
    'package.json: react: only @yaks toolkit packages use "platform"',
  )
  assertEquals(refusal.code, 'arguments')
  assertStringIncludes(refusal.message, 'Use an npm version or range for react')
  assertStringIncludes((await s.served('')).body, '<h1>Serving</h1>')
  assertEquals(s.asks, [])
})

test("a private app's named module loads for a guest its worker gave the page, and its page does not", async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': 'export let m: number = 1',
  })
  await s.tool('app_deploy')
  let page = await (await s.response('')).text()
  let main = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports['/cookbook/main.ts']
  await s.tool('app_set', { access: 'private' })
  let module = await s.response(main.slice('/cookbook/'.length))
  assertEquals(
    [module.status, module.headers.get('cache-control')],
    [200, 'private, max-age=31536000, immutable'],
  )
  assertEquals(await module.text(), 'export let m = 1')
  let shut = await s.response('')
  await shut.body?.cancel()
  assertEquals(shut.status, 303)
  let unnamed = await s.response(`main.ts?v=${'e'.repeat(64)}`)
  await unnamed.body?.cancel()
  assertEquals(unnamed.status, 303)
})

test("a release's references, modules and index share one read of each file", async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
    // yak-git reads them again to pack them, which is no part of the deploy.
    GIT_RINGS: unanswered,
  })
  let libs = Array.from({ length: 8 }, (_, i) => `lib/m${i}.ts`)
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': libs.map((lib, i) => `import { m${i} } from './${lib}'`)
      .join('\n'),
    ...Object.fromEntries(
      libs.map((lib, i) => [lib, `export let m${i}: number = ${i}`]),
    ),
  })
  let reads: string[] = []
  let get = s.env.BLOBS.get.bind(s.env.BLOBS)
  s.env.BLOBS.get = ((key: string, ...rest: unknown[]) => (
    reads.push(key), (get as (...a: unknown[]) => unknown)(key, ...rest)
  )) as typeof get
  await s.tool('app_deploy')
  let bytes = reads.filter((key) => key.startsWith(SHA))
  assertEquals(bytes.length, new Set(bytes).size, bytes.join('\n'))
  assert(bytes.length >= libs.length, bytes.join('\n'))
})

test('a hashed script imports JSON as JSON and leaves its stylesheet to the page, as a bundle did', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts':
      "import './style.css'\nimport d from './d.json'\nlet n: number = d.n",
    'style.css': 'b { color: red }',
    'd.json': '{"n": 1}',
  })
  await s.tool('app_deploy')
  assertEquals(s.asks, [])
  let page = await (await s.response('')).text()
  let main = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports['/cookbook/main.ts']
  assertEquals(
    await (await s.response(main.slice('/cookbook/'.length))).text(),
    "\nimport d from './d.json' with { type: 'json' }\nlet n = d.n",
  )
})

test('a hashed page loads a script imported with no extension where its bundle found it', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts': "import { n } from './lib/n'\nimport { m } from './ui'\n" +
      'let k: number = n + m',
    'lib/n.ts': 'export let n: number = 1',
    'ui/index.ts': 'export let m: number = 2',
  })
  await s.tool('app_deploy')
  let page = await (await s.response('')).text()
  let map = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports
  assertEquals(map['/cookbook/lib/n'], map['/cookbook/lib/n.ts'])
  assertEquals(map['/cookbook/ui'], map['/cookbook/ui/index.ts'])
  assertStringIncludes(
    page,
    `<link rel="modulepreload" href="${
      map['/cookbook/lib/n.ts'].replace('&', '&amp;')
    }">`,
  )
})

test('a module worker a hashed page starts imports its modules as linked', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'index.html': `<head></head>${PAGE}`,
    'main.ts':
      "let w = new Worker(new URL('./w/grow.ts', import.meta.url), { type: 'module' })",
    'w/grow.ts': "import { n } from '../lib/n.ts'\nlet m: number = n",
    'lib/n.ts': 'export let n: number = 1',
  })
  await s.tool('app_deploy')
  assertEquals(s.asks, [])
  // The worker's own address loads it as linked: no map reaches a worker.
  let entry = await (await s.response('w/grow.ts')).text()
  let linked = /^import "\.\/grow\.ts\?v=([a-f0-9]{64})"\n$/.exec(entry)
  assert(linked, entry)
  let grow = await (await s.response(`w/grow.ts?v=${linked[1]}`)).text()
  let lib = /from '\.\.\/lib\/n\.ts\?v=([a-f0-9]{64})'/.exec(grow)
  assert(lib, grow)
  assertEquals(
    await (await s.response(`lib/n.ts?v=${lib[1]}`)).text(),
    'export let n = 1',
  )
})

test('a hashed server source uploads its modules compiled one by one, with no container', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'worker.ts': "import { n } from './lib/n.ts'\n" +
      'export default { fetch: () => new Response(String(n)) }',
    'lib/n.ts': 'export let n: number = 1',
  })
  await s.tool('app_deploy')
  assertEquals(s.asks, [])
  let form = s.uploads.at(-1)!
  let part = form.get('worker.ts') as File
  assertEquals(part.type, 'application/javascript+module')
  assertStringIncludes(await part.text(), "from './lib/n.ts'")
  assertEquals(
    await (form.get('lib/n.ts') as File).text(),
    'export let n = 1',
  )
  assert((await (form.get('__yak_entry.js') as File).text())
    .includes(`from "./worker.ts"`))
})

test('a hashed server source uploads a toolkit file it imports as text, with no container', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'worker.ts':
      "import look from '@yaks/client/look.css' with { type: 'text' }\n" +
      'export default { fetch: () => new Response(look) }',
  })
  await s.tool('app_deploy')
  assertEquals(s.asks, [])
  let form = s.uploads.at(-1)!
  assertStringIncludes(
    await (form.get('worker.ts') as File).text(),
    "from './__m/@yaks/client/look.css'",
  )
  assertEquals(
    await (form.get('__m/@yaks/client/look.css') as File).text(),
    'export default "b{}"',
  )
})

test('a hashed server source uploads a file whose import attributes end in a comma, with no container', async () => {
  await using s = await scenario(compiles, true, {
    HASHED_MODULES_SPACES: 'ada',
  })
  await s.write({
    'worker.ts': "import terms from './terms.md' with {\n  type: 'text',\n}\n" +
      'export default { fetch: () => new Response(terms) }',
    'terms.md': '# Terms',
  })
  await s.tool('app_deploy')
  assertEquals(s.asks, [])
  let form = s.uploads.at(-1)!
  assertEquals(
    await (form.get('terms.md') as File).text(),
    'export default "# Terms"',
  )
})

// What this kernel's own packer answers with.
let packer = { [PACKED_BY]: String(PACKER) }

// A page of one module, `name`, whose compiler packs as `answer` says, and
// when its pack record is kept.
let packing = async (
  name: string,
  answer: () => Response | Promise<Response>,
) => {
  let jobs: unknown[] = []
  let p = platform('a probe secret', {
    ESBUILD: {
      fetch: async (
        req: Request,
      ) => (jobs.push((await req.json()).pack), answer()),
      strip,
      compiled,
    },
  } as Partial<Env>, catalog)
  await r2Objects(p.env.BLOBS).put(
    `${APP_MODULES}${name}.js`,
    new TextEncoder().encode('export {}'),
  )
  let a = { sha: '', original: '', type: '' }
  let assets: Assets = {
    'main.ts': { ...a, module: name },
    [IMPORTS]: { ...a, imports: {}, graph: { './main.ts': [] } },
  }
  let put = p.env.BLOBS.put.bind(p.env.BLOBS)
  let kept = new Promise<void>((done) => {
    p.env.BLOBS.put = (async (...args: Parameters<typeof put>) => {
      let got = await put(...args)
      if (args[0].startsWith(PACKS)) setTimeout(done)
      return got
    }) as typeof put
  })
  let page = () => pagePack(p.env, ['main.ts'], assets)
  let now = () => packed(p.env, ['main.ts'], assets)
  return { jobs, kept, page, now }
}

test('a page loads its modules until its pack is kept, made once behind it', async () => {
  // The compiler answers once both pages have loaded, as one still packing.
  let { promise: loaded, resolve: answer } = Promise.withResolvers<void>()
  let { jobs, kept, page } = await packing('d'.repeat(64), async () => {
    await loaded
    return Response.json({
      entries: { 'main.ts': 'pack-0.js' },
      files: { 'pack-0.js': 'export {}' },
      links: { 'pack-0.js': [] },
    }, { headers: packer })
  })
  assertEquals([await page(), await page()], [null, null])
  answer()
  await kept
  let pack = await page()
  assertEquals(pack && 'entries' in pack && pack.entries, {
    'main.ts': 'pack-0.js',
  })
  assertEquals(jobs, [{
    roots: ['main.ts'],
    modules: { 'main.ts': 'export {}' },
    packages: {},
    imports: {},
  }])
})

test('a compiler older than the kernel keeps no record, and the page asks again', async () => {
  for (
    let answer of [
      () => new Response('the compiler knows no such job', { status: UNKNOWN }),
      // One that packs by the rules before.
      () =>
        new Response('main.ts imports a module it computes', { status: 422 }),
    ]
  ) {
    let { jobs, now } = await packing('f'.repeat(64), answer)
    assertEquals([await now(), await now()], [null, null])
    assertEquals(jobs.length, 2)
  }
})

test('modules the compiler will not pack are kept as refused, and never asked again', async () => {
  let { jobs, kept, page } = await packing(
    'e'.repeat(64),
    () =>
      new Response('main.ts imports a module it computes', {
        status: 422,
        headers: packer,
      }),
  )
  await page()
  await kept
  assertEquals(await page(), {
    refused: 'main.ts imports a module it computes',
  })
  assertEquals(jobs.length, 1)
})

test('a compiler job cut off or answered otherwise than sealed is asked again, and twice is unsent', async () => {
  let body = '{"worker":{"main":"worker.js","code":"export default {}"}}'
  let good = () => sealed(new Response(body, { status: 200 }))
  // The same length and the same seal, 3 bytes swapped: still JSON.
  let bad = async () => {
    let r = await good()
    return new Response(body.replace('{}"', '"{}'), { headers: r.headers })
  }
  let asking = (...answers: (() => Promise<Response>)[]) => {
    let asked: string[] = []
    let ESBUILD = {
      fetch: async (req: Request) => (
        asked.push(await req.text()), answers.shift()!()
      ),
    }
    return { asked, env: { ESBUILD } as unknown as Pick<Env, 'ESBUILD'> }
  }
  let once = asking(bad, good)
  let r = await job(once.env, '{"ask":{}}')
  assertEquals([await r.text(), once.asked], [body, [
    '{"ask":{}}',
    '{"ask":{}}',
  ]])
  assert((await good()).headers.has(DIGEST))
  let twice = asking(bad, bad, good)
  await assertRejects(() => job(twice.env, '{}'), Unsent, 'damaged twice')
  assertEquals(twice.asked.length, 2)
  let lost = () =>
    Promise.reject(
      Object.assign(new Error('Network connection lost.'), { retryable: true }),
    )
  let cut = asking(lost, good)
  assertEquals(await (await job(cut.env, '{}')).text(), body)
  assertEquals(cut.asked.length, 2)
  let cutTwice = asking(lost, lost, good)
  await assertRejects(() => job(cutTwice.env, '{}'), Unsent, 'cut off twice')
  assertEquals(cutTwice.asked.length, 2)
  // The compiler Worker has already sent this one to a second container.
  let stopped = asking(
    () => Promise.resolve(new Response('no container', { status: 503 })),
    good,
  )
  await assertRejects(() => job(stopped.env, '{}'), Unsent, 'yak-esbuild 503')
  assertEquals(stopped.asked.length, 1)
  let broke = asking(() => Promise.reject(new Error('boom')), good)
  await assertRejects(() => job(broke.env, '{}'), Error, 'boom')
  assertEquals(broke.asked.length, 1)
})

test("a hashed release serves each script's module at its own address, never an older bundle's", async () => {
  await using s = await scenario(compiles)
  await s.write({ 'index.html': PAGE, 'main.ts': 'let n: number = 1' })
  await s.tool('app_deploy')
  assertEquals((await s.served('main.ts')).body, '/* main.ts */')
  s.env.HASHED_MODULES_SPACES = 'ada'
  await s.write({
    'index.html': PAGE + '<script type="module" src="book.ts"></script>',
    'main.ts': 'let n: number = 2',
    'book.ts': 'let b: number = 3',
  })
  await s.tool('app_deploy')
  for (
    let [path, code] of [['main.ts', 'let n = 2'], ['book.ts', 'let b = 3']]
  ) {
    let entry = await s.served(path)
    assertEquals(entry.type, 'text/javascript; charset=utf-8')
    let at = /^export \* from "\.\/(.+)"\n/.exec(entry.body)
    assert(at, entry.body)
    assertStringIncludes(entry.body, 'export default own.default')
    assertEquals(await (await s.response(at[1])).text(), code)
    // A browser loading it there moves to the module, as a page's map does.
    let loaded = await s.response(path, {
      headers: { 'sec-fetch-dest': 'script' },
    })
    assertEquals(loaded.headers.get('location'), `/cookbook/${at[1]}`)
  }
})
