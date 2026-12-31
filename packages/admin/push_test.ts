// A push through a platform that keeps apps in memory: after it, the app holds
// exactly the directory's files and has been released once.
import { equal, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { CallError, REFUSAL_CODE } from '@yaks/tools/errors'
import {
  type Ask,
  type Carried,
  type File,
  fileOf,
  push,
  type PushProgress,
  read,
  ReleaseSourceMoved,
  sentTexts,
  versions,
} from './push.ts'
import type { Making } from './make.ts'

type Args = Record<string, unknown> & { files?: File[] }

// yaks.app's app_new, app_files and app_deploy, over apps held in memory,
// answering as the connector does: words for a person, with `more` after them
// (the unseen block), and the answer as data on the bundle that carries them.
let platform = (
  apps: Record<string, Map<string, File>> = {},
  more = '',
  valuesAfter = 0,
  running = 0,
) => {
  let deployed: string[] = []
  let writes: string[][] = []
  let released = new Map(
    Object.entries(apps).map(([app, files]) => [app, new Map(files)]),
  )
  let lists = 0
  let versions = new Map(Object.keys(apps).map((app) => [app, 1]))
  let bases: unknown[] = []
  let past = new Map<string, string[]>()
  let made: Args[] = []
  let ok = (text: string, value?: Record<string, unknown>) => ({
    content: [{ type: 'text', text: text + more }],
    structuredContent: {
      result: [{
        entity: { eid: '$said' },
        content: { body: text + more },
        ...value ? { output: { value } } : {},
      }],
    },
  })
  let no = (text: string) => ({ ...ok(text), isError: true })
  let ask: Ask = async (_method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    let app = String(a.app ?? a.slug)
    let files = apps[app]
    if (name == 'app_new') {
      made.push(a)
      return ok(`${apps[app] = new Map()}`)
    }
    if (!files && name == 'app_files' && a.op == 'list' && a.allow_missing) {
      return ok(`No app at ${app}.`, { missing: true })
    }
    if (!files) return no(`no app ${app}`)
    if (name == 'app_deploy') {
      bases.push(a.base)
      if (running-- > 0) {
        return ok('app_deploy is still running', {
          running: true,
          asked: '2026-11-06T00:00:00.000Z',
        })
      }
      let version = versions.get(app) ?? 0
      if (typeof a.base == 'number' && a.base < version && !a.confirm) {
        return ok('stale base: confirm to deploy', {
          deployed: false,
          base: a.base,
          version,
          removed: [],
          replaced: [],
        })
      }
      deployed.push(app)
      released.set(app, new Map(files))
      versions.set(app, ++version)
      return ok('done', { deployed: true, version })
    } else if (a.op == 'list') {
      let paths = [...files.keys()]
      let live = released.get(app)
      return ok(
        paths.join('\n'),
        ++lists > valuesAfter
          ? {
            files: await Promise.all(paths.map(async (path) => ({
              path,
              sha: await hash(files.get(path)!),
            }))),
            version: versions.get(app) ?? 0,
            unreleased: !live || paths.length != live.size ||
              (await Promise.all(paths.map(async (path) =>
                live.has(path) &&
                (files.get(path) == live.get(path) ||
                  await hash(files.get(path)!) == await hash(live.get(path)!))
              ))).includes(false),
          }
          : valuesAfter == Infinity
          ? undefined
          : {
            files: paths.map((path) => ({ path })),
          },
      )
    } else if (a.op == 'read' && a.encoding == 'base64') {
      let f = files.get(String(a.path))
      if (!f) return no(`no file ${a.path}`)
      let base64 = 'base64' in f ? f.base64 : btoa(f.content)
      return ok('bytes', { base64, offset: a.offset, next_offset: null })
    } else if (a.op == 'read') {
      let f = files.get(String(a.path))
      if (!f) return no(`no file ${a.path}`)
      // Bytes that are not text are named by their sha, with no content.
      if (!('content' in f)) return ok('not text', { sha: await hash(f) })
      return ok(f.content, {
        version: versions.get(app) ?? 0,
        sha: await hash(f),
        content: f.content,
      })
    } else if (a.op == 'history') {
      let f = files.get(String(a.path))
      return ok('history', {
        now: f ? await hash(f) : null,
        replaced: (past.get(`${app}/${a.path}`) ?? []).map((sha) => ({ sha })),
      })
    } else if (a.op == 'delete') {
      if (!files.delete(String(a.path))) {
        return no(`no file ${a.path}`)
      }
    } else if (a.files) {
      writes.push(a.files.map((f) => f.path))
      for (let f of a.files) {
        let was = files.get(f.path)
        let key = `${app}/${f.path}`
        if (was) past.set(key, [await hash(was), ...past.get(key) ?? []])
        files.set(f.path, f)
      }
    }
    return ok('done')
  }
  let held = (app: string) => [...apps[app].keys()].sort()
  return { ask, held, deployed, writes, bases, made, lists: () => lists }
}

// A carried file's text, or its base64 when it is not UTF-8.
let textOf = (f: Carried) => 'content' in f ? f.content : f.base64

let examples = new Map<string, File>()
let file = (path: string): File => {
  let saved = examples.get(path)
  if (!saved) examples.set(path, saved = { path, content: path })
  return saved
}
let held = (...paths: string[]) => new Map(paths.map((p) => [p, file(p)]))
// The platform keeps a file's address with its immutable bytes.
let hashes = new WeakMap<File, Promise<string>>()
let hash = (f: File): Promise<string> => {
  let saved = hashes.get(f)
  if (saved) return saved
  let result = digest(f)
  hashes.set(f, result)
  return result
}
let digest = async (f: File) => {
  let bytes = 'content' in f
    ? new TextEncoder().encode(f.content)
    : Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
}

test('a push sends the version it read and remembers its deployed version', async () => {
  let p = platform({ mail: held('index.html') })
  let seen: number[] = []
  await push(p.ask, [file('new.js')], { app: 'mail' }, {
    remember: (version: number) => {
      seen.push(version)
    },
  })
  assertEquals(p.bases, [1])
  assertEquals(seen, [1, 2])
})

test('a push releases the draft it listed even with no new writes', async () => {
  let draft = crypto.randomUUID()
  let p = platform({ mail: held('index.html') })
  let ask: Ask = async (method, params) => {
    let { name, arguments: args } = params as { name: string; arguments: Args }
    if (name == 'app_deploy') assertEquals(args.draft, draft)
    let out = await p.ask(method, params)
    if (args.op == 'list') {
      let { output } = (out as {
        structuredContent: { result: { output: { value: Args } }[] }
      }).structuredContent.result[0]
      Object.assign(output.value, { draft, unreleased: true })
    }
    return out
  }
  await push(ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.deployed, ['mail'])
})

test('a push releases the draft its first write opened', async () => {
  let draft = crypto.randomUUID()
  let p = platform({ mail: held('old.js') })
  let ask: Ask = async (method, params) => {
    let { name, arguments: args } = params as { name: string; arguments: Args }
    if (args.op == 'delete' || name == 'app_deploy') {
      assertEquals(args.draft, draft)
    }
    let out = await p.ask(method, params)
    if (args.files) {
      let [row] = (out as {
        structuredContent: { result: { output?: { value: Args } }[] }
      }).structuredContent.result
      row.output = { value: { draft } }
    }
    return out
  }
  await push(ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.held('mail'), ['index.html'])
  assertEquals(p.deployed, ['mail'])
})

test('a release still running is asked for again until it says how it ended', async () => {
  let p = platform({ mail: held('index.html') }, '', 0, 2)
  let seen: number[] = []
  let notes: unknown[] = []
  let message = 'Show archived mail.\n\nPeople asked to find old threads.'
  let ask: Ask = (method, params) => {
    let { name, arguments: args } = params as { name: string; arguments: Args }
    if (name == 'app_deploy') notes.push(args.message)
    return p.ask(method, params)
  }
  await push(ask, [file('new.js')], { app: 'mail' }, {
    message,
    remember: (version: number) => {
      seen.push(version)
    },
  })
  assertEquals(p.bases, [1, 1, 1])
  assertEquals(notes, [message, message, message])
  assertEquals(p.deployed, ['mail'])
  assertEquals(seen, [1, 2])
})

test('a push waits for the release handle without making another deploy call', async () => {
  let p = platform({ mail: held('old.js') })
  let handle = 'pending release'
  let calls: string[] = []
  let args: unknown
  let ask: Ask = (method, params) => {
    let call = params as { name: string; arguments: Args }
    if (call.name == 'app_deploy') {
      assertEquals(calls, [])
      calls.push(call.name)
      args = params
      return Promise.resolve({
        structuredContent: {
          result: [{
            output: { value: { running: true, result_handle: handle } },
          }],
        },
      })
    }
    if (call.name == 'result_wait') {
      calls.push(call.name)
      assertEquals(call.arguments, { result_handle: handle })
      return p.ask(method, args)
    }
    return p.ask(method, params)
  }
  await push(ask, [file('index.html')], { app: 'mail' })
  assertEquals(calls, ['app_deploy', 'result_wait'])
  assertEquals(p.deployed, ['mail'])
})

test('a stale push keeps its base through a fresh list and explicit confirmation', async () => {
  let p = platform({ mail: held('index.html') })
  await push(p.ask, [file('index.html'), file('new.js')], { app: 'mail' })
  let seen: number[] = []
  let opts = {
    base: 1,
    remember: (version: number) => {
      seen.push(version)
    },
  }
  let said = await push(
    p.ask,
    [file('index.html')],
    { app: 'mail' },
    opts,
  )
  assertEquals(p.deployed.length, 1)
  assertEquals(p.bases, [1, 1])
  assertEquals(seen, [])
  assert(said.at(-1)?.includes('confirm'))
  await push(p.ask, [file('index.html')], { app: 'mail' }, {
    ...opts,
    confirm: true,
  })
  assertEquals(p.bases, [1, 1, 1])
  assertEquals(p.deployed.length, 2)
  assertEquals(seen, [3])
})

// The catch-up's release of main: a version made since its base (a copy edit
// saved on the page) is deployed over from live, and a rollback still holds.
test('a push from the source deploys from live over a base behind it, and holds a rollback', async () => {
  let p = platform({ mail: held('index.html') })
  await push(p.ask, [file('index.html'), file('new.js')], { app: 'mail' })
  let seen: number[] = []
  let opts = {
    base: 1,
    review: false,
    remember: (version: number) => void seen.push(version),
  }
  let said = await push(p.ask, [file('index.html')], { app: 'mail' }, opts)
  assertEquals([p.bases, p.deployed.length, seen], [[1, 2], 2, [2, 3]])
  assert(!said.some((line) => line.includes('confirm')))
  said = await push(p.ask, [file('new.js')], { app: 'mail' }, {
    ...opts,
    base: 9,
  })
  assertEquals([p.deployed.length, seen], [2, [2, 3]])
  assert(said.at(-1)?.includes('--confirm'))
})

test('a push from the source pushes again when another release goes live while it writes', async () => {
  let p = platform({ mail: held('index.html') })
  let raced = false
  let ask: Ask = async (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    if (name == 'app_deploy' && !raced) {
      raced = true
      await p.ask(method, { name, arguments: { ...a, confirm: true } })
    }
    return await p.ask(method, params)
  }
  let said = await push(ask, [file('new.js')], { app: 'mail' }, {
    review: false,
  })
  assertEquals(said, [
    'live moved to v2 during this release; pushed again',
    'no files changed',
  ])
})

test('automatic retry reloads main after a newer release wins the first deploy', async () => {
  let older = file('index.html'), newer = file('new.js')
  let p = platform({ mail: held('before.js') })
  let main = older
  let loaded: File[] = []
  let saved: string[] = []
  let raced = false
  let ask: Ask = async (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    if (name == 'app_files' && a.op == 'discard') {
      saved.push(String(a.draft))
      return {}
    }
    if (name == 'app_deploy' && !raced) {
      raced = true
      main = newer
      await push(p.ask, [main], { app: 'mail' })
    }
    let out = await p.ask(method, params) as {
      structuredContent: { result: { output?: { value: object } }[] }
    }
    if (
      name == 'app_files' && a.draft == 'new' && (a.files || a.op == 'delete')
    ) {
      out.structuredContent.result[0].output = { value: { draft: 'first' } }
    }
    return out
  }
  let said = await push(
    ask,
    () => {
      loaded.push(main)
      return Promise.resolve({ files: [main] })
    },
    { app: 'mail' },
    { review: false },
  )
  equal(loaded, [older, newer])
  equal(saved, ['first'])
  equal(p.held('mail'), ['new.js'])
  equal(p.deployed, ['mail'])
  equal(said.at(-1), 'no files changed')
})

test('automatic push reads main again when its tree changes during upload', async () => {
  let older = file('older.js'), newer = file('newer.js')
  let p = platform({ mail: held('before.js') })
  let main = older
  let draft = 0
  let asked: unknown[] = []
  let ask: Ask = async (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    if (name == 'app_files' && a.op == 'discard') return {}
    if (name == 'app_deploy') asked.push(a.message)
    let out = await p.ask(method, params) as {
      structuredContent: { result: { output?: { value: object } }[] }
    }
    if (
      name == 'app_files' && a.draft == 'new' && (a.files || a.op == 'delete')
    ) {
      out.structuredContent.result[0].output = {
        value: { draft: `draft-${++draft}` },
      }
      main = newer
    }
    return out
  }
  await push(
    ask,
    () => {
      let chosen = main
      return Promise.resolve({
        files: [chosen],
        message: chosen.path,
        check: () => {
          if (main != chosen) throw new ReleaseSourceMoved('main moved')
          return Promise.resolve()
        },
      })
    },
    { app: 'mail' },
    { review: false },
  )
  equal(asked, ['newer.js'])
  equal(p.held('mail'), ['newer.js'])
})

test('a base past live writes nothing until confirmed, then pushes from live', async () => {
  let p = platform({ mail: held('index.html') })
  let seen: number[] = []
  let opts = {
    base: 2,
    remember: (version: number) => {
      seen.push(version)
    },
  }
  let said = await push(p.ask, [file('new.js')], { app: 'mail' }, opts)
  assert(said.at(-1)?.includes('--confirm'))
  assertEquals([p.writes, p.deployed, p.held('mail'), seen], [
    [],
    [],
    ['index.html'],
    [],
  ])
  await push(p.ask, [file('new.js')], { app: 'mail' }, {
    ...opts,
    confirm: true,
  })
  assertEquals([p.bases, p.held('mail'), seen], [[1], ['new.js'], [1, 2]])
})

// Persistence happens through the same boundary the CLI uses, prepared once
// so assertions measure the behavior rather than filesystem scheduling.
let remembered = await (async () => {
  let dir = await Deno.makeTempDir()
  try {
    let p = platform({ mail: held('index.html') })
    let files = [file('index.html')]
    let to = { app: 'mail' }
    await push(p.ask, files, to, await versions(dir, 'checkout-a/account/mail'))
    await push(p.ask, files, to, await versions(dir, 'checkout-b/account/mail'))
    await push(
      p.ask,
      [...files, file('new.js')],
      to,
      await versions(dir, 'checkout-a/account/mail'),
    )
    let old = await versions(dir, 'checkout-b/account/mail')
    let latest = await versions(dir, 'checkout-a/account/mail')
    await push(p.ask, files, to, old)
    let declined = (await versions(dir, 'checkout-b/account/mail')).base
    await push(p.ask, files, to, {
      ...await versions(dir, 'checkout-b/account/mail'),
      confirm: true,
    })
    return {
      latest: latest.base,
      old: old.base,
      declined,
      confirmed: (await versions(dir, 'checkout-b/account/mail')).base,
      other: (await versions(dir, 'checkout-b/other-account/mail')).base,
      bases: p.bases,
    }
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})()

test('checkout versions survive reopening and stay separate by target', () => {
  assertEquals(remembered, {
    latest: 2,
    old: 1,
    declined: 1,
    confirmed: 3,
    other: undefined,
    bases: [1, 1, 1],
  })
})

test('a push leaves the app holding exactly the directory, released once', async () => {
  let p = platform({ mail: held('index.html', 'old.js') })
  let said = await push(p.ask, [file('index.html'), file('new.js')], {
    app: 'mail',
  })
  assertEquals(p.held('mail'), ['index.html', 'new.js'])
  assertEquals(p.deployed, ['mail'])
  assertEquals(p.writes, [['new.js']])
  assertEquals(said[0], 'wrote 1 file, deleted old.js')
})

test('a push leaves out the tests only the repository can run, and deletes one sent before', async () => {
  let ours = {
    path: 'a_test.ts',
    content: "import { test } from '@yaks/testing'",
  }
  let outside = { path: 'b_test.ts', content: "import { b } from '../x/b.ts'" }
  let app = { path: 'c_test.ts', content: "import { c } from './c.ts'" }
  let p = platform({ mail: new Map([['a_test.ts', ours]]) })
  await push(p.ask, [ours, outside, app, file('c.ts')], { app: 'mail' })
  assertEquals(p.held('mail'), ['c.ts', 'c_test.ts'])
})

test('a repository test changed on the platform is merged into git, not sent back', async () => {
  let head = "import { test } from '@yaks/testing'\n"
  let r = await fixed(
    { 'a_test.ts': head + 'fixed\n' },
    { 'a.ts': ['a\n'], 'a_test.ts': [head + 'old\n'] },
    { 'a.ts': 'a\n', 'a_test.ts': head + 'old\n' },
  )
  assertEquals(r.wrote, [{ path: 'a_test.ts', content: head + 'fixed\n' }])
  assertEquals(r.held, ['a.ts'])
})

test('a release adds what its on-release.ts makes from its files and the pictures it holds', async () => {
  let shop = new Map([[
    'cover.png',
    fileOf('cover.png', new Uint8Array([1, 2])),
  ]])
  let p = platform({ shop })
  let ran: unknown[] = []
  let make: Making = async (module, files, have) => {
    ran.push([module, files.map((f) => f.path)])
    return [{
      path: 'shot.png',
      bytes: new Uint8Array([...await have('cover.png'), ...await have('a')]),
    }]
  }
  await push(p.ask, [file('a'), file('make.ts'), file('on-release.ts')], {
    app: 'shop',
  }, { make })
  assertEquals(ran, [['on-release.ts', ['a', 'make.ts', 'on-release.ts']]])
  assertEquals(p.held('shop'), ['a', 'cover.png', 'make.ts', 'shot.png'])
  assertEquals(
    shop.get('shot.png'),
    fileOf('shot.png', new Uint8Array([1, 2, 97])),
  )
  await push(p.ask, [file('a'), file('make.ts')], { app: 'shop' }, { make })
  assertEquals(ran.length, 1)
})

test('a new app is made with the title and access the push names', async () => {
  let p = platform()
  await push(p.ask, [file('index.html')], {
    app: 'desk',
    space: 'jeff',
    title: 'Stream Desk',
    access: 'private',
  })
  assertEquals(p.made, [{
    slug: 'desk',
    title: 'Stream Desk',
    space: 'jeff',
    access: 'private',
    blank: true,
  }])
  assertEquals(p.held('desk'), ['index.html'])
})

test('a changed file is written and an unchanged file is left alone', async () => {
  let p = platform({ mail: held('index.html', 'icon.png') })
  let files = [
    { path: 'index.html', content: 'new page' },
    file('icon.png'),
  ]
  let said = await push(p.ask, files, { app: 'mail' })
  assertEquals(p.writes, [['index.html']])
  assertEquals(p.deployed, ['mail'])
  assertEquals(said[0], 'wrote 1 file')
})

test('a release carries the live seed forward and deletes other missing files', async () => {
  let p = platform({ demo: held('index.html', 'seed.json', 'old.js') })
  await push(p.ask, [file('index.html'), file('new.js')], { app: 'demo' }, {
    keep: ['seed.json'],
  })
  assertEquals(p.held('demo'), ['index.html', 'new.js', 'seed.json'])
  assertEquals(p.deployed, ['demo'])
})

test('a released app with the same bytes causes no write or deploy', async () => {
  let p = platform({
    mail: new Map([
      ['index.html', { path: 'index.html', content: 'é' }],
      ['icon.png', { path: 'icon.png', base64: 'iVD/' }],
    ]),
  })
  let files = [
    { path: 'index.html', content: 'é' },
    { path: 'icon.png', base64: 'iVD/' },
  ]
  assertEquals(await push(p.ask, files, { app: 'mail' }), ['no files changed'])
  assertEquals(p.writes, [])
  assertEquals(p.deployed, [])
})

test('the lock the compile wrote stays while its package.json is pushed', async () => {
  let p = platform({
    mail: held('package.json', 'package-lock.json', 'site/package-lock.json'),
  })
  assertEquals(await push(p.ask, [file('package.json')], { app: 'mail' }), [
    'wrote 0 files, deleted site/package-lock.json',
    'done',
  ])
  assertEquals(await push(p.ask, [file('package.json')], { app: 'mail' }), [
    'no files changed',
  ])
  assertEquals(p.held('mail'), ['package-lock.json', 'package.json'])
  assertEquals(p.deployed, ['mail'])
})

let retryPlatform = platform({ mail: held('index.html') })
let retryFiles = [file('index.html'), file('new.js')]
let lostDeploy: Ask = (method, params) => {
  let { name } = params as { name: string }
  if (name == 'app_deploy') throw new Error('transport lost before deploy')
  return retryPlatform.ask(method, params)
}
let failedDeploy: unknown
try {
  await push(lostDeploy, retryFiles, { app: 'mail' })
} catch (error) {
  failedDeploy = error
}

test('a retry releases files written before the deploy failed', async () => {
  let p = retryPlatform
  let files = retryFiles
  assert(failedDeploy instanceof Error)
  assertEquals(p.writes, [['new.js']])
  assertEquals(p.deployed, [])
  assertEquals(await push(p.ask, files, { app: 'mail' }), [
    'wrote 0 files',
    'done',
  ])
  assertEquals(p.writes, [['new.js']])
  assertEquals(p.deployed, ['mail'])
})

test('a large directory fits bounded calls before deletion and deploy', async () => {
  let p = platform({ mail: held('old.js') })
  let files = Array.from({ length: 40 }, (_, i) => ({
    path: `part-${i}.js`,
    content: 'x'.repeat(12_000),
  }))
  let calls: string[] = []
  let ask: Ask = (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    let op = a.files ? 'write' : String(a.op ?? name)
    if (a.files) {
      if (a.files.length > 20 || JSON.stringify(params).length > 270_000) {
        throw new Error('app_files call too large')
      }
    }
    calls.push(op)
    return p.ask(method, params)
  }
  let progress: PushProgress[] = []
  await push(ask, files, { app: 'mail' }, {
    progress: (event) => progress.push(event),
  })
  assertEquals(p.held('mail'), files.map((f) => f.path).sort())
  assertEquals(p.deployed, ['mail'])
  assertEquals(calls.at(-2), 'delete')
  assertEquals(calls.at(-1), 'app_deploy')
  let uploaded = progress.filter((p) =>
    p.phase == 'upload' && p.state == 'done'
  )
  assertEquals(uploaded.at(-1), {
    phase: 'upload',
    state: 'done',
    done: files.length,
    total: files.length,
    batch: 8,
  })
  assertEquals(uploaded.length > 1, true)
})

test('progress marks each remote operation before it waits and after it answers', async () => {
  let p = platform({ mail: held('old.js') })
  let events: PushProgress[] = []
  let ask: Ask = (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    let phase = name == 'app_deploy'
      ? 'deploy'
      : a.op == 'list'
      ? 'list'
      : a.op == 'delete'
      ? 'delete'
      : 'upload'
    assertEquals(events.at(-1)?.phase, phase)
    assertEquals(events.at(-1)?.state, 'start')
    return p.ask(method, params)
  }
  await push(ask, [file('new.js')], { app: 'mail' }, {
    progress: (event) => events.push(event),
  })
  assertEquals(events.map((e) => `${e.phase}:${e.state}`), [
    'list:start',
    'list:done',
    'hash:start',
    'hash:done',
    'upload:start',
    'upload:done',
    'delete:start',
    'delete:done',
    'deploy:start',
    'deploy:done',
  ])
})

test('large files are split by request size', async () => {
  let p = platform({ mail: held() })
  let files = Array.from({ length: 3 }, (_, i) => ({
    path: `large-${i}.js`,
    content: 'x'.repeat(140_000),
  }))
  let calls = 0
  let ask: Ask = (method, params) => {
    let { arguments: a } = params as { arguments: Args }
    if (a.files) {
      calls++
      if (JSON.stringify(params).length > 200_000) {
        throw new Error('app_files call too large')
      }
    }
    return p.ask(method, params)
  }
  await push(ask, files, { app: 'mail' })
  assertEquals(p.held('mail'), files.map((f) => f.path))
  assertEquals(p.deployed, ['mail'])
  assertEquals(calls > 1, true)
})

test('an interrupted push can be run again before deletion or deploy', async () => {
  let p = platform({ mail: held('old.js') })
  let files = Array.from({ length: 40 }, (_, i) => file(`part-${i}.js`))
  let writes = 0
  let ask: Ask = async (method, params) => {
    let { name, arguments: a } = params as { name: string; arguments: Args }
    let answer = await p.ask(method, params)
    if (name == 'app_files' && a.files && ++writes == 2) {
      throw new Error('transport lost after write')
    }
    return answer
  }
  await assertRejects(
    () => push(ask, files, { app: 'mail' }),
    Error,
    'transport lost after write',
  )
  assertEquals(p.held('mail').includes('old.js'), true)
  assertEquals(p.deployed, [])
  await push(p.ask, files, { app: 'mail' })
  assertEquals(p.held('mail'), files.map((f) => f.path).sort())
  assertEquals(p.deployed, ['mail'])
})

test('push surfaces a file list refusal without attempting to create an app', async () => {
  let calls: unknown[] = []
  let ask: Ask = (_method, params) => {
    calls.push(params)
    return Promise.resolve({
      isError: true,
      _meta: { [REFUSAL_CODE]: 'Refused' },
      content: [{
        type: 'text',
        text: 'Query page exceeds the Store read budget.',
      }],
    })
  }
  let error = await assertRejects(
    () => push(ask, [file('index.html')], { app: 'vale' }),
    CallError,
    'Query page exceeds the Store read budget',
  )
  equal(error.code, 'Refused')
  equal(calls, [{
    name: 'app_files',
    arguments: { app: 'vale', op: 'list', allow_missing: true },
  }])
})

test('a list whose words carry more than the files still yields the files', async () => {
  let p = platform(
    { mail: held('index.html', 'old.js') },
    '\n\n## unseen errors\n- 2026-09-26 page /mail/ — boom is not a function',
  )
  let said = await push(p.ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.held('mail'), ['index.html'])
  assertEquals(said[0], 'wrote 0 files, deleted old.js')
})

test('a push waits for a deploying server to answer file hashes', async () => {
  let p = platform({ mail: held('index.html', 'old.js') }, '', 1)
  let said = await push(
    p.ask,
    [file('index.html')],
    { app: 'mail' },
    { wait: 100, poll: 0 },
  )
  assertEquals(p.lists(), 2)
  assertEquals(p.held('mail'), ['index.html'])
  assertEquals(p.deployed, ['mail'])
  assertEquals(said[0], 'wrote 0 files, deleted old.js')
})

test('a server that keeps answering no list data changes nothing', async () => {
  let p = platform({ mail: held('index.html', 'old.js') }, '', Infinity)
  await assertRejects(
    () =>
      push(
        p.ask,
        [file('index.html')],
        { app: 'mail' },
        { wait: 0, poll: 0 },
      ),
    Error,
    'app_files answered no file hashes or version after 0s',
  )
  assertEquals(p.lists(), 1)
  assertEquals(p.held('mail'), ['index.html', 'old.js'])
  assertEquals(p.deployed, [])
})

test('malformed list data is a defect immediately', async () => {
  let calls = 0
  let ask: Ask = () => {
    calls++
    return Promise.resolve({
      content: [{ type: 'text', text: 'index.html' }],
      structuredContent: {
        result: [{ output: { value: { files: ['index.html'] } } }],
      },
    })
  }
  await assertRejects(
    () =>
      push(
        ask,
        [file('index.html')],
        { app: 'mail' },
        { wait: 100, poll: 0 },
      ),
    Error,
    'app_files answered malformed file data',
  )
  assertEquals(calls, 1)
})

test('a first push accepts an empty app lookup and creates the app', async () => {
  let p = platform()
  await push(p.ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.held('mail'), ['index.html'])
  assertEquals(p.deployed, ['mail'])
})

test('a first push can still create an app on an older connector', async () => {
  let p = platform()
  let ask: Ask = (method, params) => {
    let { name } = params as { name: string }
    if (name != 'app_files' || p.made.length) return p.ask(method, params)
    return Promise.resolve({
      isError: true,
      _meta: { [REFUSAL_CODE]: 'missing' },
      content: [{
        type: 'text',
        text: 'App not found in the selected space.\nno app mail in checks.',
      }],
    })
  }
  await push(ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.held('mail'), ['index.html'])
  assertEquals(p.deployed, ['mail'])
})

test('an empty directory pushes nothing', async () => {
  let p = platform()
  await assertRejects(() => push(p.ask, [], { app: 'mail' }))
  assertEquals(p.deployed, [])
})

// The directory is input to the reader, built once before reading it.
let dir = await Deno.makeTempDir()
await Deno.mkdir(`${dir}/js`)
await Deno.writeTextFile(`${dir}/index.html`, '<p>hi')
await Deno.writeTextFile(`${dir}/js/app.js`, 'let a = 1')
await Deno.writeFile(`${dir}/icon.png`, new Uint8Array([0x89, 0x50, 0xff]))
await Deno.writeTextFile(`${dir}/.DS_Store`, 'x')
await Deno.symlink('js/app.js', `${dir}/linked.js`)
await Deno.symlink('js', `${dir}/api`)
await Deno.symlink('../deno.shared.json', `${dir}/deno.json`)
let directoryFiles = await read(dir)
await Deno.symlink('../gone.css', `${dir}/gone.css`)
let brokenLink = await read(dir).catch((e) => e)
await Deno.remove(dir, { recursive: true })
test('a directory reads as text, bytes that are not UTF-8 as base64, linked files as theirs, and no dotfiles or linked directories', () => {
  assertEquals(directoryFiles, [
    { path: 'icon.png', base64: 'iVD/' },
    { path: 'index.html', content: '<p>hi' },
    { path: 'js/app.js', content: 'let a = 1' },
    { path: 'linked.js', content: 'let a = 1' },
  ])
})

test('a link to a missing file is refused by name, unless it is the settings a push leaves out', () => {
  assert(brokenLink instanceof CallError)
  assert(brokenLink.message.includes('gone.css'))
})

test('fileOf keeps UTF-8 as text', () => {
  assertEquals(fileOf('a.txt', new TextEncoder().encode('é')), {
    path: 'a.txt',
    content: 'é',
  })
  assertEquals(fileOf('bom.txt', new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), {
    path: 'bom.txt',
    content: '\ufeffa',
  })
})

test('pictures, PDFs, fonts and sounds are released; a checkout without one keeps the held copy', async () => {
  let p = platform({
    mail: held('index.html', 'stamp.png', 'printable.pdf', 'old.js'),
  })
  let said = await push(
    p.ask,
    ['index.html', 'icon.png', 'fonts/serif.woff2'].map(file),
    { app: 'mail' },
  )
  assertEquals(p.held('mail'), [
    'fonts/serif.woff2',
    'icon.png',
    'index.html',
    'printable.pdf',
    'stamp.png',
  ])
  assertEquals(p.writes, [['icon.png', 'fonts/serif.woff2']])
  assertEquals(said[0], 'wrote 2 files, deleted old.js')
})

test('a checkout without the icon deletes it', async () => {
  let p = platform({ mail: held('index.html', 'icon.png') })
  await push(p.ask, [file('index.html')], { app: 'mail' })
  assertEquals(p.held('mail'), ['index.html'])
})

// The app's copy as the checkout's git, the page and the push each leave it.
let text = (snippets: Record<string, string>) =>
  JSON.stringify(snippets, null, 2) + '\n'
let copy = (snippets: Record<string, string>): File => ({
  path: 'copy.json',
  content: text(snippets),
})
let pushed = { title: 'Mail', send: 'Send', hint: 'Write here' }
let copied = async (
  page: Record<string, string>,
  ours: Record<string, string>,
  earlier: Record<string, string>[] = [pushed],
) => {
  let p = platform({ mail: new Map([['copy.json', copy(pushed)]]) })
  // Save on the page: copy.json written over what the last push left.
  await p.ask('tools/call', {
    name: 'app_files',
    arguments: { app: 'mail', files: [copy(page)] },
  })
  let wrote: string[] = []
  let said = await push(p.ask, [copy(ours)], { app: 'mail' }, {
    checkout: {
      earlier: async function* () {
        for (let e of earlier) yield text(e)
      },
      write: (files) => Promise.resolve(void wrote.push(...files.map(textOf))),
    },
  })
  let live = (await p.ask('tools/call', {
    name: 'app_files',
    arguments: { app: 'mail', op: 'read', path: 'copy.json' },
  })) as { content: { text: string }[] }
  return {
    live: JSON.parse(live.content[0].text),
    wrote: wrote.map((text) => JSON.parse(text)),
    kept: said.some((line) => line.includes('change made on the platform')),
  }
}

test('a push keeps copy edited on the page, and writes it into the checkout', async () => {
  let merged = { title: 'Mail', send: 'Send it', hint: 'Type here', cc: 'Cc' }
  assertEquals(
    await copied(
      { ...pushed, send: 'Send it' },
      { ...pushed, hint: 'Type here', cc: 'Cc' },
    ),
    { live: merged, wrote: [merged], kept: true },
  )
})

test('a push takes the page’s text over the checkout’s for a key both changed', async () => {
  let page = { ...pushed, send: 'Send it' }
  assertEquals(await copied(page, { ...pushed, send: 'Post' }), {
    live: page,
    wrote: [page],
    kept: true,
  })
})

test('a push with no version in common with the app takes every page key', async () => {
  let page = { ...pushed, send: 'Send it' }
  assertEquals(await copied(page, { ...pushed, title: 'Post' }, []), {
    live: page,
    wrote: [page],
    kept: true,
  })
})

test('a push of copy the page never touched sends the checkout’s as it is', async () => {
  let ours = { ...pushed, title: 'Post' }
  assertEquals(await copied(pushed, ours), {
    live: ours,
    wrote: [],
    kept: false,
  })
})

// A git-backed app its Operator fixed on the platform: git's texts of each
// file, newest first, and the app as the Operator's release left it.
let fixed = async (
  live: Record<string, string>,
  git: Record<string, string[]>,
  ours: Record<string, string>,
  compile?: (files: Map<string, File>) => void,
  committed?: (files: Carried[]) => Carried[],
  carriedBefore: File[] = [],
) => {
  let app = new Map<string, File>(
    Object.keys(git).map((path) => [path, { path, content: git[path][0] }]),
  )
  let p = platform({ app })
  let ask: Ask = (method, params) => {
    if ((params as { name: string }).name == 'app_deploy') compile?.(app)
    return p.ask(method, params)
  }
  // The Operator's fix: its files written over what the last push left.
  await p.ask('tools/call', {
    name: 'app_files',
    arguments: {
      app: 'app',
      files: Object.entries(live).map(([path, content]) => ({ path, content })),
    },
  })
  let wrote: Carried[] = []
  let said = await push(
    ask,
    Object.entries(ours).map(([path, content]) => ({ path, content })),
    { app: 'app' },
    {
      checkout: {
        earlier: async function* (path) {
          for (let f of carriedBefore) {
            if (f.path == path) yield { sha: await hash(f) }
          }
          yield* git[path] ?? []
        },
        write: (files) => {
          wrote.push(...files.map(({ from: _, ...f }) => f))
          return Promise.resolve(committed?.(files))
        },
      },
    },
  )
  let read = async (path: string) =>
    ((await p.ask('tools/call', {
      name: 'app_files',
      arguments: { app: 'app', op: 'read', path },
    })) as { content: { text: string }[] }).content[0].text
  return { said, wrote, read, held: p.held('app'), deployed: p.deployed }
}

test('a release from git keeps a fix made on the platform, merged with git’s change, and hands it to git', async () => {
  let r = await fixed(
    { 'lulu.ts': 'auth = basic\n\nquote\n' },
    { 'lulu.ts': ['auth = form\n\nquote\n'] },
    { 'lulu.ts': 'auth = form\n\nquote twice\n' },
  )
  assertEquals(await r.read('lulu.ts'), 'auth = basic\n\nquote twice\n')
  assertEquals(r.wrote, [{
    path: 'lulu.ts',
    content: 'auth = basic\n\nquote twice\n',
  }])
  assert(
    r.said.includes(
      'lulu.ts: kept the change made on the platform, in git too',
    ),
  )
})

test('a release keeps a file added on the platform', async () => {
  let r = await fixed(
    { 'auth.ts': 'basic\n' },
    { 'app.ts': ['app\n'] },
    { 'app.ts': 'app\n' },
  )
  assertEquals(r.held, ['app.ts', 'auth.ts'])
  assertEquals(r.wrote, [{ path: 'auth.ts', content: 'basic\n' }])
})

test('a release serves the committed bytes of a platform change', async () => {
  let r = await fixed(
    { 'app.ts': 'let version=2\n', 'pitch.ts': 'let pitch=440\n' },
    { 'app.ts': ['let version = 1\n'] },
    { 'app.ts': 'let version = 1\n' },
    undefined,
    (files) =>
      files.map((f) =>
        'content' in f ? { ...f, content: f.content.replace('=', ' = ') } : f
      ),
  )
  assertEquals(await r.read('app.ts'), 'let version = 2\n')
  assertEquals(await r.read('pitch.ts'), 'let pitch = 440\n')
})

test('a release resumes after Git committed the platform change and publication stopped', async () => {
  let live = { path: 'pitch.ts', content: 'let pitch=440\n' }
  let formatted = 'let pitch = 440\n'
  let r = await fixed(
    { 'pitch.ts': live.content },
    { 'pitch.ts': [formatted] },
    { 'pitch.ts': formatted },
    undefined,
    undefined,
    [live],
  )
  assertEquals(r.wrote, [])
  assertEquals(await r.read('pitch.ts'), formatted)
})

test('a release over a text git had replaces it and hands git nothing', async () => {
  let r = await fixed(
    { 'app.ts': 'older\n' },
    { 'app.ts': ['old\n', 'older\n'] },
    { 'app.ts': 'new\n' },
  )
  assertEquals(await r.read('app.ts'), 'new\n')
  assertEquals(r.wrote, [])
})

test('a conflicting lock is regenerated from the merged manifest and carried into git', async () => {
  let pkg = (a: number, b: number) =>
    JSON.stringify(
      {
        dependencies: { a: String(a), middle: '1', b: String(b) },
      },
      null,
      2,
    ) + '\n'
  let lock = (a: number, b: number) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: { '': JSON.parse(pkg(a, b)) },
    })
  let manifest = 'package.json'
  let path = 'package-lock.json'
  let r = await fixed(
    { [path]: lock(2, 1), [manifest]: pkg(2, 1) },
    { [path]: [lock(1, 1)], [manifest]: [pkg(1, 1)] },
    { [path]: lock(1, 2), [manifest]: pkg(1, 2) },
    (files) => {
      assertEquals(files.get(manifest), { path: manifest, content: pkg(2, 2) })
      assert(!files.has(path))
      files.set(path, { path, content: lock(2, 2) })
    },
  )
  assertEquals(await r.read(path), lock(2, 2))
  assertEquals(r.wrote, [
    { path: manifest, content: pkg(2, 2) },
    { path, content: lock(2, 2) },
  ])
})

test('a release takes the live lines where edits overlap and keeps separate Git edits', async () => {
  let path = 'index.html'
  let r = await fixed(
    { [path]: 'Live heading\nStart\nLive paragraph\nFooter\n' },
    { [path]: ['Heading\nStart\nParagraph\nFooter\n'] },
    { [path]: 'Git heading\nStart\nParagraph\nGit footer\n' },
  )
  let content = 'Live heading\nStart\nLive paragraph\nGit footer\n'
  assertEquals(r.wrote, [{ path, content }])
  assertEquals(await r.read(path), content)
  assertEquals(r.deployed, ['app'])
})

test('a release without a common ancestor keeps the live file', async () => {
  let path = 'index.html'
  let content = '<p>Live guestbook</p>'
  let r = await fixed({ [path]: content }, {}, { [path]: '<p>Git page</p>' })
  assertEquals(r.wrote, [{ path, content }])
  assertEquals(await r.read(path), content)
})

// One app's vocab.json as git committed it, pushed from a checkout and the
// release of main, both on one box: `push(text)` sends the checkout's text and
// `release(text)` main's, each answering what it handed git.
let box = async () => {
  let committed = json({ cue: { at: 'string' } })
  let path = 'vocab.json'
  let p = platform({ app: new Map([[path, { path, content: committed }]]) })
  let home = await Deno.makeTempDir()
  let sent = sentTexts(home)
  let sending = (review: boolean) => async (content: string) => {
    let wrote: string[] = []
    await push(p.ask, [{ path, content }], { app: 'app' }, {
      sent,
      review,
      checkout: {
        earlier: async function* () {
          yield committed
        },
        write: (files) =>
          Promise.resolve(void wrote.push(...files.map(textOf))),
      },
    })
    return wrote
  }
  let live = async () =>
    ((await p.ask('tools/call', {
      name: 'app_files',
      arguments: { app: 'app', op: 'read', path },
    })) as { content: { text: string }[] }).content[0].text
  let operator = (content: string) =>
    p.ask('tools/call', {
      name: 'app_files',
      arguments: { app: 'app', files: [{ path, content }] },
    })
  return {
    push: sending(true),
    release: sending(false),
    live,
    operator,
    [Symbol.asyncDispose]: () => Deno.remove(home, { recursive: true }),
  }
}
let json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

test('bytes a push sent from an uncommitted checkout are its own to the next push', async () => {
  await using app = await box()
  equal(await app.push(json({ cue: { at: 'string', why: 'string' } })), [])
  let edited = json({ cue: { at: 'number', take: 'boolean' } })
  equal(await app.push(edited), [])
  equal(await app.live(), edited)
})

test('bytes a push sent from unlanded work are not carried into main by its release', async () => {
  await using app = await box()
  await app.push(json({ cue: { at: 'string', why: 'string' } }))
  let main = json({ cue: { at: 'string' }, shot: { scene: 'string' } })
  equal(await app.release(main), [])
  equal(await app.live(), main)
})

test('a platform change to bytes a push sent merges against them, key by key', async () => {
  await using app = await box()
  await app.push(json({ cue: { at: 'string', why: 'string' } }))
  await app.operator(
    json({ cue: { at: 'string', why: 'string', take: 'boolean' } }),
  )
  let merged = json({ cue: { at: 'number', why: 'string', take: 'boolean' } })
  equal(await app.push(json({ cue: { at: 'number', why: 'string' } })), [
    merged,
  ])
  equal(await app.live(), merged)
})

// An app's icon.png as git keeps it, and the platform's change to it.
let crescent: File = { path: 'icon.png', base64: 'iVD/' }
let moth: File = { path: 'icon.png', base64: 'iVD+AQ==' }

let released = async (live: File, ours: File, git: File[]) => {
  let p = platform({ app: new Map([['icon.png', crescent]]) })
  if (live != crescent) {
    await p.ask('tools/call', {
      name: 'app_files',
      arguments: { app: 'app', files: [live] },
    })
  }
  let wrote: Carried[] = []
  let said = await push(p.ask, [ours], { app: 'app' }, {
    review: false,
    checkout: {
      earlier: async function* () {
        for (let f of git) yield { sha: await digest(f) }
      },
      write: (files) => Promise.resolve(void wrote.push(...files)),
    },
  })
  return { said, wrote, writes: p.writes }
}

test('a release from git carries an icon changed on the platform into git whole and keeps it live', async () => {
  let r = await released(moth, crescent, [crescent])
  equal(r.wrote, [{ ...moth, from: await digest(moth) }])
  equal(r.writes, [['icon.png']])
  assert(
    r.said.includes(
      'icon.png: kept the change made on the platform, in git too',
    ),
  )
})

test('a release over an icon git had replaces it and hands git nothing', async () => {
  let r = await released(crescent, moth, [crescent])
  equal(r.wrote, [])
  equal(r.writes, [['icon.png']])
})

// A release from git, on a box whose pushes `sent` files before it, of an app
// that holds `live` beside the one file git has.
let releasing = async (
  live: File[],
  { before = [], git = {}, ignored = [], review = false }: {
    before?: { app: string; files: File[] }[]
    git?: Record<string, string[]>
    ignored?: string[]
    review?: boolean
  } = {},
) => {
  let home = await Deno.makeTempDir()
  try {
    let page = file('index.html')
    let p = platform({
      app: new Map([page, ...live].map((f) => [f.path, f])),
    })
    let sent = sentTexts(home)
    for (let { app, files } of before) await sent.keep(files, { app })
    let wrote: string[] = []
    await push(p.ask, [page], { app: 'app' }, {
      sent,
      review,
      checkout: {
        ignores: (path) => Promise.resolve(ignored.includes(path)),
        earlier: async function* (path) {
          yield* git[path] ?? []
        },
        write: (files) =>
          Promise.resolve(void wrote.push(...files.map((f) => f.path))),
      },
    })
    return { held: p.held('app'), wrote }
  } finally {
    await Deno.remove(home, { recursive: true })
  }
}

test('a release carries a file added live whose bytes a push sent to another path or app', async () => {
  let svg = '<svg/>'
  let logo = { path: 'art/logo.svg', content: svg }
  for (
    let before of [
      { app: 'app', files: [{ path: 'icon.svg', content: svg }] },
      { app: 'other', files: [logo] },
    ]
  ) {
    equal(await releasing([logo], { before: [before] }), {
      held: ['art/logo.svg', 'index.html'],
      wrote: ['art/logo.svg'],
    })
  }
})

test('a release leaves a live file git never held that it cannot carry', async () => {
  let unlanded = { path: 'draft.ts', content: 'draft' }
  let live = [
    { path: 'model.glb', base64: '/w==' },
    { path: 'empty.txt', content: '' },
    unlanded,
  ]
  let before = [{ app: 'app', files: [unlanded] }]
  equal(await releasing(live, { before }), {
    held: ['draft.ts', 'empty.txt', 'index.html', 'model.glb'],
    wrote: [],
  })
})

test('a push leaves a file git ignores that the checkout lacks', async () => {
  let art = { path: 'art/back.svg', content: '<svg/>' }
  let before = [{ app: 'app', files: [art] }]
  equal(
    await releasing([art], { before, ignored: [art.path], review: true }),
    { held: ['art/back.svg', 'index.html'], wrote: [] },
  )
})

test('a file the source dropped is deleted', async () => {
  let old = { path: 'old.ts', content: 'old' }
  let gone = { held: ['index.html'], wrote: [] }
  equal(await releasing([old], { git: { 'old.ts': ['old'] } }), gone)
  let before = [{ app: 'app', files: [old] }]
  equal(await releasing([old], { before, review: true }), gone)
})

test('a release carries a live change whose bytes a push sent to another path', async () => {
  let live = { path: 'index.html', content: 'shared' }
  let before = [{ app: 'app', files: [{ path: 'b.html', content: 'shared' }] }]
  equal(await releasing([live], { before, git: { 'index.html': [] } }), {
    held: ['index.html'],
    wrote: ['index.html'],
  })
})
