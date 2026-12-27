import { lentStore } from '@yaks/platform/hosted-children'
import { recordingIn } from '@yaks/directory/directory-git'
import { meta } from './speaks.ts'
import { BROWSER_UA } from './report-testing.ts'
import { assertEquals, assertRejects } from '@std/assert'
import { cleanup, test, until } from '@yaks/testing'
import { directoryDerived } from '@yaks/directory/directory-derived'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { appStore, type Directory, storeName } from './directory.ts'
import { type Door, doorOf, type Namespace } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import { ran, workerBreak } from './dispatch.ts'
import { declared, owned } from './directory-fixture.ts'
import { declarationOf } from './declaration.ts'
import { driver } from '@yaks/durable-object'
import { slotsOf } from '@yaks/store/store-schema'
import { platform } from './deploy-probe.ts'
import { suggested } from './probe.ts'
import { operators } from './operator-service-probe.ts'
import { platform as hosted } from './directory-probe.ts'
import { recompileRelease } from '@yaks/release/app-rerelease'
import { releaseHost } from './release-host.ts'
import { call, type Ctx } from './tools.ts'
import { releaseNotice } from '@yaks/release/app-release'
import * as apps from './apps.ts'
import { r2Objects, r2RawObjects } from '@yaks/platform/bucket'
import { record, releaseOf } from '@yaks/release/release-record'
import { addressed, pins } from '@yaks/platform/versions'
import { decode, encode, META } from '@yaks/platform/release-index'
import { digest } from '@yaks/graph/sha256'
import type { Reload } from '@yaks/platform/versions'
import { staged } from '@yaks/release/release-files'
import { CallError } from '@yaks/tools'

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let installing = (secret: string) =>
  platform(secret, {}, {}, {
    storage: (vocab) => {
      let db = open(':memory:')
      let graph = storage(db, vocab, { derived: directoryDerived })
      graph.install()
      cleanup(db.close)
      return graph
    },
  })

let fixture = async (env: Env, dir: Directory) => {
  let ctx: Ctx = { env, dir, person: ADA }
  await call(ctx, 'space_new', { slug: 'ada', title: 'Ada' })
  await call(ctx, 'app_new', {
    space: 'ada',
    slug: 'recipes',
    title: 'R',
    blank: true,
  })
  let args = {
    space: 'ada',
    app: 'recipes',
    message: 'Release the recipe changes for this check.',
  }
  let write = (text: string) =>
    call(ctx, 'app_files', {
      ...args,
      path: 'index.html',
      content: `<h1>${text}</h1>`,
    })
  let history = async () => {
    let space = (await dir.space('ada'))!
    return dir.deploys((await dir.app(space, 'recipes'))!)
  }
  // Pin a kept history before selecting its pointer, using the same release
  // index and record as deployment. Rollback starts from those releases.
  let kept = async (
    version: number,
    text: string,
    reload?: Reload,
    extra: Record<string, string> = {},
  ) => {
    let space = (await dir.space('ada'))!
    let app = (await dir.app(space, 'recipes'))!
    let source = releaseOf(space, app)
    let stage = staged(r2Objects(env.BLOBS), {}, source)
    for (
      let [path, content] of Object.entries({
        'index.html': `<h1>${text}</h1>`,
        ...extra,
      })
    ) {
      let bytes = new TextEncoder().encode(content)
      await stage.files.put(`${source}/${path}`, bytes)
    }
    let { files } = await stage.finish()
    let next = { ...app, source }
    await declared(env, space, {
      ...next,
      version,
      declaration: String(version),
    })
    await record(
      dir,
      { person: ADA, role: 'owner' },
      next,
      version,
      files,
      '',
      {
        sourceWas: app.source,
        fenceWas: app.fence,
        reload,
        git: recordingIn(lentStore(env), () => meta(env)),
        message: `Publish the ${text} recipe fixture.`,
      },
    )
  }
  return { ctx, dir, args, write, history, kept }
}

test('a draft that disappears at the fenced read names the deploy that can proceed', async () => {
  await using scenario = platform('lost-draft')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'live')
  let draft = String((await f.write('discarded')).value?.draft)
  let replacement = (await call(f.ctx, 'app_files', {
    ...f.args,
    draft: 'new',
    path: 'index.html',
    content: '<h1>Replacement</h1>',
  })).value?.draft
  let during = {
    ...f.dir,
    draftAt: async (eid: string) => {
      await f.dir.stamp({ entities: [{ entity: { eid }, $delete: true }] })
      return f.dir.draftAt(eid)
    },
  }
  let refused = await assertRejects(
    () =>
      call({ ...f.ctx, dir: during }, 'app_deploy', {
        ...f.args,
        draft,
        reload: 'required',
      }),
    CallError,
    'The current draft',
  )
  assertEquals(refused.code, 'missing')
  let next = suggested(refused.message, 'app_deploy')
  assertEquals(next.draft, replacement)
  assertEquals(next.reload, 'required')
  let deployed = await call(f.ctx, 'app_deploy', next)
  assertEquals(deployed.value?.version, 2)
  assertEquals(deployed.value?.draft, replacement)
})

test('a conflicted file stays in its draft and leaves the serving release in place', async () => {
  await using scenario = platform('conflicted-draft')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'one')
  let before = await f.history()
  let file = { ...f.args, path: 'style.css' }
  let content = '<<<<<<< Buttons\nh1 { color: red }\n=======\n' +
    'h1 { color: blue }\n>>>>>>> Current release\n'
  await call(f.ctx, 'app_files', { ...file, content })
  await assertRejects(
    () => call(f.ctx, 'app_deploy', f.args),
    CallError,
    'style.css:1 has an unresolved Git merge',
  )
  assertEquals(await f.history(), before)
  let draft = await call(f.ctx, 'app_files', { ...file, op: 'read' })
  assertEquals(draft.value?.content, content)

  await call(f.ctx, 'app_files', { ...file, content: 'h1 { color: red }' })
  await call(f.ctx, 'app_deploy', f.args)
  assertEquals((await f.history()).map((v) => v.version), [2, 1])
})

test('rollback leaves a historical release with an unresolved merge inactive', async () => {
  await using scenario = platform('conflicted-rollback')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'one')
  await f.kept(2, 'two')
  let historical = (await f.history())[1]
  await f.dir.stamp({
    entities: [{
      entity: { eid: historical.eid },
      deploy: { script: 'historical-release' },
    }],
  })
  let before = await f.history()
  let indexKey = before[1].source! + META
  let raw = r2RawObjects(scenario.env.BLOBS)
  let index = decode(await raw.get(indexKey))
  let text = '<<<<<<< a\n<h1>one</h1>\n=======\n<h1>two</h1>\n>>>>>>> b\n'
  let sha = await digest(text)
  let key = addressed(sha)
  await raw.put(key, new TextEncoder().encode(text))
  await raw.put(
    indexKey,
    encode({ ...index, 'index.html': { key, sha, text } }),
  )

  await assertRejects(
    () => call(f.ctx, 'app_rollback', { ...f.args, version: 1 }),
    CallError,
    'index.html:1 has an unresolved Git merge',
  )
  assertEquals(await f.history(), before)
  assertEquals(
    (await f.dir.app((await f.dir.space('ada'))!, 'recipes'))!.version,
    2,
  )
})

test('deploy reload marks survive recording, and pointer notices follow the commit', async () => {
  await using scenario = platform('reload-secret')
  let { env } = scenario
  let store = env.STORE as unknown as Namespace
  let versions: number[] = []
  let committed: unknown[] = []
  let f: Awaited<ReturnType<typeof fixture>>
  let STORE: Namespace = {
    idFromName: (name) => store.idFromName(name),
    get: (id) => ({
      fetch: async (req) => {
        if (new URL(req.url).pathname == '/released') {
          let { version } = await req.clone().json()
          // Both the app pointer and deploy row must already be committed.
          let rows = await f.history()
          let space = (await f.dir.space('ada'))!
          committed.push([
            req.method,
            req.headers.get('x-yak-kernel'),
            rows[0]?.version,
            (await f.dir.app(space, 'recipes'))!.version,
          ])
          versions.push(version)
        }
        return store.get(id).fetch(req)
      },
    }),
  }
  f = await fixture({ ...env, STORE } as Env, scenario.dir)
  // The store hears a release after the answer, so each one is awaited.
  let heard = async (name: string, args: Record<string, unknown>) => {
    let n = versions.length
    await call(f.ctx, name, { ...f.args, ...args })
    await until(() => versions.length > n)
  }
  await f.write('one')
  await heard('app_deploy', {})
  await f.write('two')
  await heard('app_deploy', { reload: 'optional' })
  await f.write('three')
  await heard('app_deploy', { reload: 'required' })
  await heard('app_rollback', { version: 2 })
  assertEquals((await f.history()).map((v) => v.reload), [
    'required',
    null,
    null,
  ])
  assertEquals(
    committed,
    [[1, 1], [2, 2], [3, 3], [3, 2]].map((
      [newest, live],
    ) => ['POST', '1', newest, live]),
  )
  assertEquals(versions, [1, 2, 3, 2])
  await assertRejects(() =>
    call(f.ctx, 'app_deploy', {
      ...f.args,
      reload: 'never',
    })
  )
  assertEquals(versions, [1, 2, 3, 2])

  await f.write('failed')
  let blocked = new Proxy(f.dir, {
    get: (dir, key) => {
      if (key == 'stamp') {
        return (m: Parameters<Directory['stamp']>[0]) => {
          if (m.entities.some((e) => e.deploy)) {
            throw new Error('record refused')
          }
          return dir.stamp(m)
        }
      }
      return Reflect.get(dir, key)
    },
  }) as Directory
  await assertRejects(
    () => call({ ...f.ctx, dir: blocked }, 'app_deploy', f.args),
    Error,
    'record refused',
  )
  assertEquals(versions, [1, 2, 3, 2])
  assertEquals((await f.history())[0].version, 3)
})

test('an install releases with no draft, and one whose release fails keeps its files in a draft to deploy', async () => {
  await using scenario = installing('install-draft-secret')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'Soup')
  await call(f.ctx, 'app_publish', {
    ...f.args,
    name: 'draft-recipes',
    about: 'Recipes',
  })
  await owned(f.ctx, 'bo', 'Bo')
  let install = (as: string, dir = f.dir) =>
    call({ ...f.ctx, dir }, 'app_install', {
      space: 'bo',
      name: 'draft-recipes',
      as,
    })
  let copy = async (slug: string) => {
    f.dir.reread()
    let app = (await f.dir.app((await f.dir.space('bo'))!, slug))!
    return [app.version ?? 0, (await f.dir.drafts(app)).length]
  }
  await install('whole')
  assertEquals(await copy('whole'), [1, 0])

  let blocked = new Proxy(f.dir, {
    get: (dir, key) =>
      key == 'stamp'
        ? (...args: Parameters<Directory['stamp']>) => {
          if (args[0].entities.some((e) => e.deploy)) {
            throw new Error('record refused')
          }
          return dir.stamp(...args)
        }
        : Reflect.get(dir, key),
  }) as Directory
  await assertRejects(() => install('cut', blocked), Error, 'record refused')
  assertEquals(await copy('cut'), [0, 1])
  let cut = { space: 'bo', app: 'cut' }
  await call(f.ctx, 'app_deploy', { ...cut, message: 'Finish the copy.' })
  assertEquals(await copy('cut'), [1, 0])
  let page = await call(f.ctx, 'app_files', {
    ...cut,
    op: 'read',
    path: 'index.html',
  })
  assertEquals(page.text.includes('<h1>Soup</h1>'), true)
})

for (let mode of ['network', 'non-ok']) {
  let history = await (async () => {
    await using scenario = platform('reload-secret')
    let store = scenario.env.STORE as unknown as Namespace
    let notices = 0
    let STORE: Namespace = {
      idFromName: (name) => store.idFromName(name),
      get: (id) => ({
        fetch: (req) => {
          if (new URL(req.url).pathname == '/released') {
            notices++
            if (mode == 'network') throw new Error('offline')
            return Promise.resolve(new Response('unavailable', { status: 500 }))
          }
          return store.get(id).fetch(req)
        },
      }),
    }
    let f = await fixture({ ...scenario.env, STORE } as Env, scenario.dir)
    await f.write('one')
    await call(f.ctx, 'app_deploy', { ...f.args, reload: 'required' })
    // Retryable notices can finish several sends before the waiter resumes.
    await until(() => notices >= 1)
    return (await f.history()).map((v) => [v.version, v.reload])
  })()
  test(`a ${mode} release notice cannot fail a committed deploy`, () => {
    assertEquals(history, [[1, 'required']])
  })
}

test('even a throwing release-notice reporter cannot fail the release', async () => {
  let reported = 0
  let store = Object.assign(() => Promise.reject(new Error('offline')), {
    consume: () => Promise.reject(new Error('offline')),
  }) as Door
  await releaseNotice(store, 7, {}, () => {
    reported++
    throw new Error('the tracker unavailable')
  })
  assertEquals(reported, 1)
})

test('a release notice reaches the store after a timeout', async () => {
  let asked: { version: number }[] = []
  let reports: unknown[] = []
  let waits: number[] = []
  let store = doorOf(async (request) => {
    asked.push(await request.json())
    return asked.length == 1
      ? new Response(null, { status: 504 })
      : Response.json({ version: 7 })
  })
  await releaseNotice(
    store,
    7,
    {},
    (error) => void reports.push(error),
    (ms) => Promise.resolve(void waits.push(ms)),
  )
  assertEquals(asked, [{ version: 7 }, { version: 7 }])
  assertEquals(waits.length, 1)
  assertEquals(reports, [])
})

// Capture every intermediate update before later releases move its pointer.
let crossed = await (async () => {
  await using scenario = installing('reload-secret')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, '1', 'required')
  let deploy = (n: number, reload?: Reload) => f.kept(n, String(n), reload)
  let publish = () =>
    call(f.ctx, 'app_publish', {
      ...f.args,
      name: 'reload-recipes',
      about: 'Recipes',
    })
  await publish()
  await owned(f.ctx, 'bo', 'Bo')
  await call(f.ctx, 'app_install', { space: 'bo', name: 'reload-recipes' })
  let installed = async () => {
    let space = (await f.dir.space('bo'))!
    return f.dir.deploys((await f.dir.app(space, 'recipes'))!)
  }
  let update = () => call(f.ctx, 'app_update', { space: 'bo', app: 'recipes' })
  await deploy(2)
  await publish()
  await update()
  let optional = (await installed())[0].reload
  await deploy(3, 'required')
  await deploy(4, 'optional')
  await publish()
  await deploy(5, 'required') // not offered: outside the crossed interval
  await update()
  let required = (await installed())[0].reload
  // Remove only the intermediate mark: neither the old pin nor unoffered v5
  // can supply required when the installed pin crosses the same interval again.
  let source = await f.history()
  await f.dir.apply({
    entities: [
      {
        entity: { eid: source.find((v) => v.version == 3)!.eid },
        deploy: { reload: null },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  let space = (await f.dir.space('bo'))!
  let app = (await f.dir.app(space, 'recipes'))!
  await f.dir.apply({
    entities: [
      { entity: { eid: app.eid }, installed: { version: 2 } },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  let copy = { space: 'bo', app: 'recipes' }
  let remove = async () => {
    await call(f.ctx, 'app_files', {
      ...copy,
      path: 'vocab.json',
      content: '{}',
    })
    await call(f.ctx, 'app_deploy', {
      ...copy,
      message: 'Release the copy’s changes.',
    })
  }
  await remove()
  await update()
  let unmarked = (await installed())[0].reload
  return { optional, required, unmarked }
})()

test('updates carry every crossed required source mark but exclude the installed and later releases', () => {
  assertEquals(crossed.optional, null)
  assertEquals(crossed.required, 'required')
  assertEquals(crossed.unmarked, null)
})

let restored = await (async () => {
  await using scenario = hosted('restore-words', { BUILDER: operators })
  let f = await fixture(scenario.env, scenario.dir)
  // The source accepted this vocabulary before the platform reserved cost.
  // Seed its stored declaration; every release below keeps its own bytes.
  let words = JSON.stringify({
    $defs: { cost: { properties: { euros: { type: 'number' } } } },
  })
  let home = (await f.dir.space('ada'))!
  let original = (await f.dir.app(home, 'recipes'))!
  let name = storeName(home, original)
  scenario.object(name)
  let { storage } = scenario.states.get(name)!
  slotsOf(() => driver(storage)).write('vocab', words)
  scenario.evict(name)
  let blobs = r2Objects(scenario.env.BLOBS)
  let files: Record<string, string> = {}
  for (
    let [path, text] of Object.entries({
      'index.html': '<h1>1</h1>',
      'vocab.json': words,
    })
  ) {
    let bytes = new TextEncoder().encode(text)
    files[path] = await digest(bytes)
    await pins(blobs).put(files[path], bytes)
    await blobs.put(`ada/recipes/${path}`, bytes)
  }
  await f.dir.apply({
    entities: [
      { entity: { eid: original.eid }, app: { version: 1 } },
      {
        entity: { eid: crypto.randomUUID() },
        deploy: {
          app: original.eid,
          version: 1,
          files: JSON.stringify(files),
          worker: '',
          reload: 'required',
        },
      },
    ],
  })
  await declared(scenario.env, home, (await f.dir.app(home, 'recipes'))!, {
    vocab: JSON.parse(words),
    tools: {},
  })
  await call(f.ctx, 'app_publish', {
    ...f.args,
    name: 'restore-recipes',
    about: 'Recipes',
  })
  await owned(f.ctx, 'bo', 'Bo')
  await call(f.ctx, 'app_install', { space: 'bo', name: 'restore-recipes' })
  let space = (await f.dir.space('bo'))!
  let installed = async () =>
    f.dir.deploys((await f.dir.app(space, 'recipes'))!)
  let copy = { space: 'bo', app: 'recipes' }
  let remove = async () => {
    await call(f.ctx, 'app_files', {
      ...copy,
      path: 'vocab.json',
      content: '{}',
    })
    await call(f.ctx, 'app_deploy', {
      ...copy,
      message: 'Release the copy’s changes.',
    })
  }
  // Removing an empty word and restoring the kept release must admit that
  // release's declaration again, without changing any version or file.
  let before = await installed()
  await remove()
  await call(f.ctx, 'app_rollback', { ...copy, version: 1 })
  let after = (await installed()).slice(1)
  let restoredWords = (await call(f.ctx, 'app_files', {
    ...copy,
    op: 'read',
    path: 'vocab.json',
  })).text
  let store = appStore(
    scenario.env.STORE,
    space,
    (await f.dir.app(space, 'recipes'))!,
  )
  let by = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
  let wrote = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: crypto.randomUUID() },
      cost: { euros: 12 },
    }]),
  }, by)
  let write = { status: wrote.status, body: await wrote.text() }
  let read = await store('/query?q=.cost.euros=12', {}, by)
  let cost = (await read.json())[0].cost
  return { before, after, restoredWords, words, write, cost }
})()

test('a release made again where it stands lists as released again, not a move', async () => {
  await using scenario = platform('released-again')
  let f = await fixture(scenario.env, scenario.dir)
  await f.write('one')
  await call(f.ctx, 'app_deploy', f.args)
  let space = (await f.dir.space('ada'))!
  await recompileRelease(
    releaseHost(f.ctx),
    space,
    (await f.dir.app(space, 'recipes'))!,
  )
  let list = (await call(f.ctx, 'app_versions', f.args)).text
  assertEquals(list.includes('- v1 released again '), true)
  assertEquals(list.includes('moved v1 → v1'), false)
  assertEquals(list.includes('moved undeployed → v1'), true)
})

test('a release made again while its app goes to the trash reads the serving words', async () => {
  await using scenario = platform('remade-into-trash')
  let f = await fixture(scenario.env, scenario.dir)
  await f.write('one')
  await call(f.ctx, 'app_deploy', f.args)
  let space = (await f.dir.space('ada'))!
  let app = (await f.dir.app(space, 'recipes'))!
  // The trash lands once the remake has found the app serving.
  let trashed = { at: new Date().toISOString(), by: ADA }
  let dir: Directory = {
    ...f.dir,
    apps: async (s) =>
      (await f.dir.apps(s)).map((a) =>
        a.eid == app.eid ? { ...a, trashed } : a
      ),
  }
  await recompileRelease(releaseHost({ ...f.ctx, dir }), space, app)
  assertEquals((await f.dir.app(space, 'recipes'))!.version, 1)
})

// A release telling the store the same words names the serving declaration,
// which is kept under each release's own source (declaration.ts `name`).
test('releases that carry the same words each keep a readable declaration', async () => {
  await using scenario = platform('carried-words')
  let f = await fixture(scenario.env, scenario.dir)
  for (let text of ['one', 'two', 'three']) {
    await f.write(text)
    await call(f.ctx, 'app_deploy', f.args)
  }
  let space = (await f.dir.space('ada'))!
  let app = (await f.dir.app(space, 'recipes'))!
  assertEquals(app.version, 3)
  assertEquals((await declarationOf(scenario.env, space, app)).tools, {})
})

// A sample made before a remake names the declaration it was made at, and its
// visitors are served the source the remake made.
test('a version made again still answers to the declaration name it had', async () => {
  await using scenario = platform('remade-name')
  let f = await fixture(scenario.env, scenario.dir)
  await f.write('one')
  await call(f.ctx, 'app_deploy', f.args)
  let space = (await f.dir.space('ada'))!
  let before = (await f.dir.app(space, 'recipes'))!
  await recompileRelease(releaseHost(f.ctx), space, before)
  let after = (await f.dir.app(space, 'recipes'))!
  assertEquals(after.source == before.source, false)
  assertEquals(after.declaration == before.declaration, false)
  assertEquals(
    await declarationOf(scenario.env, space, {
      ...after,
      declaration: before.declaration,
    }),
    await declarationOf(scenario.env, space, after),
  )
})

test('rollback admits a kept declaration again without changing its version or files', () => {
  assertEquals(restored.after, restored.before)
  assertEquals(restored.restoredWords, restored.words)
  assertEquals(restored.write.status, 200, restored.write.body)
  assertEquals(restored.cost, { euros: 12 })
})

// Each module load owns its two kept releases. Only pointer changes, reports
// and the next release belong to the rollback case's measured work.
let rollback = await (async () => {
  let scenario = platform('rollback-secret')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'one')
  await f.kept(2, 'two', undefined, { 'main.js': "import './missing.js'" })
  let before = await f.history()
  await scenario.settled()
  return { scenario, f, before }
})()

test('a broken release stays live until someone rolls it back, rollback selects kept bytes, then deploy allocates above history', async () => {
  await using scenario = rollback.scenario
  let { f, before } = rollback
  // v2's page loads a file v2 does not have. Its report is a break for an
  // agent to decide on; nothing puts v1 back by itself (M-37965).
  let res = await apps.fetch(
    new Request('https://ada.yaks.app/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA },
      body: JSON.stringify({
        version: 2,
        page: 'https://ada.yaks.app/recipes/',
        url: 'https://ada.yaks.app/recipes/missing.js',
        message: 'failed to load script https://ada.yaks.app/recipes/main.js',
      }),
    }),
    scenario.env,
  )
  assertEquals(res.status, 204)
  await res.body?.cancel()
  let space = (await f.dir.space('ada'))!
  let live = async () => (await f.dir.app(space, 'recipes'))!.version
  assertEquals(await live(), 2)
  await call(f.ctx, 'app_rollback', f.args)
  assertEquals(await live(), 1)
  await call(f.ctx, 'app_rollback', { ...f.args, version: 2 })
  await call(f.ctx, 'app_rollback', f.args)
  assertEquals(await f.history(), before)
  assertEquals(await live(), 1)
  let list = (await call(f.ctx, 'app_versions', f.args)).text
  assertEquals(list.includes('v1 (live)'), true)
  assertEquals(list.includes('moved v2 → v1'), true)
  assertEquals(list.includes('by you'), true)
  assertEquals(list.includes('[object Object]'), false)
  await call(f.ctx, 'app_rollback', { ...f.args, version: 2 })
  assertEquals(await f.history(), before)
  await call(f.ctx, 'app_rollback', { ...f.args, version: 1 })
  await f.write('three')
  await call(f.ctx, 'app_deploy', f.args)
  assertEquals((await f.history()).map((v) => v.version), [3, 2, 1])
  assertEquals((await f.history()).slice(1), before)
  // Releasing again does not close what broke: someone has to say it is fixed.
  let open = (await call(f.ctx, 'app_errors', f.args)).text
  assertEquals(open.includes('failed to load script'), true, open)
  // The preceding live version was v1, even though v2 is the prior deploy.
  await call(f.ctx, 'app_rollback', f.args)
  assertEquals(await live(), 1)
})

test('worker errors after rollback and an in-flight pointer move name the routed bytes', async () => {
  await using scenario = platform('rollback-errors')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'one')
  await f.kept(2, 'two')
  await call(f.ctx, 'app_rollback', { ...f.args, version: 1 })
  let space = (await f.dir.space('ada'))!
  let app = (await f.dir.app(space, 'recipes'))!
  let env: Env = {
    ...scenario.env,
    DISPATCH: {
      get: () => ({
        fetch: async () => {
          await call(f.ctx, 'app_rollback', { ...f.args, version: 2 })
          return new Response('version one failed', { status: 500 })
        },
      }),
    },
  }
  let visitor = new Request('https://ada.yaks.app/recipes/')
  await workerBreak(
    scenario.env,
    space,
    { ...app, version: 2 },
    visitor,
    new Error('version two failed'),
  )
  await call(f.ctx, 'app_rollback', { ...f.args, version: 1 })
  let current = (await call(f.ctx, 'app_errors', f.args)).text
  assertEquals(current.includes('v2'), true, current)
  assertEquals(current.includes('version two failed'), true, current)
  await workerBreak(
    scenario.env,
    space,
    app,
    visitor,
    new Error('version one failed'),
  )
  current = (await call(f.ctx, 'app_errors', f.args)).text
  assertEquals(current.includes('v1'), true, current)
  await call(f.ctx, 'app_errors', { ...f.args, seen: ['all'] })
  // The stand-in namespace above is the release's worker; these releases have
  // no server source, so the app is told it built one.
  let worked = { ...app, worker: 'worker-1' }
  await ran(env, space, worked, new Request('https://ada.yaks.app/recipes/'), {
    person: ADA,
    role: 'owner',
  })
  let errors = (await call(f.ctx, 'app_errors', { ...f.args })).text
  assertEquals(errors.includes('v1'), true, errors)
  assertEquals(errors.includes('v2'), false, errors)
})

let legacyRollback = await (async () => {
  await using scenario = platform('rollback-legacy')
  let f = await fixture(scenario.env, scenario.dir)
  await f.kept(1, 'one')
  await f.kept(2, 'two')
  let all = await f.history()
  await f.dir.stamp({
    entities: [{
      entity: { eid: all[1].eid },
      deploy: { source: null, script: null },
    }],
  })
  let before = await f.history()
  await call(f.ctx, 'app_rollback', { ...f.args, version: 1 })
  let first = await f.history()
  await call(f.ctx, 'app_rollback', { ...f.args, version: 2 })
  let second = await f.history()
  await f.write('three')
  await call(f.ctx, 'app_deploy', f.args)
  let third = (await f.history()).slice(1)
  return { before, first, second, third }
})()

test('legacy source-less rollback keeps deploy rows unchanged and remains undoable', () => {
  assertEquals(legacyRollback.first, legacyRollback.before)
  assertEquals(legacyRollback.second, legacyRollback.before)
  assertEquals(legacyRollback.third, legacyRollback.before)
})
