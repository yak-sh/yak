import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { retiredName } from '@yaks/platform/app-migrations'
import { carried } from '@yaks/platform/app-worker-modules'
import {
  drop,
  dropSecret,
  secrets,
  setSecret,
} from '@yaks/cloudflare/app-scripts'
import { upload } from '@yaks/platform/app-worker-upload'
import type { Env } from './env.ts'

let env = { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'test-token' } as Env
let modules = [{
  name: 'worker.js',
  bytes: new TextEncoder().encode('export default { fetch() {} }'),
}]
let history = [
  { tag: 'v1', new_sqlite_classes: ['Room'] },
  { tag: 'v2', renamed_classes: [{ from: 'Room', to: 'Hall' }] },
]

test('staging app workers and their secrets stay in their own namespace', async () => {
  let was = globalThis.fetch
  let methods: string[] = []
  let staged = {
    ...env,
    DISPATCH_NAMESPACE: 'yak-apps-staging',
    WORKER_NAME: 'yak-staging',
  }
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let req = new Request(input as string, init)
    let path = new URL(req.url).pathname
    assertEquals(
      path.split('/scripts/')[0],
      '/client/v4/accounts/acct/workers/dispatch/namespaces/yak-apps-staging',
    )
    methods.push(req.method)
    if (req.method == 'GET' && !path.endsWith('/secrets')) {
      return new Response(null, { status: 404 })
    }
    if (req.method == 'PUT' && !path.endsWith('/secrets')) {
      let body = await req.formData()
      let sent = JSON.parse(await (body.get('metadata') as File).text())
      assertEquals(sent.bindings, [])
    }
    return Response.json({ success: true, result: [] })
  }) as typeof fetch
  try {
    await upload(staged, 'app.abc123', modules)
    await setSecret(staged, 'app.abc123', 'TOKEN', 'value')
    await secrets(staged, 'app.abc123')
    await dropSecret(staged, 'app.abc123', 'TOKEN')
    await drop(staged, 'app.abc123')
    assertEquals(methods, ['GET', 'PUT', 'PUT', 'GET', 'DELETE', 'DELETE'])
  } finally {
    globalThis.fetch = was
  }
})

test('a release binds to the existing Durable Object in its dispatch namespace', async () => {
  let was = globalThis.fetch
  let owner = 'app_abc123'
  let uploads: {
    method: string
    path: string
    bindings: unknown
    migrations?: unknown
  }[] = []
  let config = {
    durable_objects: { bindings: [{ name: 'WORLD', class_name: 'Room' }] },
    migrations: history,
  }
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let req = new Request(input as string, init)
    let body = init?.body as FormData | undefined
    let sent = body && JSON.parse(await (body.get('metadata') as File).text())
    uploads.push({
      method: req.method,
      path: new URL(req.url).pathname,
      bindings: sent?.bindings,
      migrations: sent?.migrations,
    })
    return Response.json({ success: true, result: { version_id: 'release' } })
  }) as typeof fetch
  try {
    for (let dispatch of [undefined, 'yak-apps-staging']) {
      let result = await upload(
        { ...env, DISPATCH_NAMESPACE: dispatch },
        'release',
        modules,
        config,
        [],
        owner,
      )
      assertEquals(result.worker, 'release')
    }
  } finally {
    globalThis.fetch = was
  }
  assertEquals(
    uploads,
    ['yak-apps', 'yak-apps-staging'].map((dispatch) => ({
      method: 'PUT',
      path:
        `/client/v4/accounts/acct/workers/dispatch/namespaces/${dispatch}/scripts/release`,
      bindings: [{
        type: 'durable_object_namespace',
        name: 'WORLD',
        class_name: 'Room',
        script_name: owner,
        dispatch_namespace: dispatch,
      }],
      migrations: undefined,
    })),
  )
})

test('uploads retain old namespaces while allowing the same class name again', async () => {
  let was = globalThis.fetch
  let saved = retiredName('v2', 'Room')
  let current = 'v1'
  let retained: string[] = []
  let sent: Record<string, unknown>[] = []
  globalThis.fetch = (async (_input: string | Request, init?: RequestInit) => {
    if (init?.method == 'GET') {
      return Response.json({
        success: true,
        result: {
          script: {
            migration_tag: current,
            named_handlers: retained.map((name) => ({
              name,
              handlers: ['class'],
            })),
          },
        },
      })
    }
    let form = init!.body as FormData
    let metadata = JSON.parse(await (form.get('metadata') as File).text())
    sent.push(metadata)
    let wrapper = await (form.get('__yak_entry.js') as File).text()
    assertStringIncludes(wrapper, `export class ${saved}`)
    current = metadata.migrations?.new_tag ?? current
    retained = [saved]
    return Response.json({
      success: true,
      result: { version_id: 'new-release' },
    })
  }) as typeof fetch
  try {
    let retired = await upload(env, 'app', modules, {
      migrations: [
        { tag: 'v1', new_sqlite_classes: ['Room'] },
        { tag: 'v2', deleted_classes: ['Room'] },
        { tag: 'v3', new_sqlite_classes: ['Room'] },
      ],
    })
    assertEquals(retired.retired, [{ from: 'Room', to: saved }])
    assertEquals(sent[0].migrations, {
      old_tag: 'v1',
      new_tag: 'v3',
      steps: [
        { renamed_classes: [{ from: 'Room', to: saved }] },
        { new_sqlite_classes: ['Room'] },
      ],
    })
    // Removing migration history and the original code never drops the held class.
    await upload(env, 'app', modules)
    assertEquals(sent[1].migrations, undefined)
  } finally {
    globalThis.fetch = was
  }
})

// The current tag comes from the dispatch script, not from a locally assumed
// deploy. That matters after retries and after restoring an older file set.
test('upload sends only migrations after the dispatch script tag', async () => {
  for (let current of ['', 'v1', 'v2', 'unknown']) {
    let was = globalThis.fetch
    let methods: string[] = []
    let sent: Record<string, unknown> = {}
    globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
      let req = new Request(input as string, init)
      methods.push(req.method)
      assertEquals(
        new URL(req.url).pathname,
        '/client/v4/accounts/acct/workers/dispatch/namespaces/yak-apps/scripts/app_abc123',
      )
      if (req.method == 'GET') {
        return current
          ? Response.json({
            success: true,
            result: { script: { migration_tag: current } },
          })
          : new Response(null, { status: 404 })
      }
      let body = await req.formData()
      sent = JSON.parse(await (body.get('metadata') as File).text())
      assertEquals((body.get('__yak_entry.js') as File).name, '__yak_entry.js')
      return Response.json({ success: true, result: { version_id: 'release' } })
    }) as typeof fetch
    try {
      let run = () =>
        upload(env, 'app.abc123', [{ ...modules[0], name: 'custom.js' }], {
          main: 'custom.js',
          migrations: history,
        })
      if (current == 'unknown') {
        await assertRejects(run, Error, 'keep previously applied tags')
        assertEquals(methods, ['GET'])
      } else {
        assertEquals((await run()).worker, 'release')
        assertEquals(methods, ['GET', 'PUT'])
        assertEquals(
          sent.migrations,
          current == 'v2' ? undefined : {
            ...(current ? { old_tag: current } : {}),
            new_tag: 'v2',
            steps: history.slice(current ? 1 : 0).map((
              { tag: _tag, ...step },
            ) => step),
          },
        )
        assertEquals(sent.keep_bindings, ['secret_text'])
      }
    } finally {
      globalThis.fetch = was
    }
  }
})

test('upload refuses a module that would replace the wrapper', async () => {
  await assertRejects(
    () =>
      upload(env, 'app.abc123', [
        ...modules,
        { ...modules[0], name: '__yak_entry.js' },
      ]),
    Error,
    'distinct module names',
  )
})

test('only permanent deletion removes a script owning Durable Objects', async () => {
  let was = globalThis.fetch
  let forced: (string | null)[] = []
  globalThis.fetch = ((input: string | Request, init?: RequestInit) => {
    let req = new Request(input as string, init)
    assertEquals(req.method, 'DELETE')
    forced.push(new URL(req.url).searchParams.get('force'))
    return Promise.resolve(Response.json({ success: true, result: {} }))
  }) as typeof fetch
  try {
    await drop(env, 'app.abc123')
    await drop(env, 'app.abc123', true)
    assertEquals(forced, [null, 'true'])
  } finally {
    globalThis.fetch = was
  }
})

test('reserved imports refuse before provisioning can start', async () => {
  for (let reserved of ['__yak_entry.js', 'metadata']) {
    await assertRejects(
      () =>
        carried(
          (path) =>
            Promise.resolve(
              path == 'dist/server.js'
                ? new TextEncoder().encode(`import '../${reserved}'`)
                : null,
            ),
          'dist/server.js',
        ),
      Error,
      'reserved for the platform upload',
    )
  }
})
