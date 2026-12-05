import { equal, ok, test } from '@yaks/testing'
import { compile, forget } from './compile.ts'
import type { Catalog } from './platform.ts'
import { registry } from './registry_fixture_test.ts'
import { memory, shelf } from './shelf.ts'

let catalog: Catalog = {
  '@yaks/kit': {
    files: {
      'package.json': JSON.stringify({ exports: { '.': './mod.js' } }),
      'mod.js': "export { twice } from 'tiny'\nexport let kit = 1\n" +
        'export let at = import.meta.url',
    },
    dependencies: { tiny: '1.0.0' },
    version: `sha256:${'a'.repeat(64)}`,
  },
}
let ask = {
  files: {
    'package.json': JSON.stringify({
      dependencies: { '@yaks/kit': 'platform', tiny: '1.0.0' },
    }),
    'main.ts':
      "import { kit } from '@yaks/kit'\nimport { twice } from 'tiny'\n" +
      'console.log(twice(kit))',
  },
  pages: ['main.ts'],
}
let tiny = (body = 'n * 2') => ({
  tiny: {
    '1.0.0': {
      'package.json': JSON.stringify({ type: 'module', exports: './index.js' }),
      'index.js': `export let twice = (n) => ${body}\n` +
        'export let thrice = (n) => n + n + n',
    },
  },
})

// A compile in a container just started: nothing in memory, the shelves as
// the last container left them.
let cold = async (
  shelves: {
    packages: ReturnType<typeof memory>
    builds: ReturnType<typeof memory>
  },
  body?: string,
) => {
  forget()
  let npm = registry(tiny(body))
  let answer = await compile(ask, catalog, 'https://yaks.test', {
    get: npm.get,
    shelves,
    timing: true,
  })
  return {
    answer,
    asked: npm.asked,
    timing: answer.timing!,
    same: { ...answer, timing: undefined },
  }
}

let shelves = () => ({ packages: memory(), builds: memory() })

test('a container started cold takes what the last one kept, asking the registry nothing', async () => {
  let kept = shelves()
  let first = await cold(kept)
  equal(first.answer.errors, [])
  equal(first.asked, ['tiny', 'tiny/-/1.0.0.tgz'])
  ok(first.timing.carried > 0)
  let next = await cold(kept)
  equal(next.asked, [])
  equal(next.same, first.same)
  equal([next.timing.carried, next.timing.used], [0, 0])
  equal([next.timing.hits, next.timing.misses], [1, 0])
})

test('a kept tarball whose bytes are not its release is fetched again', async () => {
  let kept = shelves()
  let first = await cold(kept)
  for (let key of kept.packages.kept.keys()) {
    if (key.startsWith('tarball/')) kept.packages.put(key, new Uint8Array(3))
  }
  let next = await cold(kept)
  equal(next.asked, ['tiny', 'tiny/-/1.0.0.tgz'])
  equal(next.same, first.same)
})

test('a kept build is used only while every source it read is unchanged', async () => {
  let kept = shelves()
  await cold(kept)
  kept.packages.kept.clear()
  let next = await cold(kept, 'n * 3')
  equal(next.answer.errors, [])
  ok(Object.values(next.answer.shared!).some((text) => text.includes('*3')))
  equal(next.timing.hits, 0)
})

test('a container started cold after a page uses more of a shared npm package builds only the groups that reached', async () => {
  let two: Catalog = {
    ...catalog,
    '@yaks/plain': {
      files: {
        'package.json': JSON.stringify({ exports: { '.': './mod.js' } }),
        'mod.js': 'export let plain = 2',
      },
      dependencies: {},
      version: `sha256:${'c'.repeat(64)}`,
    },
  }
  let page = (names: string) => ({
    files: {
      'package.json': JSON.stringify({
        dependencies: {
          '@yaks/kit': 'platform',
          '@yaks/plain': 'platform',
          tiny: '1.0.0',
        },
      }),
      'main.ts': "import { kit } from '@yaks/kit'\n" +
        "import { plain } from '@yaks/plain'\n" +
        `import { ${names} } from 'tiny'\nconsole.log(${names}, kit, plain)`,
    },
    pages: ['main.ts'],
  })
  let kept = shelves()
  let options = { get: registry(tiny()).get, shelves: kept, timing: true }
  forget()
  await compile(page('twice'), two, 'https://yaks.test', options)
  forget()
  let next = await compile(
    page('twice, thrice'),
    two,
    'https://yaks.test',
    options,
  )
  equal(next.errors, [])
  // tiny and @yaks/kit, which imports it, again; @yaks/plain from the shelf.
  equal([next.timing!.hits, next.timing!.misses], [1, 2])
})

test('a shelf that fails is left alone for a minute, and a missing key is no failure', async () => {
  let now = 0, asked: string[] = []
  let status = 404
  let get = ((url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`)
    return Promise.resolve(new Response('x', { status }))
  }) as typeof fetch
  let s = shelf('http://shelf', get, () => now)
  equal(await s.take('a'), null)
  status = 200
  equal(new TextDecoder().decode((await s.take('a'))!), 'x')
  status = 500
  equal(await s.take('a'), null)
  s.put('b', new Uint8Array(1))
  equal(await s.take('a'), null)
  now = 60_000
  s.put('b', new Uint8Array(1))
  equal(asked, [
    'GET http://shelf/a',
    'GET http://shelf/a',
    'GET http://shelf/a',
    'PUT http://shelf/b',
  ])
})

test('a page edited in a warm container compiles as it would in a cold one', async () => {
  let npm = registry(tiny())
  let options = { get: npm.get }
  let edited = {
    ...ask,
    files: {
      ...ask.files,
      'main.ts':
        "import { kit } from '@yaks/kit'\nimport { thrice } from 'tiny'\n" +
        'console.log(thrice(kit))',
    },
  }
  forget()
  await compile(ask, catalog, 'https://yaks.test', options)
  let warm = await compile(edited, catalog, 'https://yaks.test', options)
  forget()
  let cold = await compile(edited, catalog, 'https://yaks.test', options)
  equal(warm, cold)
  // The shared tiny carries what the toolkit uses and what the page now does.
  ok(
    Object.values(warm.shared!).some((text) =>
      /twice.*thrice|thrice.*twice/s.test(text)
    ),
  )
})

test('a compile that builds the worker keeps what the pages share as one that does not', async () => {
  let npm = registry(tiny())
  let both = {
    ...ask,
    files: { ...ask.files, 'worker.ts': 'export default {}' },
    worker: { entry: 'worker.ts', flags: [], carry: [] },
  }
  forget()
  let options = { get: npm.get, timing: true }
  await compile(both, catalog, 'https://yaks.test', options)
  let pages = await compile(
    { ...both, worker: undefined },
    catalog,
    'https://yaks.test',
    options,
  )
  equal([pages.timing!.carried, pages.timing!.hits], [0, 1])
})

test('a change to one toolkit package analyses only that package again', async () => {
  let other = (body: string) => ({
    files: {
      'package.json': JSON.stringify({ exports: { '.': './mod.js' } }),
      'mod.js': body,
    },
    dependencies: { tiny: '1.0.0' },
    version: `sha256:${'b'.repeat(64)}`,
  })
  let two: Catalog = {
    ...catalog,
    '@yaks/other': other("export { thrice } from 'tiny'"),
  }
  let both = {
    ...ask,
    files: {
      'package.json': JSON.stringify({
        dependencies: { '@yaks/kit': 'platform', '@yaks/other': 'platform' },
      }),
      'main.ts': "import { kit } from '@yaks/kit'\n" +
        "import { thrice } from '@yaks/other'\nconsole.log(thrice(kit))",
    },
  }
  // Each build the analysis keeps, as the shelf is handed it.
  let builds = memory()
  let kept: { reads?: string[]; value?: { modules?: unknown } }[] = []
  let shelves = {
    packages: memory(),
    builds: {
      ...builds,
      put: (key: string, bytes: Uint8Array<ArrayBuffer>) => {
        if (key.startsWith('analysis/')) {
          kept.push(JSON.parse(new TextDecoder().decode(bytes)))
        }
        builds.put(key, bytes)
      },
    },
  }
  let options = { get: registry(tiny()).get, shelves }
  forget()
  await compile(both, two, 'https://yaks.test', options)
  kept = []
  two['@yaks/other'] = other("export { thrice } from 'tiny'\nexport let o = 1")
  let edited = await compile(both, two, 'https://yaks.test', options)
  equal(edited.errors, [])
  // What was analysed again, but for the whole that joins every half.
  let again = kept.filter((entry) => entry.reads && !entry.value?.modules)
  ok(again.length > 0)
  let kit = (entry: { reads?: string[] }) =>
    entry.reads!.some((path) => path.startsWith('node_modules/@yaks/kit/'))
  equal(again.filter(kit), [])
})
