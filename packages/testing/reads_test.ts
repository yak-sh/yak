import { readFile } from '@yaks/file/io'
import { importing } from '@yaks/fp/imports'
import { equal, test, throws } from './mod.ts'
import { inherited, observe } from './reads.ts'
import { affected } from './choose.ts'
import { proof, type Survey, survey } from './deps.ts'

let dir = Deno.makeTempDirSync({ prefix: 'yaks-reads-' })
let fixture = `${dir}/fixture.json`
Deno.writeTextFileSync(fixture, '{}')
let module = new URL('../fp/imports.ts', import.meta.url)
let original = Deno.readTextFileSync
let observed = observe(dir)
observed.mark('one_test.ts')
let contents = Deno.readTextFileSync(new URL(`file://${fixture}`))
let missing = `${dir}/missing`
let error = await throws(() => Deno.readTextFileSync(missing))
observed.mark('two_test.ts')
await readFile(fixture)
let reads = observed.reads()
observed.close()

let modules = observe(
  new URL('../../', import.meta.url).pathname.replace(/\/$/, ''),
)
modules.mark('one_test.ts')
await importing(module.href)
modules.mark('unrelated_test.ts')
modules.mark('two_test.ts')
await importing(module.href)
let loaded = modules.reads()
modules.close()
let at = (name: string) => `${dir}/${name}`
Deno.writeTextFileSync(at('subject.ts'), 'export let x = 1')
Deno.writeTextFileSync(at('still.ts'), 'export let y = 1')
Deno.writeTextFileSync(
  at('caller.ts'),
  "import './still.ts'\nexport let go = () => import('./subject.ts')",
)
let asking = observe(await Deno.realPath(dir))
asking.mark('one_test.ts')
let caller = await import(new URL(`file://${at('caller.ts')}`).href)
await caller.go()
asking.mark('two_test.ts')
await caller.go()
let asked = asking.reads()
asking.close()

// A module that keeps what it loaded its own way, so only the first file to ask
// it makes the `import()`.
let root = await Deno.realPath(dir)
let file = (name: string) => new URL(`file://${root}/${name}`).href
Deno.writeTextFileSync(at('kept.ts'), 'export let k = 1')
Deno.writeTextFileSync(
  at('memo.ts'),
  `let held = new Map()
export let get = () => {
  if (!held.has('k')) held.set('k', import('./kept.ts'))
  return held.get('k')
}`,
)
Deno.writeTextFileSync(at('user.ts'), "export { get } from './memo.ts'")
let sharing = observe(root)
let user = await import(file('user.ts'))
sharing.mark('first_test.ts')
await user.get()
sharing.mark('second_test.ts')
await user.get()
sharing.mark('other_test.ts')
let shared = sharing.reads()
let sharedAsks = sharing.asks()
sharing.close()
// A registry a lazily loaded module fills as it loads, read by a file that never
// loads it.
let fills = new URL('../fp/fills.ts', import.meta.url).href
Deno.writeTextFileSync(
  at('registry.ts'),
  `import { filled, used } from '${fills}'
let held = []
export let register = (entry) => void filled(held).push(entry)
export let entries = () => used(held)`,
)
Deno.writeTextFileSync(
  at('filler.ts'),
  "import { register } from './registry.ts'\nregister('a')",
)
let filling = observe(root)
let registry = await import(file('registry.ts'))
filling.mark('filling_test.ts')
await import(file('filler.ts'))
filling.mark('reader_test.ts')
registry.entries()
filling.mark('idle_test.ts')
let filledBy = filling.reads()
filling.close()
// The graph deno would say of them, each test importing what its name says.
let imports = {
  'first_test.ts': ['user.ts'],
  'second_test.ts': ['user.ts'],
  'other_test.ts': [],
  'user.ts': ['memo.ts'],
  'memo.ts': [],
  'kept.ts': [],
  'reader_test.ts': ['registry.ts'],
  'registry.ts': [],
  'filler.ts': ['registry.ts'],
}
let cwd = Deno.cwd()
let graphed: Survey
Deno.chdir(root)
try {
  for (let [name, to] of Object.entries(imports)) {
    if (name.endsWith('_test.ts')) {
      Deno.writeTextFileSync(name, to.map((t) => `import './${t}'`).join('\n'))
    }
  }
  graphed = (await survey(
    Object.keys(imports),
    () =>
      Promise.resolve({
        redirects: {},
        modules: Object.entries(imports).map(([name, to]) => ({
          specifier: file(name),
          dependencies: to.map((t) => ({
            specifier: `./${t}`,
            code: { specifier: file(t) },
          })),
        })),
      }),
  ))!
} finally {
  Deno.chdir(cwd)
}

let fixtureSurvey = (await survey(
  [fixture],
  () => Promise.resolve({ modules: [], redirects: {} }),
))!
let recorded = reads.get('one_test.ts')!.map((path) => `${dir}/${path}`)
let beforeFixture = await proof(fixtureSurvey, 'key', recorded)
Deno.writeTextFileSync(fixture, '[]')
let afterFixture = await proof(
  (await survey(
    [fixture],
    () => Promise.resolve({ modules: [], redirects: {} }),
  ))!,
  'key',
  recorded,
)
let selectedFixture = affected(fixtureSurvey, [], [], [fixture], recorded)
Deno.removeSync(dir, { recursive: true })

test('observed reads retain fixture paths per file and preserve values and errors', () => {
  equal(contents, '{}')
  equal(error instanceof Deno.errors.NotFound, true)
  equal(reads.get('one_test.ts'), ['fixture.json', 'missing'])
  equal(reads.get('two_test.ts'), ['fixture.json'])
  equal(Deno.readTextFileSync, original)
})

test('computed and cached module loads retain dependency paths for both consumers', () => {
  equal(loaded.get('one_test.ts'), ['packages/fp/imports.ts'])
  equal(loaded.get('unrelated_test.ts'), [])
  equal(loaded.get('two_test.ts'), ['packages/fp/imports.ts'])
})

test('a module asked for by import() is recorded for each file that asks', () => {
  equal(asked.get('one_test.ts'), ['caller.ts', 'subject.ts'])
  equal(asked.get('two_test.ts'), ['subject.ts'])
})

test("what one file made a module keep is a later user's dependency too", () => {
  let depends = inherited(shared, sharedAsks, graphed.loaders)
  let chosen = (name: string) =>
    affected(graphed, [name], [], ['kept.ts'], depends(name), graphed, true)
  equal(shared.get('second_test.ts'), [])
  equal(chosen('first_test.ts'), true)
  equal(chosen('second_test.ts'), true)
  equal(chosen('other_test.ts'), false)
})

test('a registry read depends on the lazy module that filled it', () => {
  let chosen = (name: string) =>
    affected(
      graphed,
      [name],
      [],
      ['filler.ts'],
      filledBy.get(name),
      graphed,
      true,
    )
  equal(filledBy.get('reader_test.ts'), ['filler.ts'])
  equal(chosen('reader_test.ts'), true)
  equal(filledBy.get('idle_test.ts'), [])
})

test('an observed fixture edit invalidates its pass and selects its consumer', () => {
  equal(beforeFixture == afterFixture, false)
  equal(selectedFixture, true)
})
