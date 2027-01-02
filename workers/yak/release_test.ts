// A release names the shas its files are, and still serves a whole app once
// the keys it was made from are gone.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { gathered, type Objects } from '@yaks/blob'
import {
  assetsIn,
  atRelease,
  filesAt,
  keptAsset,
  releaseFiles,
  staged,
} from '@yaks/release/release-files'
import { fileBytes } from '@yaks/serving/file-reads'
import { memoryBucket } from '@yaks/blob/memory'
import type { Env } from './env.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { holding } from '@yaks/release/written'
import type { Directory } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { addressed, BUILT } from '@yaks/platform/versions'
import { IMPORTS } from '@yaks/platform/fingerprint'
import { META } from '@yaks/platform/release-index'
import { digest } from '@yaks/graph/sha256'
import { within } from '@yaks/workerd/defects'

let memory = () => {
  let held = new Map<string, Uint8Array<ArrayBuffer>>()
  let keys = (prefix: string) =>
    [...held.keys()].filter((key) => key.startsWith(prefix)).sort()
  let files: Objects = {
    has: (key) => Promise.resolve(held.has(key)),
    put: async (key, bytes) => void held.set(key, await gathered(bytes)),
    swap: () => Promise.reject(new Error('nothing here swaps')),
    read: (key) => Promise.resolve(held.get(key) ?? null),
    load: async (key) => {
      let bytes = held.get(key)
      return bytes ? { bytes, version: await digest(bytes) } : null
    },
    open: async (key) => {
      let bytes = held.get(key)
      return bytes
        ? {
          size: bytes.byteLength,
          version: await digest(bytes),
          read: (range?: { from: number; to: number }) =>
            Promise.resolve(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(
                    range ? bytes.slice(range.from, range.to + 1) : bytes,
                  )
                  controller.close()
                },
              }),
            ),
        }
        : null
    },
    get: (key) => {
      let bytes = held.get(key)
      if (!bytes) throw new Error(`no object at ${key}`)
      return Promise.resolve(bytes)
    },
    delete: (keys) => {
      for (let key of [keys].flat()) held.delete(key)
      return Promise.resolve()
    },
    list: (prefix) => Promise.resolve(keys(prefix)),
    uploaded: (prefix) =>
      Promise.resolve(
        Object.fromEntries(keys(prefix).map((key) => [key, Date.now()])),
      ),
  }
  return { files, held }
}

let bytes = (text: string) => new TextEncoder().encode(text)
let text = (bytes: Uint8Array<ArrayBuffer> | null) =>
  bytes ? new TextDecoder().decode(bytes) : null

// Two files already stored, by their content address.
let page = bytes('new page'), kept = bytes('kept code')
let [PAGE, KEPT] = await Promise.all([page, kept].map(digest))

test('a release names the shas it is made of, and copies none', async () => {
  let { files, held } = memory()
  await files.put(addressed(PAGE), page)
  await files.put(addressed(KEPT), kept)
  let next = 'alice/.releases/app/next'
  let stage = staged(files, {
    'index.html': PAGE,
    'keep.js': KEPT,
    'esbuild/stale.js': KEPT,
  }, next)
  // What a compile reads, it reads through the release, and what it writes
  // and drops changes only the release.
  assertEquals(text(await stage.files.read(`${next}/keep.js`)), 'kept code')
  await stage.files.put(`${next}/esbuild/keep.js`, bytes('compiled'))
  await stage.files.delete(`${next}/esbuild/stale.js`)
  assertEquals((await stage.finish()).files, {
    'index.html': PAGE,
    'keep.js': KEPT,
  })
  assertEquals([...held.keys()].filter((key) => key.startsWith(`${next}/`)), [])
  let served = releaseFiles(files)
  assertEquals(text(await served.read(`${next}/index.html`)), 'new page')
  assertEquals(text(await served.read(`${next}/keep.js`)), 'kept code')
  assertEquals(text(await served.read(`${next}/esbuild/keep.js`)), 'compiled')
  assertEquals(await served.read(`${next}/esbuild/stale.js`), null)
  assertEquals(
    await served.list(`${next}/`),
    [`${next}/esbuild/keep.js`, `${next}/index.html`, `${next}/keep.js`],
  )
})

// What a compile makes is stored beside the work that follows it, and the
// index, which tells readers the release is whole, only after all of it.
test('a release index is written once every file it names is stored', async () => {
  let { files, held } = memory()
  let { promise: stored, resolve: store } = Promise.withResolvers<void>()
  let slow: Objects = {
    ...files,
    put: async (key, body) => {
      if (key.startsWith(addressed(''))) await stored
      await files.put(key, body)
    },
  }
  let next = 'alice/.releases/app/next'
  let stage = staged(slow, {}, next, undefined, null, null, true)
  await stage.files.put(`${next}/a.js`, bytes('a'))
  await stage.files.put(`${next}/b.js`, bytes('b'))
  let reading = stage.files.read(`${next}/a.js`)
  let finished = stage.finish()
  await new Promise((done) => setTimeout(done))
  assertEquals([...held.keys()], [])
  store()
  await finished
  assertEquals(text(await reading), 'a')
  assertEquals([...held.keys()].at(-1), `${next}${META}`)
  assertEquals(held.size, 3)
})

test('a release whose file could not be stored writes no index', async () => {
  let { files, held } = memory()
  let next = 'alice/.releases/app/next'
  let stage = staged(
    {
      ...files,
      put: (key, body) =>
        key.startsWith(addressed(''))
          ? Promise.reject(new Error('no bucket'))
          : files.put(key, body),
    },
    {},
    next,
    undefined,
    null,
    null,
    true,
  )
  await stage.files.put(`${next}/a.js`, bytes('a'))
  let said = await stage.finish().then(() => 'finished', (e) => e.message)
  assertEquals([said, held.size], ['no bucket', 0])
})

// A release made of a preview's build writes only what it adds and its index:
// bytes it already names are not put again, and none it holds or wrote are
// read back to be checked or packed (bug ba8e874b).
test('a release of a built state asks the bucket only to keep what is new', async () => {
  let { files } = memory()
  await files.put(addressed(PAGE), page)
  await files.put(addressed(KEPT), kept)
  let made = { 'index.html': PAGE, 'esbuild/keep.js': KEPT }
  let built = staged(files, made, 'alice/.releases/app/built')
  let { index } = await built.finish()
  let asked: string[] = []
  let counted = Object.fromEntries(
    Object.entries(files).map(([name, call]) => [
      name,
      (key: string, ...rest: unknown[]) => (
        asked.push(`${name} ${key}`),
          (call as (...a: unknown[]) => unknown)(key, ...rest)
      ),
    ]),
  ) as Objects
  let next = 'alice/.releases/app/next'
  let stage = staged(counted, made, next, undefined, index)
  await stage.files.put(`${next}/esbuild/keep.js`, kept)
  await stage.files.put(`${next}/esbuild/new.js`, bytes('compiled'))
  await stage.finish()
  let added = addressed(await digest(bytes('compiled')))
  assertEquals(asked, [`put ${added}`, `put ${next}${META}`])
})

// A draft's preview state is built after the release, which already
// fingerprinted, packed and checked the same bytes: none of them is read
// again, nor any rewritten file put again (bug 8afb4151).
test('a preview state after a release reads none of the files it shares', async () => {
  let { files } = memory()
  let sources = {
    'index.html': '<script type="module" src="./app.js"></script>',
    'app.js': "import { x } from './util.js'\nconsole.log(x)\n",
    'util.js': 'export let x = 1\n',
    'look.css': "body { background: url('./bg.svg') }\n",
    'bg.svg': '<svg></svg>',
  }
  let made: Record<string, string> = {}
  for (let [path, body] of Object.entries(sources)) {
    let sha = await digest(bytes(body))
    await files.put(addressed(sha), bytes(body))
    made[path] = sha
  }
  let { index } = await staged(files, made, 'alice/.releases/app/before')
    .finish()
  let asked: string[] = []
  let counted = Object.fromEntries(
    Object.entries(files).map(([name, call]) => [
      name,
      (key: string, ...rest: unknown[]) => (
        asked.push(`${name} ${key}`),
          (call as (...a: unknown[]) => unknown)(key, ...rest)
      ),
    ]),
  ) as Objects
  let page = bytes('<p>changed</p>')
  let next = 'alice/.releases/app/next'
  let stage = staged(counted, made, next, undefined, null, index)
  await stage.files.put(`${next}/index.html`, page)
  let after = (await stage.finish()).index!
  let added = addressed(await digest(page))
  assertEquals(asked, [`put ${added}`, `put ${next}${META}`])
  for (let path of ['app.js', 'util.js', 'look.css']) {
    assertEquals(after[path].asset?.sha, index![path].asset?.sha)
  }
})

// An erasure counts an app's files, then sweeps its release. One that died
// partway (an interrupted sweep, retried as a durable effect) finds the
// release gone and must still finish, so its count reads a swept release as
// holding nothing, where serving it is still refused (T-131465).
test('an erasure asked again counts a release it already swept as empty', async () => {
  let { files } = memory()
  let source = 'alice/.releases/app/live'
  await files.put(addressed(PAGE), page)
  await staged(files, { 'index.html': PAGE }, source).finish()
  let app = { source, draft: null } as unknown as App
  let dir = { drafts: () => Promise.resolve([]) } as unknown as Directory
  assertEquals(await holding(files, dir, app), ['index.html'])
  let swept = memory().files
  assertEquals(await holding(swept, dir, app), [])
  await assertRejects(() => filesAt(swept, source), Error, 'has no index')
})

// The platform's compiled packages are anyone's to load, a private app's
// too, so no request for one waits on the app's worker (T-3334). The app's
// own files stay its own, one at a package's path included.
test("a release's compiled packages are public, and its own files are not", async () => {
  let { files } = memory()
  let source = 'alice/.releases/app/kit'
  let stage = staged(files, {}, source)
  for (
    let [at, body] of [
      [`${BUILT}__packages/@yaks/ui/Skip.css`, '.Skip {}'],
      ['__packages/@yaks/ui/Skip.css', '.mine {}'],
      ['__packages/own.css', '.own {}'],
      ['look.css', '.look {}'],
    ]
  ) await stage.files.put(`${source}/${at}`, bytes(body))
  await stage.finish()
  let assets = await assetsIn(files, source)
  let open = Object.keys(assets).filter((path) => assets[path].public)
  assertEquals(open, ['__packages/@yaks/ui/Skip.css'])
  let skip = assets['__packages/@yaks/ui/Skip.css'].sha
  assertEquals(text(await files.read(addressed(skip))), '.Skip {}')
})

// An open page asks for an asset by its hash, which the live release serves,
// or a pointer kept for one the live release no longer has. A release keeps
// a pointer only for what leaves: one per image of an app on every release
// was nine seconds of an on-page Save (T-3600).
test('a release keeps a pointer only for the assets leaving the release before it', async () => {
  let { files, held } = memory()
  let root = 'alice/.releases/app/'
  let images = Object.fromEntries(
    await Promise.all(
      [...Array(40).keys()].map(async (i) => {
        let body = bytes(`<svg>${i}</svg>`)
        await files.put(addressed(await digest(body)), body)
        return [`images/${i}.svg`, await digest(body)]
      }),
    ),
  )
  let pointers = () =>
    [...held.keys()].filter((key) => key.startsWith(`${root}.assets/`))
  let release = async (
    name: string,
    made: Record<string, string>,
    previous?: string,
  ) => {
    let stage = staged(files, made, root + name)
    await stage.finish({}, previous && root + previous)
  }
  await release('one', images)
  assertEquals(pointers(), [])
  let changed = bytes('<svg>changed</svg>')
  await files.put(addressed(await digest(changed)), changed)
  await release(
    'two',
    { ...images, 'images/0.svg': await digest(changed) },
    'one',
  )
  let gone = images['images/0.svg']
  assertEquals(pointers(), [`${root}.assets/${gone}/images/0.svg`])
  assertEquals(
    (await keptAsset(files, root, 'images/0.svg', gone))?.source,
    `${root}one`,
  )
  // Put back, the first release leaves the changed image behind it.
  await release('three', images, 'two')
  assertEquals(pointers().length, 2)
})

// Each script's own address is made from the index. An object for each was 335
// puts at once behind a Worker's six connections, 21 s of a deploy that then
// ran past its deadline (bug a3aabb6b).
test('a release of modules writes nothing per script, and serves each at its own address', async () => {
  let { files, held } = memory()
  let root = 'alice/.releases/app/'
  let sha = (letter: string) => letter.repeat(64)
  let release = async (name: string, module: string, previous?: string) => {
    let made: Record<string, string> = {}
    for (let i = 0; i < 40; i++) {
      let body = bytes(`let n: number = ${i} // ${name}`)
      made[`lib/${i}.ts`] = await digest(body)
      await files.put(addressed(made[`lib/${i}.ts`]), body)
    }
    let had = new Set(held.keys())
    let { files: named, index } = await staged(files, made, root + name)
      .finish({}, previous && root + previous, undefined, {
        modules: Object.fromEntries(
          Object.keys(made).map((path) => [path, module]),
        ),
        imports: {},
        subpaths: [],
        basis: '',
        graph: {},
        batches: { [module]: sha('b') },
        linking: {
          workers: { 'lib/1.ts': sha('c') },
          starts: {},
          specs: {},
          linked: {},
        },
      })
    // Every sha the release names is stored: a rollback checks each.
    for (let one of Object.values(index!)) assert(held.has(one.key))
    assertEquals(Object.keys(named).length, 40)
    return [...held.keys()].filter((key) => !had.has(key))
  }
  // The import map's file and the index, however many scripts, and after
  // another release, a pointer to the import map that one leaves behind.
  assertEquals((await release('one', sha('a'))).length, 2)
  let second = await release('two', sha('d'), 'one')
  assertEquals(second.length, 3)
  assertEquals(
    second.filter((key) => key.startsWith(`${root}.assets/`))
      .map((key) => key.split('/').slice(5).join('/')),
    [IMPORTS],
  )
  let served = releaseFiles(files)
  let at = `${root}two/${BUILT}lib/`
  let href = `"./0.js?v=${sha('d')}&in=${sha('b')}"`
  let own = `export * from ${href}\nimport * as own from ${href}\n` +
    'export default own.default\n'
  assertEquals(text(await served.read(at + '0.ts')), own)
  assertEquals(
    text(await served.read(at + '1.ts')),
    `import "./1.ts?v=${sha('c')}"\n`,
  )
  let version = (await digest(bytes(own))).slice(0, 24)
  assertEquals((await served.load(at + '0.ts'))?.version, version)
  let opened = await served.open(at + '0.ts')
  assertEquals([opened?.size, opened?.version], [own.length, version])
  assertEquals(await served.has(at + '0.ts'), true)
  assertEquals(await served.read(at + 'none.ts'), null)
})

// An idle app's first view comes to an isolate holding no index of its
// release. A page is one trip to the bucket, its text in the index, where it
// was the index and then the page (T-143062), and so is a page served from the
// folder the app's wrangler config names. Any other file is the index and
// then its bytes, as is a page that is not UTF-8, served as it was stored.
type Body = string | Uint8Array
let made = 0
let first = async (written: Record<string, Body>, path: string) => {
  let b = memoryBucket()
  // Each its own release, as every deploy's is: what a release's config says
  // is kept by its name (@yaks/serving/file-reads `configOf`).
  let source = `ada/.releases/app/${made++}`
  // The deploy's isolate, holding the index it wrote; the view's holds none.
  let deploy = { ...b.bucket } as unknown as Env['BLOBS']
  let stage = staged(r2RawObjects(deploy), {}, source)
  for (let [at, body] of Object.entries(written)) {
    let put = typeof body == 'string' ? bytes(body) : body
    await stage.files.put(`${source}/${at}`, put)
  }
  await stage.finish()
  let env = { BLOBS: b.bucket } as unknown as Env
  // A view is one request, which shares its own reads (@yaks/workerd/shared).
  let r = await within(
    {},
    {},
    () => fileBytes(env, 'eid', source, path, source),
  )
  let timing = r.headers.get('server-timing') ?? ''
  return [
    r.status,
    [...new Uint8Array(await r.arrayBuffer())],
    Number(/(?:^|, *)file_r2;dur=(\d+)/.exec(timing)?.[1]),
  ]
}
let site = {
  'index.html': 'home',
  'about.html': 'about',
  '404.html': 'lost',
  'style.css': 'body {}',
}
let built = {
  'wrangler.jsonc': '{"assets":{"directory":"dist"}}',
  'dist/index.html': 'built home',
}
let raw = new Uint8Array([0x3c, 0xff, 0x3e])
let views: [string, Record<string, Body>, string, number, Body, number][] = [
  ['the front page', site, '/', 200, 'home', 1],
  ['a page by its address', site, '/about', 200, 'about', 1],
  ["the app's 404", site, '/nowhere', 404, 'lost', 1],
  ['a stylesheet', site, '/style.css', 200, 'body {}', 2],
  ['a built folder', built, '/', 200, 'built home', 1],
  ['bytes that are not UTF-8', { 'index.html': raw }, '/', 200, raw, 2],
]
for (let [what, files, path, status, body, trips] of views) {
  test(`a cold first view of ${what} asks the bucket ${trips}×`, async () => {
    let expected = typeof body == 'string' ? bytes(body) : body
    assertEquals(await first(files, path), [status, [...expected], trips])
  })
}

// The daily sweep reads every release's index once (written.ts `pruned`): one
// read in passing is let go, so the next reader asks the bucket again, while
// one read to keep is answered from memory after.
test('an index read in passing is not kept, and one read to keep is', async () => {
  let { files, held } = memory()
  let source = 'ada/.releases/app/v1'
  let index = { 'index.html': { key: `${source}/index.html`, sha: PAGE } }
  held.set(source + META, bytes(JSON.stringify(index)))
  let reads = 0
  let raw = { ...files, read: (key: string) => (reads++, files.read(key)) }
  assertEquals(await atRelease(raw, source, { keep: false }), index)
  assertEquals(await atRelease(raw, source, { keep: false }), index)
  assertEquals(reads, 2)
  await atRelease(raw, source)
  assertEquals(await atRelease(raw, source), index)
  assertEquals(reads, 3)
})
