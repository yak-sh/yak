// A deploy after a preview releases the build the preview made of the same
// files: the compiler is asked once, by the preview (tools.ts `released`,
// preview.ts `fromPreview`).
import { equal, ok, test } from '@yaks/testing'
import { outlasts } from './outlast-testing.ts'
import { connector, fresh } from './probe.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import type { PackJob } from '@yaks/esbuild/pack'
import { PACKER } from '@yaks/esbuild/file'
import { PACKED_BY } from '@yaks/esbuild/container'
import { RECORD } from '@yaks/release/preview'
import { decode, META } from '@yaks/platform/release-index'
import { memoryBucket } from '@yaks/blob/memory'
import { MAPPED_PAGE_BYTES } from '@yaks/serving/hosted-page'
import { appWorker, serverSource } from '../../packages/release/testing.ts'

let PAGE = [
  {
    path: 'index.html',
    content: '<script type="module" src="main.ts"></script>',
  },
  { path: 'main.ts', content: 'let n: number = 1' },
]

let pkg = (range: string) => ({
  path: 'package.json',
  content: `{"dependencies":{"three":"${range}"}}`,
})

// An app whose compiler answers each package.json with a lock of its own, as
// an install that resolves its ranges does; `asked` is the pages each
// compile was asked for.
let app = async (prepare?: Parameters<typeof fresh>[1]) => {
  let asked: string[][] = []
  let k = await fresh({
    ESBUILD: compiler(async (req) => {
      let { ask } = await req.json() as {
        ask: { pages: string[]; files: Record<string, string> }
      }
      asked.push(ask.pages)
      let manifest = ask.files['package.json']
      return Response.json({
        pages: Object.fromEntries(ask.pages.map((p) => [p, `/* ${p} */`])),
        assets: {},
        errors: [],
        notes: [],
        installed: [],
        ...manifest ? { lock: JSON.stringify({ manifest }) } : {},
      })
    }),
  }, prepare)
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'built' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Built',
  })
  return {
    asked,
    write: (files: typeof PAGE) => agent.tool('app_files', { ...at, files }),
    preview: () => agent.answer('app_preview', { ...at, screenshot: false }),
    deploy: () => agent.tool('app_deploy', at),
  }
}

// For a while after a deploy, a preview's asker and the object that builds it
// run different versions, and so name different toolkits.
test('a preview asked for by another version shows what its job built', async () => {
  let a = await app((env) => {
    // The job runs a later version: its catalog names one more package.
    let assets = env.ASSETS
    let later = {
      ...env,
      ASSETS: {
        ...assets,
        fetch: async (req: Request) => {
          let res = await assets.fetch(req)
          return req.url.endsWith('/_compiler/toolkit.json')
            ? Response.json({
              ...await res.json(),
              '@yaks/next': { version: 'sha256:next', uses: [] },
            })
            : res
        },
      },
    }
    outlasts(later)
    outlasts(env)
    let mine = env.OUTLAST!, theirs = later.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => mine.idFromName(name),
      get: (id) => ({
        ...mine.get(id),
        preparePreview: (...asked) => theirs.get(id).preparePreview(...asked),
      }),
    }
  })
  await a.write(PAGE)
  let { text } = await a.preview()
  ok(!text.includes('kept changing'), text)
  equal(a.asked.length, 1)
})

// The compiles a preview and then a deploy of `files` asked for.
let shown = async (files: typeof PAGE) => {
  let a = await app()
  await a.write(files)
  await a.preview()
  await a.deploy()
  return a.asked
}

test('a deploy releases what its preview compiled, asking the compiler nothing', async () => {
  equal(await shown(PAGE), [['main.ts']])
})

test('a deploy releases the lock its preview installed with', async () => {
  equal(await shown([...PAGE, pkg('*')]), [['main.ts']])
})

test('a deploy releases the lock its preview installed over the last release’s', async () => {
  let a = await app()
  await a.write([...PAGE, pkg('1')])
  await a.deploy()
  await a.write([pkg('2')])
  await a.preview()
  await a.deploy()
  equal(a.asked, [['main.ts'], ['main.ts']])
})

test('a space releasing modules previews its draft as modules, asking the compiler nothing', async () => {
  let asked: unknown[] = []
  let k = await fresh({
    HASHED_MODULES_SPACES: '*',
    ESBUILD: compiler(async (req) => {
      let job = await req.json()
      // Packing the draft's page is no compile.
      if (!job.pack) asked.push(job)
      return new Response('no compile', { status: 500 })
    }),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'built' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Built',
  })
  await agent.tool('app_files', { ...at, files: PAGE })
  await agent.answer('app_preview', { ...at, screenshot: false })
  await agent.tool('app_deploy', at)
  equal(asked, [])
})

test('a draft preview in a space releasing modules loads its TypeScript page script compiled', async () => {
  let k = await fresh({ HASHED_MODULES_SPACES: '*', ESBUILD: compiler() })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'kit' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Kit',
  })
  await agent.tool('app_files', {
    ...at,
    files: [
      {
        path: 'index.html',
        content: '<script type="module" src="./main.tsx"></script>',
      },
      { path: 'main.tsx', content: 'let n: number = 1\nconsole.log(n)' },
    ],
  })
  let preview = await agent.answer('app_preview', { ...at, screenshot: false })
  let link = new URL(String(preview.value?.url))
  let page = await (await k.at(link.host, link.pathname)).text()
  let src =
    /<script type="module" src="([^"]*main\.js\?v=[a-f0-9]{64}(?:&in=[a-f0-9]{64})?)"/
      .exec(page)?.[1]
  equal(typeof src, 'string', page)
  let script = await k.at(
    link.host,
    new URL(src!, link).pathname + new URL(src!, link).search,
  )
  equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8')
  equal((await script.text()).includes(': number'), false)
  await k.stop()
})

// A worker reads its page through `env.FILES`, which weaves a base into it, and
// answers it at a nested route. A page too long to map as it leaves the live
// worker is mapped on that read already.
test('a page a draft’s worker serves from its files loads the modules its file does', async () => {
  let worker = 'data:text/javascript,' + encodeURIComponent(`export default {
    fetch: (req, env) => {
      let page = /\\/studio\\/(new|long)$/.exec(new URL(req.url).pathname)?.[1]
      return page
        ? env.FILES.fetch('/' + page + '.html')
        : new Response(null, { status: 404 })
    },
  }`)
  let k: Awaited<ReturnType<typeof fresh>> = await fresh({
    HASHED_MODULES_SPACES: '*',
    ESBUILD: compiler(),
    DISPATCH: await appWorker(new URL(worker), (...asked) => k.at(...asked)),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'studio' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Studio',
  })
  let html = '<html><head></head><body>' +
    '<script type="module" src="./main.ts"></script></body></html>'
  await agent.tool('app_files', {
    ...at,
    files: [
      serverSource,
      { path: 'new.html', content: html },
      {
        path: 'long.html',
        content: html.replace(
          '<body>',
          '<body>' + 'x'.repeat(MAPPED_PAGE_BYTES),
        ),
      },
      {
        path: 'main.ts',
        content: "import { n } from './part.ts'\nconsole.log(n)",
      },
      { path: 'part.ts', content: 'export let n: number = 1' },
    ],
  })
  let preview = await agent.answer('app_preview', { ...at, screenshot: false })
  let link = new URL(String(preview.value?.url))
  let loads = async (path: string) => {
    let page = await (await k.at(link.host, link.pathname + path)).text()
    let maps = [
      ...page.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g),
    ]
    return {
      src: /<script type="module" src="([^"]*main\.js[^"]*)"/.exec(page)?.[1],
      part: maps.map(([, body]) =>
        JSON.parse(body).imports[link.pathname + 'part.ts']
      ),
    }
  }
  let file = await loads('new')
  equal(/\?v=[a-f0-9]{64}/.test(file.src ?? ''), true, file.src)
  equal(file.part.map((to) => /part\.js\?v=/.test(to)), [true])
  equal(await loads('studio/new'), file)
  equal(await loads('studio/long'), file)
  await k.stop()
})

test('a draft preview in a space releasing modules loads each page packed from its first load, its pages packed in one compile', async () => {
  let packed: string[][] = []
  let exposed: string[] = []
  let blobs = memoryBucket()
  let k = await fresh({
    BLOBS: blobs.bucket,
    HASHED_MODULES_SPACES: '*',
    ESBUILD: compiler(async (req) => {
      let { pack } = await req.json() as PackJob
      packed.push(pack.roots)
      // At this point the pack has not landed. Another preview must not
      // find a build record yet and skip preparation.
      for (let [key, bytes] of blobs.held) {
        if (
          key.includes('/.releases/') && key.endsWith(META) &&
          Object.hasOwn(decode(bytes) ?? {}, RECORD)
        ) exposed.push(key)
      }
      let files = pack.roots.map((root, i) => [`pack-${i}.js`, root])
      return Response.json({
        entries: Object.fromEntries(files.map(([file, root]) => [root, file])),
        files: Object.fromEntries(files),
        links: Object.fromEntries(files.map(([file]) => [file, []])),
      }, { headers: { [PACKED_BY]: String(PACKER) } })
    }),
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'packed' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Packed',
  })
  await agent.tool('app_files', {
    ...at,
    files: [
      ...PAGE,
      {
        path: 'about.html',
        content: '<script type="module" src="about.ts"></script>',
      },
      { path: 'about.ts', content: 'let a: number = 2' },
    ],
  })
  let preview = await agent.answer('app_preview', { ...at, screenshot: false })
  equal(packed, [['about.ts', 'main.ts']])
  equal(exposed, [])
  let link = new URL(String(preview.value?.url))
  // Each page loads its own script's file of the pack.
  let loaded = async (path: string) => {
    let page = await (await k.at(link.host, link.pathname + path)).text()
    let src = /<script type="module" src="([^"]*pack-\d\.js\?v=[a-f0-9]{64})"/
      .exec(page)?.[1]
    let url = new URL(src ?? '', link)
    return await (await k.at(link.host, url.pathname + url.search)).text()
  }
  equal(await loaded(''), 'main.ts')
  equal(await loaded('about'), 'about.ts')
  await k.stop()
})

test('a draft’s first preview in a space releasing modules compiles only the scripts its release did not', async () => {
  let base = compiler()
  let compiled: string[] = []
  let k = await fresh({
    HASHED_MODULES_SPACES: '*',
    ESBUILD: {
      ...base,
      compiled: (path, source, options) => {
        compiled.push(path)
        return base.compiled(path, source, options)
      },
    },
  })
  let agent = connector(k, k.owner.cookie)
  let at = { space: k.owner.name, app: 'kept' }
  await agent.tool('app_new', {
    blank: true,
    space: at.space,
    slug: at.app,
    title: 'Kept',
  })
  await agent.tool('app_files', {
    ...at,
    files: [
      ...PAGE,
      { path: 'lib.ts', content: 'export let m: number = 2' },
    ],
  })
  await agent.tool('app_deploy', at)
  compiled.length = 0
  await agent.tool('app_files', {
    ...at,
    files: [{ path: 'main.ts', content: 'let n: number = 3' }],
  })
  await agent.answer('app_preview', { ...at, screenshot: false })
  equal(compiled, ['main.ts'])
  await k.stop()
})
