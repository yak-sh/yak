// The imports of a release's pages that no browser could resolve. A bare
// specifier loads only where the page's map names it, and one missing stops
// the page before it runs a line, so the release is refused instead. Both
// ways of building a release say it in these words: the bundle compile as
// esbuild meets each import (./shared.ts `external`), and a release of
// modules (./host/hashed.ts) by walking what its pages load.
import { packageOf, resolved } from './graph.ts'
import { specifiersOf } from './link.ts'
import { covers, loaded, mapped } from './plan.ts'

/** npm packages a page must hold one instance of, which the platform serves
 * beside its own. */
export let singletons = [
  'preact',
  '@preact/signals',
  '@preact/signals-core',
  'react',
  'react-dom',
]

/** Why `spec` cannot be served, given every specifier that is (`offered`),
 * or undefined for one that is or that is not the platform's to serve.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   unserved('@yaks/md/away', ['@yaks/md', '@yaks/ui']),
 *   "@yaks/md/away: the platform's @yaks/md has no such browser export; it " +
 *     'exports @yaks/md. Import one of those, or deploy again once the ' +
 *     "platform's @yaks/md exports it",
 * )
 * assertEquals(unserved('@yaks/md', ['@yaks/md']), undefined)
 * assertEquals(unserved('left-pad', []), undefined)
 * ```
 */
export let unserved = (
  spec: string,
  offered: readonly string[],
): string | undefined => {
  if (offered.includes(spec)) return
  let name = packageOf(spec) ?? ''
  if (!spec.startsWith('@yaks/') && !singletons.includes(name)) return
  let served = offered.filter((s) => packageOf(s) == name).sort()
  return served.length
    ? `${spec}: the platform's ${name} has no such browser export; it ` +
      `exports ${served.join(', ')}. Import one of those, or deploy ` +
      `again once the platform's ${name} exports it`
    : `${spec}: missing browser package in the platform catalog; add ` +
      `"${name}": ${
        spec.startsWith('@yaks/') ? '"platform"' : '"<npm version range>"'
      } to package.json dependencies, or map ${spec} in the import map ` +
      'of every page that loads this script'
}

/** What an HTML file loads: its module scripts by path from the app's root,
 * the bare specifiers its inline ones import, and its import map's keys. */
export type Page = {
  path: string
  scripts: string[]
  specs: string[]
  map: string[]
}

let INLINE =
  /<script\b(?=[^>]*\btype\s*=\s*["']?module\b)(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script/gi

/** Read what the HTML file at `path` loads. Markup in a comment loads
 * nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   pageLoads('a/index.html', `<script type=module src=main.ts></script>` +
 *     `<!-- <script type=module src=old.ts></script> -->` +
 *     `<script type="module">import './b.ts'; import '@yaks/md'</script>`),
 *   {
 *     path: 'a/index.html',
 *     scripts: ['a/main.ts', 'a/b.ts'],
 *     specs: ['@yaks/md'],
 *     map: [],
 *   },
 * )
 * ```
 */
export let pageLoads = (path: string, html: string): Page => {
  html = html.replace(/<!--[\s\S]*?-->/g, '')
  let inline = [...html.matchAll(INLINE)].flatMap(([, code]) =>
    specifiersOf(code)
  )
  return {
    path,
    scripts: [
      ...loaded(path, html),
      ...inline.filter((s) => /^\.\.?\//.test(s)).map((s) => resolved(path, s)),
    ],
    specs: inline.filter((s) => packageOf(s)),
    map: mapped(html),
  }
}

/** Each import `pages` reach that cannot be served, as the file importing it
 * and why, by file. `imports` is every specifier the pages' map names;
 * `links` is what a script imports, statically or by `import()`: another
 * script as `./<path>` from the app's root, or a bare specifier; `starts`
 * the scripts it starts as module workers, which no page's own map reaches.
 * A script no page loads, such as a test, is not judged.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let links: Record<string, string[]> = {
 *   'main.ts': ['./lib.ts', '@yaks/md'],
 *   'lib.ts': ['@yaks/ui'],
 *   'main_test.ts': ['@yaks/testing'],
 * }
 * let page = { path: 'index.html', scripts: ['main.ts'], specs: [], map: [] }
 * let judge = (map: string[]) =>
 *   unservedIn([{ ...page, map }], ['@yaks/md'], (p) => links[p] ?? [], () => [])
 *     .map(([file]) => file)
 * assertEquals(judge([]), ['lib.ts'])
 * assertEquals(judge(['@yaks/ui']), [])
 * ```
 */
export let unservedIn = (
  pages: Page[],
  imports: readonly string[],
  links: (path: string) => readonly string[],
  starts: (path: string) => readonly string[],
): [file: string, why: string][] => {
  let found = new Map<string, [string, string]>()
  let started = new Set<string>()
  let queue = [...pages]
  // A worker joins the queue as a page of its own, with no map.
  for (let { path, scripts, specs, map } of queue) {
    let judge = (from: string, spec: string) => {
      if (covers(map, spec)) return
      let why = unserved(spec, imports)
      if (why) found.set(`${from}\0${spec}`, [from, why])
    }
    for (let spec of specs) judge(path, spec)
    let seen = new Set(scripts)
    for (let script of seen) {
      for (let to of links(script)) {
        if (to.startsWith('./')) seen.add(to.slice(2))
        else if (packageOf(to)) judge(script, to)
      }
      for (let worker of starts(script)) {
        if (started.has(worker)) continue
        started.add(worker)
        queue.push({ path: worker, scripts: [worker], specs: [], map: [] })
      }
    }
  }
  return [...found.values()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}
