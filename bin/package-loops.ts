// The other part of a publish dry run a change's own run has time for: JSR
// cannot order packages that depend on each other in a loop. The manifests
// say so without copying the workspace, so a change to one is checked here
// (./test-checks.ts). Main's CI still dry-runs every package's publish.
//
//   deno run --allow-read bin/package-loops.ts
import { members } from '@yaks/cli/dependencies'

/// loop({ a: ['b'], b: ['c'], c: [] }) -> undefined
/// loop({ a: ['b'], b: ['c'], c: ['b'] }) -> ['b', 'c', 'b']
/// loop({ a: ['a'] }) -> ['a', 'a']
/** The first dependency loop among packages, from a package back to itself. */
export let loop = (
  deps: Record<string, string[]>,
): string[] | undefined => {
  let clear = new Set<string>()
  let from = (name: string, path: string[]): string[] | undefined => {
    if (path.includes(name)) return [...path.slice(path.indexOf(name)), name]
    if (clear.has(name)) return
    for (let dep of deps[name] ?? []) {
      let found = from(dep, [...path, name])
      if (found) return found
    }
    clear.add(name)
  }
  for (let name of Object.keys(deps)) {
    let found = from(name, [])
    if (found) return found
  }
}

if (import.meta.main) {
  let root = new URL('../', import.meta.url).pathname
  let found = loop(Object.fromEntries(
    members(root).map((dir: string) => {
      let pkg = JSON.parse(Deno.readTextFileSync(`${root}/${dir}/package.json`))
      return [pkg.name ?? dir, Object.keys(pkg.dependencies ?? {})]
    }),
  ))
  if (found) {
    console.error(`packages depend on each other: ${found.join(' -> ')}`)
    Deno.exit(1)
  }
}
