import { assertEquals, assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { stop } from './bundle.ts'
import { packModules, Unpackable } from './pack.ts'

// A pack of `modules` from `roots`, run: each file loads as the page would
// load it from the app's root, bare specifiers and what the pack leaves out
// from `outside`.
let run = async (
  roots: string[],
  modules: Record<string, string>,
  outside: Record<string, string> = {},
  map: { packages?: Record<string, string>; imports?: Record<string, string> } =
    {},
) => {
  let { entries, files } = await packModules({ roots, modules, ...map })
  let urls = new Map<string, string>()
  let load = (text: string): string => {
    let linked = text.replace(
      /(from\s*|import\s*\(?\s*)(['"])([^'"]+)\2/g,
      (_, lead, q, spec) => {
        let at = spec.replace(/^\.\//, '')
        let file = files[at] != null ? files[at] : outside[spec] ?? outside[at]
        if (file == null) throw new Error(`nothing at ${spec}`)
        if (!urls.has(spec)) urls.set(spec, load(file))
        return `${lead}${q}${urls.get(spec)}${q}`
      },
    )
    return `data:text/javascript,${encodeURIComponent(linked)}`
  }
  return Object.fromEntries(
    await Promise.all(
      roots.map(async (
        root,
      ) => [root, await import(load(files[entries[root]]))]),
    ),
  )
}

test("a pack holds the app's own modules and leaves every package bare", async () => {
  let { entries, files } = await packModules({
    roots: ['main.ts'],
    modules: {
      'main.ts':
        "import { n } from './lib/n.ts'\nimport { h } from 'preact'\n" +
        'export let x = h(n)',
      'lib/n.ts': 'export let n = 2',
    },
  })
  let main = files[entries['main.ts']]
  assertEquals(/from\s*['"]preact['"]/.test(main), true)
  assertEquals(main.includes('export let n'), false)
  assertEquals(/=2;/.test(main.replaceAll(' ', '')), true)
})

test('two roots share one instance of what both import', async () => {
  let got = await run(['a.ts', 'b.ts'], {
    'a.ts': "import { box } from './box.ts'\nbox.n++\nexport let a = box",
    'b.ts': "import { box } from './box.ts'\nexport let b = box",
    'box.ts': 'export let box = { n: 0 }',
  })
  assertEquals(got['a.ts'].a, got['b.ts'].b)
})

test('what the pack does not hold is imported by its path from the root, as it was imported', async () => {
  let { entries, files, links } = await packModules({
    roots: ['views/main.ts'],
    modules: {
      'views/main.ts':
        "import data from '../data.json' with { type: 'json' }\n" +
        "import { c } from '../api/client.js'\nexport let x = [data, c]",
    },
  })
  let main = files[entries['views/main.ts']]
  assertEquals(
    /"\.\/data\.json"\s*with\s*\{\s*type:\s*"json"\s*\}/.test(main),
    true,
    main,
  )
  assertEquals(main.includes('"./api/client.js"'), true, main)
  // The page preloads the JSON, which it would otherwise ask for only once
  // the pack had arrived.
  assertEquals(links[entries['views/main.ts']], ['./data.json'])
})

test("a module's URL is its own address, as when it loaded alone", async () => {
  let { entries, files } = await packModules({
    roots: ['main.ts'],
    modules: {
      'main.ts': "export { u } from './deep/u.ts'",
      'deep/u.ts':
        "export let u = new URL('./grow.ts', import.meta.url).pathname",
    },
  })
  let main = files[entries['main.ts']]
  let base = 'https://app.test/box/'
  // Run as served at the app's root: its URL is the pack file's there.
  let served = main.replaceAll(
    'import.meta.url',
    JSON.stringify(`${base}pack-0.js?v=x`),
  )
  let { u } = await import(
    `data:text/javascript,${encodeURIComponent(served)}`
  )
  assertEquals(u, '/box/deep/grow.ts')
})

test("each packed module can change its own URL without changing another's", async () => {
  let { files, entries } = await packModules({
    roots: ['main.ts'],
    modules: {
      'main.ts': "export { change, url } from './deep/u.ts'\n" +
        'export let main = () => import.meta.url',
      'deep/u.ts': 'export let url = () => import.meta?.url\n' +
        'export let change = (at) => { import.meta // comment\n ["url"] = at }',
    },
  })
  let code = files[entries['main.ts']].replaceAll(
    'import.meta.url',
    JSON.stringify('https://app.test/pack-0.js'),
  )
  let built = await import(`data:text/javascript,${encodeURIComponent(code)}`)
  equal(built.url(), 'https://app.test/deep/u.ts')
  built.change('https://example.test/other.ts')
  equal(built.url(), 'https://example.test/other.ts')
  equal(built.main(), 'https://app.test/main.ts')
})

test('a module imported later is in the pack too', async () => {
  let got = await run(['main.ts'], {
    'main.ts': "import { box } from './box.ts'\n" +
      "export let later = () => import('./later.ts')\nexport { box }",
    'later.ts': "import { box } from './box.ts'\nexport let b = box",
    'box.ts': 'export let box = {}',
  })
  assertEquals((await got['main.ts'].later()).b, got['main.ts'].box)
})

test('a module importing a URL it makes whole is packed', async () => {
  let { files } = await packModules({
    roots: ['main.ts'],
    modules: {
      'main.ts': "export let c = () => import(new URL('api/client.js', " +
        'document.baseURI).href)',
    },
  })
  assertEquals(Object.keys(files), ['pack-0.js'])
})

test('modules that compute an import or read import.meta beyond its url are not packed', async () => {
  for (
    let line of [
      'export let f = (n) => import(`./v/${n}.ts`)',
      'export let r = import.meta.resolve("./x.ts")',
      'export let r = import.meta.url$extra',
    ]
  ) {
    await assertRejects(
      () =>
        packModules({
          roots: ['main.ts'],
          modules: { 'main.ts': "import './x.ts'", 'x.ts': line },
        }),
      Unpackable,
    )
  }
})

test('the packages its map names are packed too, shedding what the page never uses', async () => {
  let M = 'https://yaks.app/__m/'
  let { entries, files, links } = await packModules({
    roots: ['main.ts'],
    modules: {
      'main.ts': "import { used } from 'kit'\nimport { x } from 'other'\n" +
        'export let y = [used(), x]',
    },
    packages: {
      [`${M}k1.js`]: "export { used, unused } from './k2.js'",
      [`${M}k2.js`]: 'export let used = () => "USED"\n' +
        'export let unused = () => "UNUSED"\n' +
        'export let at = new URL("./f.png", import.meta.url).href',
    },
    imports: { kit: `${M}k1.js`, other: `${M}o.js` },
  })
  let main = files[entries['main.ts']]
  equal([main.includes('USED'), main.includes('UNUSED')], [true, false])
  equal(links[entries['main.ts']], ['other'])
})

test('a package module importing what its caller names is packed', async () => {
  let { files } = await packModules({
    roots: ['main.ts'],
    modules: { 'main.ts': "export { load } from 'kit'" },
    packages: {
      'https://yaks.app/__m/k.js': 'export let load = (e) => import(e)',
    },
    imports: { kit: 'https://yaks.app/__m/k.js' },
  })
  assertEquals(Object.keys(files), ['pack-0.js'])
})

test("a package module's URL is still its own address", async () => {
  let got = await run(
    ['main.ts'],
    {
      'main.ts': "export { at } from 'kit'",
    },
    {},
    {
      packages: {
        'https://yaks.app/__m/k.js':
          'export let at = new URL("./f.png", import.meta.url).href',
      },
      imports: { kit: 'https://yaks.app/__m/k.js' },
    },
  )
  equal(got['main.ts'].at, 'https://yaks.app/__m/f.png')
})

test('a module imported by a path a compile finds it at is in the pack', async () => {
  let got = await run(['main.ts'], {
    'main.ts': "export { n } from './lib/n'\nexport { m } from './ui'",
    'lib/n.ts': 'export let n = 1',
    'ui/index.ts': 'export let m = 2',
  })
  equal([got['main.ts'].n, got['main.ts'].m], [1, 2])
})

test('a pack may load anything only where the app computes what it imports', async () => {
  let at = 'https://yaks.test/__m/fp.js'
  let later = async (main: string, more: Record<string, string> = {}) => {
    let { files, entries, later } = await packModules({
      roots: ['main.ts'],
      modules: { 'main.ts': `import { load } from 'fp'\n${main}`, ...more },
      packages: { [at]: 'export let load = (at) => import(at)' },
      imports: { fp: at },
    })
    assertEquals(/import\(\w+\)/.test(Object.values(files).join('')), true)
    return later?.[entries['main.ts']] ?? []
  }
  let client = "import(new URL('api/client.js', document.baseURI).href)"
  assertEquals(await later(`export let c = () => [load, ${client}]`), [])
  assertEquals(
    await later(`export let c = () => [load, ${client}, import('md')]`),
    ['md'],
  )
  assertEquals(
    await later(`export let c = () => [load, ${client}]`, {
      'api/client.ts': 'export let own = 1',
    }),
    ['*'],
  )
  assertEquals(
    await later(
      'export let c = (n) => [load, import(new URL(n, document.baseURI).href)]',
    ),
    ['*'],
  )
})

test('modules packed again after an edit make what a first pack of them makes', async () => {
  let job = (n: number, more: Record<string, string> = {}) => ({
    roots: ['main.ts', 'other.ts'],
    modules: {
      'main.ts': "import { n } from './n.ts'\nimport { k } from 'kit'\n" +
        'console.log(n, k)',
      'other.ts': "import { n } from './n.ts'\nconsole.log(n + 1)",
      'n.ts': `export let n = { n: ${n} }`,
      ...more,
    },
    packages: { [`/__m/k${n}.js`]: `export let k = 'kit ${n}'` },
    imports: { kit: `/__m/k${n}.js` },
  })
  let jobs = [
    job(1),
    job(2),
    job(3, { 'other.ts': "import './gone.ts'", 'gone.ts': 'gone()' }),
  ]
  let fresh = []
  for (let one of jobs) {
    await stop()
    fresh.push(await packModules(one))
  }
  // Asked for together, each still gets its own; one refused spoils none.
  let broken = job(4, { 'n.ts': 'export let n = 1\nexport let n = 2' })
  let again = await Promise.all([
    ...jobs.map((one) => packModules(one)),
    packModules(broken).catch((e) => e instanceof Unpackable),
    packModules(jobs[0]),
  ])
  equal(again, [...fresh, true, fresh[0]])
})
