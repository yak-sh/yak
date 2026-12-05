import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { packModules, Unpackable } from './pack.ts'

// A pack of `modules` from `roots`, run: each file loads as the page would
// load it from the app's root, bare specifiers and what the pack leaves out
// from `outside`.
let run = async (
  roots: string[],
  modules: Record<string, string>,
  outside: Record<string, string> = {},
) => {
  let { entries, files } = await packModules({ roots, modules })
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
  assertEquals(main.includes('n = 2'), true)
})

test('two roots share one instance of what both import', async () => {
  let got = await run(['a.ts', 'b.ts'], {
    'a.ts': "import { box } from './box.ts'\nbox.n++\nexport let a = box",
    'b.ts': "import { box } from './box.ts'\nexport let b = box",
    'box.ts': 'export let box = { n: 0 }',
  })
  assertEquals(got['a.ts'].a, got['b.ts'].b)
})

test('what the pack does not hold is imported by its path from the root', async () => {
  let { entries, files } = await packModules({
    roots: ['views/main.ts'],
    modules: {
      'views/main.ts':
        "import data from '../data.json' with { type: 'json' }\n" +
        "import { c } from '../api/client.js'\nexport let x = [data, c]",
    },
  })
  let main = files[entries['views/main.ts']]
  assertEquals(main.includes('"./data.json"'), true, main)
  assertEquals(main.includes('"./api/client.js"'), true, main)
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
  let u = new Function(
    'import_meta_url',
    main.replaceAll('import.meta.url', 'import_meta_url')
      .replace(/export\s*\{[^}]*\};?/, 'return u'),
  )(`${base}pack-0.js?v=x`)
  assertEquals(u, '/box/deep/grow.ts')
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
