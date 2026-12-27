// The wrap pass against a stand-in for Cloudflare's account API: what it reads
// back, what it writes, and what it leaves alone; and the directory bringing
// it forward at each version of the Worker.
import { test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { assertEquals, assertRejects } from '@std/assert'
import { Unavailable } from '@yaks/cloudflare/api'
import { type AppAccount, ESM } from '@yaks/cloudflare/app-scripts'
import { shim, WRAP, wrapping } from './app-worker-shim.ts'
import { uploadLimits } from '@yaks/store/app-worker'
import { forward, ROW, WRAP_DAILY as DAILY } from '@yaks/directory/schedules'
import { parts, rewrap, stale } from './rewrap.ts'
import { effects } from './effects.ts'

let wait = () => Promise.resolve()

let env = { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'a-token' } as AppAccount

// Every stale script rewrapped in turn: the names of those that were.
let pass = async () => {
  let done: string[] = []
  for (let name of await stale(env, wait)) {
    if (await rewrap(env, name, wait)) done.push(name)
  }
  return done
}
let AT = '/client/v4/accounts/acct/workers/dispatch/namespaces/yak-apps/scripts'
let ENC = new TextEncoder()

// A multipart body the way the content door answers: parts named, no
// filenames, no types.
let multipart = (boundary: string, of: Record<string, Uint8Array>) => {
  let chunks: Uint8Array[] = []
  for (let [name, bytes] of Object.entries(of)) {
    chunks.push(ENC.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n`,
    ))
    chunks.push(bytes, ENC.encode('\r\n'))
  }
  chunks.push(ENC.encode(`--${boundary}--\r\n`))
  let out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0)
  return out
}

// Bytes no text decoding survives.
let WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 0xff, 0xfe, 13, 10, 45])
let OLD = `import app from "./src/app.js"
export * from "./src/app.js"

export default { fetch: (req, env, ctx) => app.fetch(req, env, ctx) }
`

// A script whose modules are null is one the content door fails each time;
// one with `failing` fails that many reads first.
type Script = {
  modules: Record<string, Uint8Array> | null
  tags: string[] | null
  settings?: Record<string, unknown> & {
    bindings: (Record<string, unknown> & { name: string })[]
  }
  content?: Response
  failing?: number
}

// The account API over `scripts`, recording every write it is sent.
let account = async <T>(
  scripts: Record<string, Script>,
  run: () => Promise<T>,
) => {
  let writes: { name: string; form: FormData }[] = []
  let answer = async (input: string, init: RequestInit): Promise<Response> => {
    let url = new URL(input)
    let ok = (result: unknown) =>
      Response.json({ success: true, errors: [], messages: [], result })
    if (url.pathname == AT) {
      let [tag] = (url.searchParams.get('tags') ?? '').split(':')
      return ok(
        Object.entries(scripts)
          .filter(([, s]) => !s.tags?.includes(tag))
          .map(([id, s]) => ({ id, tags: s.tags })),
      )
    }
    let [name, door] = url.pathname.slice(AT.length + 1).split('/')
    let script = scripts[name]
    if (!door && init.method == 'PUT') {
      let form = init.body as FormData
      let metadata = JSON.parse(await (form.get('metadata') as File).text())
      let bindings = metadata.bindings.map((
        b: { name: string; type: string },
      ) =>
        b.type == 'inherit'
          ? script.settings!.bindings.find((h) => h.name == b.name)
          : b
      )
      script.settings = { ...metadata, bindings }
      script.tags = metadata.tags
      writes.push({ name, form })
      return ok({})
    }
    if (door == 'settings') {
      script.settings ??= {
        bindings: [{ name: 'KERNEL', type: 'service', service: 'yak' }],
      }
      return ok(script.settings)
    }
    if (door == 'content') {
      if (!script.modules || script.failing && script.failing--) {
        return Response.json({
          success: false,
          errors: [{
            message: 'Internal authentication error: internal server error',
          }],
        }, { status: 500 })
      }
      if (script.content) return script.content
      let boundary = 'b0undary'
      return new Response(multipart(boundary, script.modules), {
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
      })
    }
    return ok(script.tags)
  }
  let was = globalThis.fetch
  globalThis.fetch =
    ((input: string, init: RequestInit = {}) =>
      answer(input, init)) as typeof fetch
  try {
    return { out: await run(), writes }
  } finally {
    globalThis.fetch = was
  }
}

let bytes = async (form: FormData, name: string) =>
  new Uint8Array(await (form.get(name) as File).arrayBuffer())

test('a wrapper says what it wraps, and an older one had no doors', () => {
  assertEquals(wrapping(shim('src/app.js', ['BOX'], 'AI', { 'a.json': ESM })), {
    main: 'src/app.js',
    tunneled: ['BOX'],
    ai: 'AI',
    typed: { 'a.json': ESM },
  })
  assertEquals(wrapping(OLD), {
    main: 'src/app.js',
    tunneled: [],
    ai: null,
    typed: null,
  })
  assertEquals(wrapping('export default {}'), null)
})

test('multipart parts come back byte for byte', () => {
  let body = multipart('xyz', {
    'a.js': ENC.encode('let a = 1'),
    'b.wasm': WASM,
  })
  let got = parts(body, 'xyz')
  assertEquals(got.map((p) => p.name), ['a.js', 'b.wasm'])
  assertEquals(got[1].bytes, WASM)
})

let staleScripts: Record<string, Script> = {
  jeff_recipes: {
    modules: {
      '__yak_entry.js': ENC.encode(OLD),
      'src/app.js': ENC.encode('export default {}'),
      'src/lib.wasm': WASM,
    },
    tags: null,
  },
}
staleScripts.jeff_recipes.content = new Response(
  multipart('b0undary', staleScripts.jeff_recipes.modules!),
  { headers: { 'content-type': 'multipart/form-data; boundary=b0undary' } },
)
let staleWrapper = shim('src/app.js', [], null)

test("a stale script gets this release's wrapper and keeps its own modules", async () => {
  let scripts = staleScripts
  let { out, writes } = await account(
    scripts,
    pass,
  )
  assertEquals(out, ['jeff_recipes'])
  let form = writes[0].form!
  let meta = JSON.parse(await (form.get('metadata') as File).text())
  assertEquals(meta, {
    main_module: '__yak_entry.js',
    bindings: [],
    keep_assets: true,
    limits: uploadLimits,
    tags: [WRAP],
    observability: {
      enabled: true,
      redact_query_string: true,
      logs: { enabled: false, invocation_logs: false },
      traces: { enabled: true, head_sampling_rate: 1, persist: true },
    },
  })
  assertEquals(
    await (form.get('__yak_entry.js') as File).text(),
    staleWrapper,
  )
  assertEquals(await bytes(form, 'src/lib.wasm'), WASM)
  assertEquals(await bytes(form, 'src/app.js'), ENC.encode('export default {}'))
  assertEquals((form.get('src/lib.wasm') as File).type, 'application/wasm')
  assertEquals(scripts.jeff_recipes.tags, [WRAP])
  assertEquals(scripts.jeff_recipes.settings!.bindings, [])
})

test('a compiled module goes back as the ES module it was sent as, though the content door names no type', async () => {
  let typed = { 'data.json': ESM }
  let scripts: Record<string, Script> = {
    church: {
      modules: {
        '__yak_entry.js': ENC.encode(shim('worker.ts', [], null, typed)),
        'worker.ts': ENC.encode('export default { fetch() {} }'),
        'data.json': ENC.encode('export default {}'),
        'lib.wasm': WASM,
      },
      tags: null,
    },
  }
  let { writes } = await account(scripts, pass)
  let types = (name: string) => (writes[0].form.get(name) as File).type
  assertEquals(
    ['worker.ts', 'data.json', 'lib.wasm'].map(types),
    [ESM, ESM, 'application/wasm'],
  )
  assertEquals(
    wrapping(await (writes[0].form.get('__yak_entry.js') as File).text())!
      .typed,
    typed,
  )
})

test('a value module under a wrapper that never recorded types goes back as the ES module it was sent as', async () => {
  let scripts: Record<string, Script> = {
    vale: {
      modules: {
        '__yak_entry.js': ENC.encode(OLD),
        'src/app.js': ENC.encode('export default {}'),
        'words.json': ENC.encode('export default {"$defs":{}}'),
        'raw.json': ENC.encode('{"$defs":{}}'),
        'note.txt': ENC.encode('export default "hi"'),
      },
      tags: null,
    },
  }
  let { writes } = await account(scripts, pass)
  let types = (name: string) => (writes[0].form.get(name) as File).type
  let values = { 'words.json': ESM, 'note.txt': ESM }
  assertEquals(
    ['words.json', 'raw.json', 'note.txt'].map(types),
    [ESM, 'application/octet-stream', ESM],
  )
  assertEquals(
    wrapping(await (writes[0].form.get('__yak_entry.js') as File).text())!
      .typed,
    values,
  )
})

test('rewrapping removes the kernel binding while retaining resources and secrets in the same upload', async () => {
  let bindings = [
    { name: 'KERNEL', type: 'service', service: 'yak' },
    { name: 'SECRET', type: 'secret_text' },
    { name: 'DATA', type: 'd1', id: 'database' },
    { name: 'BUCKET', type: 'r2_bucket', bucket_name: 'files' },
    {
      name: 'ROOM',
      type: 'durable_object_namespace',
      namespace_id: 'namespace',
    },
    { name: 'INDEX', type: 'vectorize', index_name: 'vectors' },
    { name: 'CONFIG', type: 'json', json: { enabled: true } },
    { name: 'OTHER', type: 'service', service: 'another-worker' },
  ]
  let settings = {
    compatibility_date: '2025-10-01',
    compatibility_flags: ['nodejs_compat'],
    limits: { cpu_ms: 50, subrequests: 50 },
    observability: { enabled: true },
    placement: { mode: 'smart' },
    cache_options: { enabled: true, cross_version_cache: true },
    usage_model: 'standard',
    tail_consumers: [{ service: 'logs' }],
    logpush: false,
  }
  let scripts: Record<string, Script> = {
    recipes: {
      modules: { '__yak_entry.js': ENC.encode(OLD), 'src/lib.wasm': WASM },
      tags: ['customer-tag', 'wrap-old'],
      settings: {
        ...settings,
        bindings,
        exports_reconciliation: { created: [] },
      },
    },
  }
  let { out, writes } = await account(
    scripts,
    pass,
  )
  assertEquals(out, ['recipes'])
  assertEquals(writes.length, 1)
  let form = writes[0].form!
  assertEquals(JSON.parse(await (form.get('metadata') as File).text()), {
    ...settings,
    observability: {
      ...settings.observability,
      redact_query_string: true,
      logs: { enabled: true, invocation_logs: true },
      traces: { enabled: true, head_sampling_rate: 1, persist: true },
    },
    bindings: bindings.slice(1).map(({ name }) => ({ name, type: 'inherit' })),
    keep_assets: true,
    main_module: '__yak_entry.js',
    // A script uploaded under an older limit takes the platform's current one.
    limits: uploadLimits,
    tags: ['customer-tag', WRAP],
  })
  assertEquals(scripts.recipes.settings!.bindings, bindings.slice(1))
  assertEquals(await bytes(form, 'src/lib.wasm'), WASM)
})

test('a pass after it finds nothing left to do', async () => {
  let scripts: Record<string, Script> = {
    jeff_recipes: {
      modules: { '__yak_entry.js': ENC.encode(OLD) },
      tags: [WRAP],
    },
  }
  let again = await account(scripts, pass)
  assertEquals(again.out, [])
  assertEquals(again.writes, [])
})

test('a script a deploy just uploaded is left alone', async () => {
  let scripts: Record<string, Script> = {
    jeff_recipes: {
      modules: { '__yak_entry.js': ENC.encode(OLD) },
      tags: null,
    },
  }
  // Listed stale, and a deploy lands before its content is read.
  let { out, writes } = await account(
    scripts,
    () =>
      meanwhile(
        1,
        () => scripts.jeff_recipes.tags = [WRAP],
        pass,
      ),
  )
  assertEquals(out, [])
  assertEquals(writes, [])
})

// `run`, with `then` done just before its `nth` call to the account API.
let meanwhile = async <T>(nth: number, then: () => unknown, run: () => T) => {
  let was = globalThis.fetch
  let calls = 0
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    if (calls++ == nth) then()
    return was(input, init)
  }) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = was
  }
}

test('a script Cloudflare cannot answer for fails as unavailable', async () => {
  let scripts = { broken: { modules: null, tags: null } }
  await account(
    scripts,
    () => assertRejects(() => rewrap(env, 'broken', wait), Unavailable),
  )
})

test('Cloudflare failing a read on its own side is asked again', async () => {
  let scripts: Record<string, Script> = {
    jeff_recipes: {
      modules: { '__yak_entry.js': ENC.encode(OLD) },
      tags: null,
      failing: 2,
    },
  }
  let { out } = await account(scripts, pass)
  assertEquals(out, ['jeff_recipes'])
})

test('the wrap wake owes a run for each stale script, and each rewraps its own', async () => {
  let old = { '__yak_entry.js': ENC.encode(OLD) }
  let scripts: Record<string, Script> = {
    a: { modules: old, tags: null },
    b: { modules: old, tags: [WRAP] },
    c: { modules: old, tags: null },
  }
  let { wrap_scripts } = effects(null, { scripts: env })
  let run = async (args?: Record<string, unknown>) => {
    let wrote: Bundle[] = []
    await wrap_scripts(
      {
        at: new Date().toISOString(),
        kind: 'changed',
        name: 'fired',
        entity: { eid: ROW },
        ...args ? { invocation: { args } } : {},
      },
      null as never,
      (bundles) => (wrote.push(...bundles), bundles),
    )
    return wrote.map(({ effect }) => effect as Comp)
  }
  let { out } = await account(scripts, () => run())
  assertEquals(
    out.map(({ handler, target, invocation }) => [handler, target, invocation]),
    ['a', 'c'].map((script) => ['wrap_scripts', ROW, { args: { script } }]),
  )
  let { writes } = await account(scripts, () => run({ script: 'c' }))
  assertEquals(writes.map(({ name }) => name), ['c'])
  assertEquals([scripts.a.tags, scripts.c.tags], [null, [WRAP]])
})

test('each version of the Worker brings the wrap pass forward, once', () => {
  let now = Date.parse('2026-10-14T12:00:00Z')
  let held = (at: string | null) => ({
    entity: { eid: ROW },
    wake: { every: DAILY, at },
  })
  // Wherever the daily left it, the release has it run now.
  assertEquals(forward(held('2031-01-01T05:10:00.000Z'), now), [{
    entity: { eid: ROW },
    wake: { at: '2026-10-14T12:00:00.000Z' },
  }])
  // A pass someone paused stays paused.
  assertEquals(forward(held(null), now), [])
  assertEquals(forward(undefined, now), [])
})
