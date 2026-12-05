#!/usr/bin/env -S deno run --allow-read --allow-write=apps/yak-sh-v2,.scratch --allow-net=api.jsr.io --allow-run=deno
// bin/package-map — the @yaks packages, which of the others each one imports,
// read from the workspace, and the version jsr.io holds of each, for the map
// yak.sh draws (apps/yak-sh-v2/packages.json).
//
//   deno run --allow-read --allow-write=apps/yak-sh-v2 --allow-net=api.jsr.io \
//     bin/package-map.ts
//   bin/package-map.ts --imports 0.2.34
//
// An import is a `from '@yaks/<name>…'` or an `import('@yaks/<name>…')` in a
// package's own source. Its tests, benchmarks and test helpers are not what it
// depends on, so they are not read.

import { API } from './jsr.ts'
import { configs, manifest, semver } from './release.ts'
import type { Info } from './tsconfig.ts'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseHTML } from 'linkedom'

let SOURCE = /\.(ts|tsx|js|mjs)$/
let ASIDE = /(_test|_bench)\.(ts|tsx|js)$|\/testing\.ts$|\/node_modules\//

// A comment's example imports are not the file's: `* import { mint } from
// '@yaks/graph'` in a doc comment names a package the file never loads.
let COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm

/// imported("import { a } from '@yaks/graph'\nexport * from '@yaks/vocab/tools'") -> ['graph', 'vocab']
/// imported("let m = await import('@yaks/tui/print')") -> ['tui']
/// imported("/** import { mint } from '@yaks/graph' */\nimport { x } from './graph.ts'") -> []
export let imported = (source: string): string[] => [
  ...new Set(
    [
      ...source.replace(COMMENT, '')
        .matchAll(/(?:from|import\()\s*['"]@yaks\/([a-z0-9-]+)/g),
    ].map((m) => m[1]),
  ),
]

let files = async function* (dir: string): AsyncGenerator<string> {
  for await (let e of Deno.readDir(dir)) {
    let path = `${dir}/${e.name}`
    if (e.isDirectory && e.name != 'node_modules') yield* files(path)
    else if (e.isFile && SOURCE.test(path) && !ASIDE.test(path)) yield path
  }
}

/** One package: its name without the scope, what its package.json says it is,
 * the newest version on jsr.io (null where JSR has none), and the other
 * packages it imports. */
export type Package = {
  name: string
  description: string
  jsr: string | null
  imports: string[]
}

// The newest version jsr.io holds of `@yaks/<name>`, or null when it holds
// none. Only a 404 says that: any other failure is jsr.io's, and is thrown
// rather than drawn as a package that was never published.
let latest = async (
  name: string,
  get: typeof fetch,
): Promise<string | null> => {
  let res = await get(`${API}/scopes/yaks/packages/${name}`)
  if (res.status == 404) return (await res.body?.cancel(), null)
  if (!res.ok) {
    throw new Error(`jsr.io @yaks/${name}: ${res.status} ${await res.text()}`)
  }
  return (await res.json()).latestVersion ?? null
}

/** Every @yaks package in the workspace under `root`, with what it imports
 * and what JSR holds of it. */
export let packages = async (
  root = '.',
  get: typeof fetch = fetch,
): Promise<Package[]> => {
  let out: Package[] = []
  for (let path of await configs(root)) {
    let config = await manifest(path)
    let name = String(config.name ?? '')
    if (!name.startsWith('@yaks/')) continue
    let short = name.slice('@yaks/'.length)
    let said = new Set<string>()
    for await (let file of files(path.replace(/\/deno\.json$/, ''))) {
      for (let dep of imported(await Deno.readTextFile(file))) said.add(dep)
    }
    said.delete(short)
    out.push({
      name: short,
      description: String(config.description ?? ''),
      jsr: await latest(short, get),
      imports: [...said].sort(),
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

let APP = 'apps/yak-sh-v2'
let ENTRY = '  <script type=importmap>\n'
let END = '  </script>'
let RAW = 'https://raw.esm.sh'

// Include the module examples executed from blobs, alongside the page's main
// module, so the same resolver finds everything the browser will import.
let browserGraph = async (html: string): Promise<Info> => {
  let { document } = parseHTML(html)
  let scripts = [...document.querySelectorAll('.Ex[data-run=js] code')]
  let specs = scripts.flatMap((code) =>
    [...(code.textContent ?? '').matchAll(/from\s+['"]([^'"]+)['"]/g)]
      .map((match) => match[1])
  )
  await Deno.mkdir('.scratch', { recursive: true })
  let path = await Deno.makeTempFile({ dir: '.scratch', suffix: '.js' })
  try {
    await Deno.writeTextFile(
      path,
      [`../${APP}/main.js`, ...specs].map((spec) =>
        `import ${JSON.stringify(spec)}`
      ).join('\n'),
    )
    let run = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', '--no-lock', path],
      stderr: 'inherit',
    }).output()
    if (!run.success) throw new Error('could not resolve the app imports')
    return JSON.parse(new TextDecoder().decode(run.stdout))
  } finally {
    await Deno.remove(path)
  }
}

// Keep the ESM file Deno chose when the installed package supplies one.
// A CDN resolving the package again can choose a different browser entry.
let npmAt = async (name: string, url: string) => {
  let file = fileURLToPath(url)
  let dir = dirname(file)
  for (; dir != dirname(dir); dir = dirname(dir)) {
    let text = await Deno.readTextFile(`${dir}/package.json`).catch((error) => {
      if (error instanceof Deno.errors.NotFound) return null
      throw error
    })
    if (!text) continue
    let pkg = JSON.parse(text)
    if (pkg.name == name && pkg.version) {
      let esm = file.endsWith('.mjs') ||
        pkg.type == 'module' && file.endsWith('.js')
      return {
        at: `${name}@${pkg.version}`,
        file: file.slice(dir.length + 1),
        esm,
      }
    }
  }
  throw new Error(`could not find the installed version of ${name} at ${url}`)
}

let npmImport = async (
  spec: string,
  url: string,
): Promise<[string, string]> => {
  let name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
  let { at, file, esm } = await npmAt(name, url)
  // lucide's icon files already are browser modules and keep their relative
  // imports when fetched raw.
  if (name == 'lucide') return ['lucide/', `${RAW}/${at}/`]
  if (esm) return [spec, `${RAW}/${at}/${file}`]
  return [spec, `https://esm.sh/${at}${spec.slice(name.length)}?target=es2022`]
}

let browserImports = async (html: string, version: string): Promise<string> => {
  let root = pathToFileURL(Deno.cwd() + '/').href
  let packages = root + 'packages/'
  let imports = new Map<string, string>()
  for (let mod of (await browserGraph(html)).modules) {
    let jsr = mod.specifier.startsWith(packages)
    if (
      !jsr && !mod.specifier.startsWith(root + APP + '/') &&
      !mod.specifier.startsWith(root + '.scratch/')
    ) continue
    for (let { specifier: spec, code } of mod.dependencies ?? []) {
      if (!code || /^[./]/.test(spec)) continue
      let url = code.specifier
      if (!url) throw new Error(`could not resolve ${spec} in ${mod.specifier}`)
      if (spec.startsWith('@yaks/')) {
        let [name, ...path] = url.slice(packages.length).split('/')
        let file = path.join('/').replace(/\.(?:tsx?|jsx)$/, '.js')
        let alias = jsr ? spec.replace('@yaks/', '@jsr/yaks__') : spec
        imports.set(alias, `${RAW}/@jsr/yaks__${name}@${version}/${file}`)
      } else if (!imports.has(spec)) {
        imports.set(...await npmImport(spec, url))
      }
    }
  }
  return JSON.stringify(
    { imports: Object.fromEntries([...imports].sort()) },
    null,
    2,
  )
    .split('\n').map((line) => '  ' + line).join('\n')
}

if (import.meta.main) {
  let [mode, version] = Deno.args
  if (mode == '--imports') {
    if (!version || !semver(version)) {
      throw new Error('usage: --imports <version>')
    }
    let path = `${APP}/index.html`
    let html = await Deno.readTextFile(path)
    let from = html.indexOf(ENTRY) + ENTRY.length
    let to = html.indexOf(END, from)
    if (from < ENTRY.length || to < from) throw new Error('no page import map')
    let imports = await browserImports(html, version)
    await Deno.writeTextFile(
      path,
      html.slice(0, from) + imports + '\n' + html.slice(to),
    )
  } else {
    let map = await packages()
    await Deno.writeTextFile(
      `${APP}/packages.json`,
      JSON.stringify(map, null, 2) + '\n',
    )
    console.log(`${map.length} packages`)
  }
}
