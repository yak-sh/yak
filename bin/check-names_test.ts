import { equal, test } from '@yaks/testing'
import { retyped, users } from './check-names.ts'

// A checkout of modules by their text, and the graph deno resolves of it.
let base = 'file:///c/'
let files: Record<string, string> = {
  'a.ts': 'export type A = { n: number }\nexport let z = (): number => 1',
  'b.ts': "import type { A } from './a.ts'\n" +
    'export let make = (): A => ({ n: 1 })',
  'mod.ts': "export * from './b.ts'",
  'c.ts': "import { make } from './mod.ts'\nexport let n = make().n",
  'd.ts': "import { n } from './c.ts'\nn.toFixed()",
  'inside.ts': "import { make } from './b.ts'\n" +
    'export let f = (): number => make().n',
  'past.ts': "import { f } from './inside.ts'\nf()",
  'whole.ts': "import * as a from './a.ts'\na.z()",
  'typed.ts': "export let t: import('./a.ts').A = { n: 1 }",
  'later.ts': "let m = await import('./a.ts')\nm.z()",
  'other.ts': "import { z } from './a.ts'\nz()",
  'named.ts': "import * as a from './a.ts'\nexport { a }",
  'far.ts': "import { a } from './named.ts'\na.z()",
}
let info = {
  redirects: {},
  npmPackages: {},
  modules: Object.entries(files).map(([f, text]) => ({
    specifier: base + f,
    dependencies: [...text.matchAll(/(?:from |import\()'\.\/([^']+)'/g)]
      .map(([, to]) => ({
        specifier: `./${to}`,
        code: { specifier: base + to },
      })),
  })),
}
let reached = (names: string[]) =>
  [...users({ 'a.ts': names }, info, (p) => files[p], base)!].sort()

test('a retyped declaration reaches what names it, or a signature saying it', () => {
  equal(reached(['A']), [
    'a.ts',
    'b.ts',
    'c.ts',
    'd.ts',
    'far.ts',
    'inside.ts',
    'later.ts',
    'mod.ts',
    'typed.ts',
  ])
})

test('an importer of other names is not reached', () => {
  equal(reached([]), ['a.ts'])
  equal(reached(['z']), [
    'a.ts',
    'far.ts',
    'later.ts',
    'other.ts',
    'whole.ts',
  ])
})

test('a name is followed only toward a module the check covers', () => {
  let found = users(
    { 'a.ts': ['A'] },
    info,
    (p) => files[p],
    base,
    Infinity,
    (p) => p == 'inside.ts',
  )
  equal([...found!].sort(), ['a.ts', 'b.ts', 'inside.ts'])
})

test('a name used past what a check takes on narrows nothing', () => {
  equal(users({ 'a.ts': ['A'] }, info, (p) => files[p], base, 3), undefined)
})

test('a change to a global reaches what no name says', () => {
  let text = "import type { A } from './a.ts'\n" +
    'declare global { interface Window { a: A } }'
  equal(
    users({ 'a.ts': ['A'] }, info, (p) => p == 'b.ts' ? text : files[p], base),
    undefined,
  )
})

test('an edit no name stands for leaves the check to its importers', () => {
  let was = "export * from './a.ts'\nexport let f = (): number => 1"
  equal(retyped('m.ts', was, was.replace('=> 1', '=> 2')), [])
  equal(retyped('m.ts', was, was + "\nexport * from './b.ts'"), undefined)
  equal(retyped('m.d.ts', was, was), undefined)
})

test('an import brought from elsewhere retypes what says it', () => {
  let was = "import type { A } from './a.ts'\n" +
    'export let f = (a: A): void => {}\nexport let g = (): void => {}'
  equal(retyped('m.ts', was, was.replace('./a.ts', './b.ts')), ['f'])
  let on = "import type { A } from './a.ts'\nexport type { A as B }"
  equal(retyped('m.ts', on, on.replace('./a.ts', './b.ts')), ['B'])
})
