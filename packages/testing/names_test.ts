import { naming } from './names.ts'
import { equal, test } from './mod.ts'

// A checkout of modules by their text, and the graph deno resolves of it:
// each relative specifier a module imports or re-exports.
let checkout = (files: Record<string, string>) => {
  let url = (f: string) => new URL(f, `file://${Deno.cwd()}/`).href
  let info = {
    modules: Object.entries(files).map(([f, text]) => ({
      specifier: url(f),
      dependencies: [
        ...text.matchAll(/(?:from |import\()'(\.\/[^']+)'/g),
      ].map(([, s]) => ({
        specifier: s,
        code: { specifier: url(s.slice(2)) },
      })),
    })),
    redirects: {},
  }
  let tests = Object.keys(files).filter((f) => f.endsWith('_test.ts'))
  let named = (edited: Record<string, string[]>) =>
    naming(info, tests, edited, (p) => files[p])
  return Object.assign(
    (edited: Record<string, string[]>) =>
      Object.fromEntries(named(edited).near),
    {
      words: (edited: Record<string, string[]>) =>
        Object.fromEntries(
          [...named(edited).words].map(([f, w]) => [f, [...w].sort()]),
        ),
    },
  )
}
let near = checkout({
  'a.ts': 'export let f = () => 1\nexport let h = () => 2',
  'b.ts':
    "import { f } from './a.ts'\nexport let g = () =>\n  f() + 1\nexport let k = 3",
  'mod.ts': "export * from './b.ts'\nexport { f as eff } from './a.ts'",
  'direct_test.ts': "import { f } from './a.ts'",
  'barrel_test.ts': "import { eff, g } from './mod.ts'",
  'whole_test.ts': "import * as a from './a.ts'\na.f()",
  'other_test.ts': "import { k } from './b.ts'",
  'typed_test.ts': "import type { f } from './a.ts'",
  // A test that sets its stage before loading what it tests.
  'staged_test.ts': "import './b.ts'\nlet { f: run } = await import('./a.ts')",
  'loaded_test.ts': "let a = await import('./a.ts')\na.f()",
})

test('a file naming an edited declaration, or one naming it, is as near as the steps between', () => {
  equal(near({ 'a.ts': ['f'] }), {
    'direct_test.ts': 0,
    'whole_test.ts': 0,
    'barrel_test.ts': 0,
    'staged_test.ts': 0,
    'loaded_test.ts': 0,
  })
  equal(near({ 'a.ts': ['h'] }), {})
  equal(near({ 'b.ts': ['g'] }), { 'barrel_test.ts': 0 })
})

test('an edit of top-level code is nearer to direct importers than to users of re-exports', () => {
  equal(near({ 'a.ts': ['*'] }), {
    'direct_test.ts': 0,
    'whole_test.ts': 0,
    'barrel_test.ts': 1,
    'staged_test.ts': 0,
    'loaded_test.ts': 0,
  })
  equal(near({ 'b.ts': ['*'] }), { 'barrel_test.ts': 1, 'other_test.ts': 0 })
})

test('a file naming a declaration that says an edited one is a step from it', () => {
  let stepped = checkout({
    'a.ts': 'export let f = () => 1',
    'b.ts': "import { f } from './a.ts'\nexport let g = () => f()",
    'g_test.ts': "import { g } from './b.ts'",
  })
  equal(stepped({ 'a.ts': ['f'] }), { 'g_test.ts': 1 })
})

test('a file naming edited code says it by its own words, and by its declarations saying them', () => {
  let said = checkout({
    'a.ts': 'export let f = () => 1\nexport let h = () => 2',
    'f_test.ts':
      "import { f as eff, h } from './a.ts'\nlet twice = () =>\n  eff() + eff()\nlet other = () => h()",
    'whole_test.ts': "import * as a from './a.ts'\na.f()",
  })
  equal(said.words({ 'a.ts': ['f'] }), {
    'f_test.ts': ['eff', 'twice'],
    'whole_test.ts': ['a.f'],
  })
  equal(said.words({ 'a.ts': ['*'] }), {})
})
