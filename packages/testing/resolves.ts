// Where a checkout's own manifests send an import, so what deno resolved
// before (./deps.ts `remembered`) outlives a change that cannot move it.
// Nothing is imported here: the installer reads this before node_modules
// exists (bin/workspace-dependencies.ts).

type Manifest = { name?: string; exports?: unknown }

/// exported({ name: '@y/a', exports: { '.': './mod.ts', './b': './b.ts' } }, 'file:///r/a/') -> [['@y/a', 'file:///r/a/mod.ts'], ['@y/a/b', 'file:///r/a/b.ts']]
/// exported({ name: 'a', exports: './mod.ts' }, 'file:///r/a/') -> [['a', 'file:///r/a/mod.ts']]
/// exported({ name: 'a', exports: { '.': { import: './mod.js' } } }, 'file:///r/a/') -> []
/** What each specifier of a package names, for its exports that are one
 * file whatever the condition; `dir` is the package's directory URL. */
export let exported = (
  { name, exports = {} }: Manifest,
  dir: string,
): [string, string][] =>
  Object.entries(typeof exports == 'string' ? { '.': exports } : exports ?? {})
    .flatMap(([sub, to]) =>
      typeof to == 'string'
        ? [[name + sub.slice(1), new URL(to, dir).href]]
        : []
    )

/// internal({ '#p': { bun: '@y/bun/a', node: '@y/node/a' } }, { '@y/node/a': 'file:///n/a.ts' }) -> { '#p': 'file:///n/a.ts' }
/// internal({ '#p': { deno: './a.ts', node: '@y/node/a' } }) -> { '#p': './a.ts' }
/** A package.json's `imports` as Deno resolves them, for an import map where
 * there is no node_modules to find another package's target in. `to` says
 * where each such name is. */
export let internal = (
  own: Record<string, string | Record<string, string>> = {},
  to: Record<string, string> = {},
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(own).flatMap(([name, target]) => {
      let hit = typeof target == 'string'
        ? target
        : Object.entries(target).find(([condition]) =>
          ['deno', 'node', 'import', 'default'].includes(condition)
        )?.[1]
      return hit ? [[name, to[hit] ?? hit]] : []
    }),
  )

/// member(['packages/*', 'raycast'], 'packages/a') -> true
/// member(['packages/*'], 'packages/a/b') -> false
/// member(['raycast'], 'raycast') -> true
/** Whether a directory is one of a workspace's packages. */
export let member = (workspaces: string[], dir: string): boolean =>
  workspaces.some((w) =>
    w.endsWith('/*')
      ? dir.slice(0, dir.lastIndexOf('/') + 1) == w.slice(0, -1)
      : dir == w
  )

/// bare('@yaks/fp') -> true
/// bare('./a.ts') -> false
/// bare('node:fs') -> false
/** Whether a specifier is a name that configuration resolves. */
export let bare = (specifier = ''): boolean =>
  !!specifier && !/^(?:\.{0,2}\/|[a-z][\w+.-]*:)/.test(specifier)

// What a manifest or config says that resolves nothing.
let PROSE = [
  'version',
  'description',
  'keywords',
  'license',
  'scripts',
  'files',
  'tasks',
  'fmt',
  'lint',
]

let without = (text: string, names: string[]): string => {
  try {
    let all = JSON.parse(text)
    for (let n of names) delete all[n]
    return JSON.stringify(all)
  } catch {
    return text
  }
}

/// deciding('a/package.json', '{"name":"a","version":"1"}') -> '{"name":"a"}'
/// deciding('deno.lock', '{"npm":{},"workspace":{"members":{}}}') -> '{"npm":{}}'
/// deciding('pnpm-lock.yaml', 'v: 1\n\nimporters:\n\n  a:\n    x: 1\n\npackages:\n  y: 2\n') -> 'v: 1\n\npackages:\n  y: 2\n'
/// deciding('a.json', '{"version":"1"}') -> '{"version":"1"}'
/** What in a file of data decides how imports resolve. A lock lists what
 * each workspace package depends on, which that package's own manifest says
 * and is compared by; the rest of it is what those resolve to. */
export let deciding = (path: string, text: string): string => {
  let file = path.slice(path.lastIndexOf('/') + 1)
  return file == 'package.json' || file == 'deno.json'
    ? without(text, PROSE)
    : file == 'deno.lock'
    ? without(text, ['workspace'])
    : file == 'pnpm-lock.yaml' || file == 'lock.yaml'
    ? text.replace(/^importers:\n(?:[ \t].*\n|\n)*/m, '')
    : text
}
