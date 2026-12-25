import { choose } from './choose.ts'
import { note, survey, WIDE } from './deps.ts'
import { equal, test } from './mod.ts'

let unchanged = await choose(['missing_test.ts'], { changed: [] })

test('no changed paths selects no tests without needing a dependency graph or cache', () => {
  equal(unchanged.run, [])
  equal(unchanged.keys.size, 0)
  equal(unchanged.reaches(['missing_test.ts']), false)
})

// A survey of tests importing a.ts directly or through relay.ts.
let importing = async (tests: string[], indirect: string[] = []) => {
  let url = (f: string) => new URL(f, `file://${Deno.cwd()}/`).href
  let imports = (file: string, from: string) => ({
    specifier: url(file),
    dependencies: [{
      specifier: './' + from,
      code: { specifier: url(from) },
    }],
  })
  return (await survey([...tests, 'a.ts', 'relay.ts'], () =>
    Promise.resolve({
      modules: [
        ...tests.map((f) =>
          imports(f, indirect.includes(f) ? 'relay.ts' : 'a.ts')
        ),
        imports('relay.ts', 'a.ts'),
        { specifier: url('a.ts'), dependencies: [] },
      ],
      redirects: {},
    })))!
}

test('selection uses the supplied command snapshot and keys the files it reaches', async () => {
  let files = ['a_test.ts', 'unrelated_test.ts']
  let s = await importing(files.slice(0, 1))
  let asked: string[][] = []
  let selected = await choose(files, {
    changed: ['a.ts'],
    all: true,
    inspect: (paths) => {
      asked.push(paths)
      return Promise.resolve(s)
    },
  })
  equal(asked, [files])
  equal(selected.run, ['a_test.ts'])
  equal(selected.reaches(['a.ts']), true)
  equal([...selected.keys.keys()], ['a_test.ts'])
})

test('what a file read is known only as this version of it read it, not as another did', async () => {
  let s = await importing(['a_test.ts'])
  let reads = `${await Deno.makeTempDir()}/reads.json`
  let read = async () =>
    (await choose(['a_test.ts'], {
      all: true,
      observed: true,
      reads,
      inspect: () => Promise.resolve(s),
    })).read('a_test.ts')
  let { keys } = await choose(['a_test.ts'], {
    all: true,
    inspect: () => Promise.resolve(s),
  })
  // As the file read before a test reading a generated page was added to it.
  note({ 'a_test.ts': ['a.ts'] }, reads, { 'a_test.ts': 'its last version' })
  equal(await read(), undefined)
  note({ 'a_test.ts': ['a.ts'] }, reads)
  equal(await read(), undefined)
  note({ 'a_test.ts': ['a.ts'] }, reads, {
    'a_test.ts': keys.get('a_test.ts')!,
  })
  equal(await read(), ['a.ts'])
})

test('a workspace-wide change keeps its own tests within the local budget', async () => {
  let { within } = await import('./choose.ts')
  equal(within(['a', 'b', 'c'], () => 0, () => 10, 20), ['a', 'b'])
})

test('a test file the change edits runs whatever it costs, and what is left of the budget holds the rest', async () => {
  let files = ['slow_test.ts', 'b_test.ts', 'c_test.ts']
  let s = await importing(files, files)
  let cost = (f: string) => ({ 'slow_test.ts': 50 })[f] ?? 10
  let selected = await choose(files, {
    changed: ['a.ts', 'slow_test.ts'],
    all: true,
    budget: 65,
    cost,
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, ['slow_test.ts', 'b_test.ts'])
  equal(selected.beyond, 1)
})

test("a change's edited tests come first, the cheapest first, then its other own files", async () => {
  let files = ['README.md', 'a_test.ts', 'quick_test.ts', 'slow_test.ts']
  let s = await importing(files)
  let selected = await choose(files, {
    changed: ['a.ts', 'README.md', 'slow_test.ts', 'quick_test.ts'],
    all: true,
    budget: 0,
    consumerBudget: 0,
    cost: (f) => f == 'slow_test.ts' ? 50 : 1,
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run.slice(0, 2), ['quick_test.ts', 'slow_test.ts'])
  equal(selected.run.slice(2).sort(), ['README.md', 'a_test.ts'])
  equal(selected.own.toSorted(), files)
})

test('a direct test still runs when its estimated cost exceeds the entire budget', async () => {
  let files = ['a_test.ts', 'farther_test.ts']
  let s = await importing(files, ['farther_test.ts'])
  let selected = await choose(files, {
    changed: ['a.ts'],
    all: true,
    budget: 6,
    cost: (f) => f == 'a_test.ts' ? 7 : 1,
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, ['a_test.ts'])
  equal(selected.beyond, 1)
})

test('a broad change keeps its edited tests and leaves excess direct consumers to CI', async () => {
  let files = ['own_test.ts', 'direct_test.ts', 'expensive_test.ts']
  let s = await importing(files)
  let selected = (budget?: number) =>
    choose(files, {
      changed: ['a.ts', 'own_test.ts'],
      all: true,
      budget,
      consumerBudget: 3,
      cost: (f) => f == 'expensive_test.ts' ? 3 : 1,
      inspect: () => Promise.resolve(s),
    })
  let local = await selected(1)
  equal(local.run, files.slice(0, 2))
  equal(local.beyond, 1)
  equal((await selected()).run, files)
})

test('a test loading the change through a whole platform stays with the full suite', async () => {
  let url = (file: string) => new URL(file, `file://${Deno.cwd()}/`).href
  let module = (file: string, links: string[] = []) => ({
    specifier: url(file),
    dependencies: links.map((path) => ({
      specifier: './' + path,
      code: { specifier: url(path) },
    })),
  })
  let files = ['near_test.ts', 'platform_test.ts']
  let many = Array.from({ length: WIDE }, (_, i) => `unit-${i}.ts`)
  let inspect = () =>
    survey(files, () =>
      Promise.resolve({
        modules: [
          module('near_test.ts', ['a.ts']),
          module('platform_test.ts', ['kernel.ts']),
          module('kernel.ts', ['a.ts', ...many]),
          module('a.ts'),
          ...many.map((file) => module(file)),
        ],
        redirects: {},
      }))
  let picked = await choose(files, {
    changed: ['a.ts'],
    all: true,
    cost: () => 1,
    budget: 10,
    inspect,
  })
  equal(picked.run, ['near_test.ts'])
  equal([...picked.keys.keys()], ['near_test.ts'])
  equal(picked.beyond, 1)
})

test('a shared runner edit exercises a file even when it imports none of the runner', async () => {
  let files = ['a_test.ts']
  let s = await importing(files)
  let picked = await choose(files, {
    changed: ['relay.ts'],
    runner: ['relay.ts'],
    all: true,
    cost: () => 1,
    budget: 1,
    inspect: () => Promise.resolve(s),
  })
  equal(picked.run, files)
})

test('a test importing an edited declaration through a re-export still runs when the budget is spent', async () => {
  let files = ['page_test.ts', 'other_test.ts']
  let s = await importing(files, files)
  let source = (f: string) =>
    ({
      'relay.ts': "export { page } from './a.ts'",
      'page_test.ts': "import { page } from './relay.ts'",
    })[f]
  let selected = await choose(files, {
    changed: ['a.ts'],
    all: true,
    budget: 0,
    cost: () => 1,
    edits: { 'a.ts': ['page'] },
    source,
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, ['page_test.ts'])
  equal(selected.beyond, 1)
})

test('a test of code calling an edited declaration comes before cheaper farther consumers', async () => {
  let files = ['page_test.ts', 'b_test.ts', 'c_test.ts']
  let s = await importing(files, files)
  let source = (f: string) =>
    ({
      'relay.ts':
        "import { render } from './a.ts'\nexport let page = () => render()",
      'page_test.ts': "import { page } from './relay.ts'",
    })[f]
  let chosen = (edits?: Record<string, string[]>) =>
    choose(files, {
      changed: ['a.ts'],
      all: true,
      budget: 30,
      cost: (f) => f == 'page_test.ts' ? 30 : 10,
      edits,
      source,
      inspect: () => Promise.resolve(s),
    })
  equal((await chosen()).run, ['b_test.ts', 'c_test.ts'])
  equal((await chosen({ 'a.ts': ['render'] })).run, ['page_test.ts'])
})

test('a test reaching an edited local helper through a public declaration competes for the budget', async () => {
  let files = ['page_test.ts', 'other_test.ts']
  let s = await importing(files)
  let texts: Record<string, string> = {
    'a.ts': 'let links = () => []\nexport let page = () => links()',
    'page_test.ts': "import { page } from './a.ts'",
    'other_test.ts': "import { other } from './a.ts'",
  }
  let select = (budget: number) =>
    choose(files, {
      changed: ['a.ts'],
      all: true,
      budget,
      cost: () => 1,
      edits: { 'a.ts': ['links'] },
      source: (f) => texts[f],
      inspect: () => Promise.resolve(s),
    })
  equal((await select(0)).run, [])
  equal((await select(1)).run, ['page_test.ts'])
})

test('a test of a public wrapper in the same module competes for the budget', async () => {
  let files = ['direct_test.ts', 'wrapper_test.ts']
  let s = await importing(files)
  let texts: Record<string, string> = {
    'a.ts': 'export let leaf = () => 1\n' +
      'let helper = () => leaf()\nexport let wrapper = () => helper()',
    'direct_test.ts': "import { leaf } from './a.ts'",
    'wrapper_test.ts': "import { wrapper } from './a.ts'",
  }
  let selected = await choose(files, {
    changed: ['a.ts'],
    all: true,
    budget: 0,
    cost: () => 1,
    edits: { 'a.ts': ['leaf'] },
    source: (f) => texts[f],
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, ['direct_test.ts'])
  equal(selected.beyond, 1)
})

test('directory reads stay in the run and computed imports compete by distance', async () => {
  let files = ['other_test.ts', 'loader_test.ts', 'listing_test.ts']
  let s = await importing([...files, 'loaded.ts'], files)
  let dir = await Deno.makeTempDir()
  try {
    let reads = `${dir}/reads.json`
    note(
      { 'loader_test.ts': ['loaded.ts'], 'listing_test.ts': ['fixtures'] },
      reads,
    )
    let pick = (budget: number) =>
      choose(files, {
        changed: ['a.ts', 'fixtures/new.json'],
        all: true,
        observed: true,
        reads,
        budget,
        cost: () => 1,
        edits: { 'a.ts': ['links'] },
        inspect: () => Promise.resolve(s),
      })
    equal((await pick(0)).run, ['listing_test.ts'])
    equal((await pick(2)).run, ['listing_test.ts', 'loader_test.ts'])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a file read for itself stays in the run; one read in a set, or a listing an edit leaves alone, competes', async () => {
  let files = ['fixture_test.ts', 'bundle_test.ts', 'listing_test.ts']
  let s = await importing([...files, 'loaded.ts'], files)
  let dir = await Deno.makeTempDir()
  try {
    let reads = `${dir}/reads.json`
    let kit = Array.from({ length: 8 }, (_, i) => `kit/${i}.css`)
    note({
      'fixture_test.ts': ['kit/0.css'],
      'bundle_test.ts': kit,
      'listing_test.ts': ['kit'],
    }, reads)
    let pick = async (listed: string[]) =>
      (await choose(files, {
        changed: ['kit/0.css'],
        listed,
        all: true,
        observed: true,
        reads,
        budget: 0,
        cost: () => 1,
        inspect: () => Promise.resolve(s),
      })).run
    equal(await pick([]), ['fixture_test.ts'])
    equal(await pick(['kit/0.css']), ['fixture_test.ts', 'listing_test.ts'])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a file many files read is read by what they share, and competes', async () => {
  let files = Array.from({ length: 8 }, (_, i) => `kernel${i}_test.ts`)
  let s = await importing(files, files)
  let dir = await Deno.makeTempDir()
  try {
    let reads = `${dir}/reads.json`
    let pick = async (readers: number) => {
      note(
        Object.fromEntries(
          files.map((f, i) => [f, i < readers ? ['public/report.js'] : []]),
        ),
        reads,
      )
      return (await choose(files, {
        changed: ['public/report.js'],
        all: true,
        observed: true,
        reads,
        budget: 0,
        cost: () => 1,
        inspect: () => Promise.resolve(s),
      })).run
    }
    equal(await pick(7), files.slice(0, 7))
    equal(await pick(8), [])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a file kept only for naming edited code runs the tests that say it', async () => {
  let files = ['page_test.ts', 'setup_test.ts']
  let s = await importing(files)
  let source = (f: string) =>
    ({
      'page_test.ts': [
        "import { page, other } from './a.ts'",
        "test('shows the page', () => page())",
        "test('shows the other', () => other())",
      ].join('\n'),
      'setup_test.ts': "import { page } from './a.ts'\nawait page()",
    })[f]
  let { run, cases } = await choose(files, {
    changed: ['a.ts'],
    all: true,
    budget: 0,
    cost: () => 1,
    edits: { 'a.ts': ['page'] },
    source,
    inspect: () => Promise.resolve(s),
  })
  equal(run, files)
  equal(Object.fromEntries(cases), { 'page_test.ts': ['shows the page'] })
})

test('an edited test runs its changed cases and its cases naming changed source', async () => {
  let files = ['page_test.ts']
  let s = await importing(files)
  let selected = await choose(files, {
    changed: ['a.ts', 'page_test.ts'],
    all: true,
    budget: 0,
    edits: { 'a.ts': ['render'] },
    changedCases: { 'page_test.ts': ['edited'] },
    source: () =>
      [
        "import { render } from './a.ts'",
        "test('source changed', () => render())",
        "test('edited', () => 1)",
        "test('unaffected', () => 2)",
      ].join('\n'),
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, files)
  equal(selected.cases.get(files[0]), ['edited', 'source changed'])
})

test('an edit inside one declaration of a shared module keeps only the direct tests naming it', async () => {
  let files = ['page_test.ts', 'other_test.ts']
  let s = await importing(files)
  let source = (f: string) =>
    ({
      'page_test.ts': "import { page } from './a.ts'",
      'other_test.ts': "import { other } from './a.ts'",
    })[f]
  let chosen = (edits: Record<string, string[]>) =>
    choose(files, {
      changed: ['a.ts'],
      all: true,
      budget: 0,
      cost: () => 1,
      edits,
      source,
      inspect: () => Promise.resolve(s),
    })
  equal((await chosen({ 'a.ts': ['page'] })).run, ['page_test.ts'])
  equal((await chosen({ 'a.ts': ['page', '*'] })).run, files)
})

test('the test file beside a changed module runs whatever it costs, before the consumers share the budget', async () => {
  let files = ['a_test.ts', 'b_test.ts', 'c_test.ts']
  let s = await importing(files)
  let cost = (f: string) => ({ 'a_test.ts': 500 })[f] ?? 10
  let selected = await choose(files, {
    changed: ['a.ts'],
    all: true,
    budget: 15,
    consumerBudget: 15,
    cost,
    inspect: () => Promise.resolve(s),
  })
  equal(selected.run, ['a_test.ts', 'b_test.ts'])
  equal(selected.beyond, 1)
})

test('a file running only some of its cases is charged for those, leaving the budget to its consumers', async () => {
  let files = ['slow_test.ts', 'b_test.ts', 'c_test.ts']
  let s = await importing(files, files)
  let selected = await choose(files, {
    changed: ['a.ts', 'slow_test.ts'],
    changedCases: { 'slow_test.ts': ['one'] },
    all: true,
    budget: 30,
    cost: (f, cases) => f == 'slow_test.ts' && !cases ? 500 : 10,
    inspect: () => Promise.resolve(s),
  })
  equal([...selected.cases], [['slow_test.ts', ['one']]])
  equal(selected.run, files)
})
