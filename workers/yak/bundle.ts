// The Worker bundles group each entry's eager imports and keep the other
// doors in separate modules, where the kernel's registry can compile them
// on first use.
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { build, type BuildOptions, type Metafile, stop } from 'esbuild'
import { rollup } from 'rollup'
import { dirname, join, resolve } from 'node:path'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'
import { planned, scriptImports } from './assets.ts'
import type { ObjectHost } from '@yaks/directory/object-hosts'
import { inline } from '@yaks/esbuild/inline'
import { scripts } from '@yaks/esbuild/scripts'
import { openProgram } from '@yaks/serving/open-script'
import { openingProgram } from '@yaks/web/opening'
import { recoveryProgram } from '@yaks/web/release-recovery'

/** The entry's static imports, leaving every dynamic door unopened. */
export let closure = (meta: Metafile, entry: string): Set<string> => {
  let held = new Set<string>()
  let visit = (file: string) => {
    if (held.has(file) || !meta.outputs[file]) return
    held.add(file)
    for (let imported of meta.outputs[file].imports) {
      if (imported.kind != 'dynamic-import') visit(imported.path)
    }
  }
  visit(entry)
  return held
}

// The modules explicitly opened by an Updates read, plus the facets
// operatorStore binds. Each root brings its static imports with it.
let operatorRead = (meta: Metafile) => {
  let operator = meta.inputs['operator-load.ts']
  if (!operator) return
  let roots = new Set([
    'index.ts',
    'builder-entry.ts',
    'build.ts',
    'defects-runtime.ts',
    '../../packages/code-mode/worker-loader.ts',
    '@yaks/operator/operator-root',
    'operator-store.ts',
    '@yaks/operator/operator-owing',
    'operator-host.ts',
    '@yaks/operator/operator-api',
    '../../packages/durable-object/alarm.ts',
    ...operator.imports
      .filter((i) => i.kind == 'dynamic-import').map((i) => i.path),
  ])
  let chunks = new Set(
    Object.entries(meta.outputs)
      .filter(([, { entryPoint }]) => entryPoint && roots.has(entryPoint))
      .flatMap(([file]) => [...closure(meta, file)]),
  )
  let bytes = [...chunks].reduce((n, file) => n + meta.outputs[file].bytes, 0)
  console.log(
    `Operator Updates read before chunk grouping · ${chunks.size} chunks · ${bytes} bytes`,
  )
}

// The node modules workerd lacks under wrangler.toml's compatibility_date
// and flags: at 2025-05-08 with nodejs_compat, workerd 1.20261104 has no
// node:fs, node:os, node:child_process or node:worker_threads (node:fs/promises
// it has).
let ABSENT = new Set([
  'node:fs',
  'node:os',
  'node:child_process',
  'node:worker_threads',
])

/** Each chunk that imports a node module the Worker lacks, with those modules
 * and the source files importing them. A door whose chunk imports one fails
 * each time it is opened, after a deploy that uploaded fine. */
export let lacking = (meta: Metafile): Record<string, string[]> => {
  let failing: Record<string, string[]> = {}
  for (let [file, chunk] of Object.entries(meta.outputs)) {
    let absent = [...new Set(chunk.imports.map((i) => i.path))]
      .filter((path) => ABSENT.has(path))
    if (!absent.length) continue
    let from = Object.keys(chunk.inputs).filter((input) =>
      meta.inputs[input]?.imports.some((i) => ABSENT.has(i.path))
    )
    failing[chunk.entryPoint ?? file] = [...absent, ...from]
  }
  return failing
}

// Prefixed imports are already external. Let esbuild match bare builtins
// itself so ordinary package and relative imports never cross the plugin bridge.
let bareBuiltin = new RegExp(
  `^(${builtinModules.filter((name) => !name.startsWith('node:')).join('|')})$`,
)

let native = (name: string) =>
  name.startsWith('node:') || name.startsWith('cloudflare:')

let available = (source: Metafile) => {
  let missing = lacking(source)
  if (Object.keys(missing).length) {
    throw new Error(
      `Worker uses unavailable modules: ${JSON.stringify(missing)}`,
    )
  }
  return source
}

/** How esbuild reads the kernel's source: `named` is the byte name of each
 * asset its modules point at (assets.ts `planned`), and `imports` what each
 * page script imports beside itself (assets.ts `scriptImports`). */
export let options = (
  root: string,
  named: Record<string, string> = {},
  imports: Record<string, string[]> = {},
  entry = 'index.ts',
  externalObjects: readonly ObjectHost[] = [],
): BuildOptions => ({
  absWorkingDir: root,
  entryPoints: [entry],
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'react',
  conditions: ['workerd', 'worker', 'browser'],
  external: ['node:*', 'cloudflare:*'],
  plugins: [{
    name: 'builtins',
    setup(build) {
      // A builtin the Worker lacks is what the package's `browser` field
      // puts in its place, when it does (postcss's `"fs": false`); any other
      // is the runtime's own.
      build.onResolve({ filter: bareBuiltin }, async (args) => {
        if (args.pluginData?.mapped) return
        if (!ABSENT.has(`node:${args.path}`)) {
          return { path: `node:${args.path}`, external: true }
        }
        let { importer, resolveDir, kind } = args
        let { errors } = await build.resolve(args.path, {
          importer,
          resolveDir,
          kind,
          pluginData: { mapped: true },
        })
        return errors.length
          ? { path: `node:${args.path}`, external: true }
          : undefined
      })
    },
  }, scripts],
  minify: true,
  keepNames: true,
  sourcemap: true,
  // Cloudflare takes at most 15 MiB of gzipped maps with an upload. A stack
  // needs only their names and places; Git holds the text at the commit.
  sourcesContent: false,
  metafile: true,
  define: {
    'process.env.NODE_ENV': '"production"',
    YAK_NAMED: JSON.stringify(named),
    YAK_IMPORTS: JSON.stringify(imports),
    YAK_EXTERNAL_STORE: String(externalObjects.includes('Store')),
    YAK_EXTERNAL_BUILDER: String(externalObjects.includes('Builder')),
  },
})

/** The documentation's drawings the build wrote into `publicDir` (docs.ts
 * `DRAWINGS`), each by its page's path, for Site to carry in its own code:
 * a colo's first read of a deploy's file waits 100-460 ms, and a page not yet
 * kept there would wait on it. */
export let carried = async (publicDir: string) => {
  let { DRAWINGS, drawingAt } = await import('../../plugins/yaks-app/docs.ts')
  let out: Record<string, string> = {}
  for (let path of DRAWINGS) {
    try {
      out[path] = io.readTextFileSync(join(publicDir, drawingAt(path)))
    } catch (error) {
      if (!io.isNotFound(error)) throw error
    }
  }
  return out
}

let headScripts = async () => {
  let [open, opening, recovery] = await Promise.all([
    inline(openProgram),
    inline(openingProgram),
    inline(recoveryProgram),
  ])
  return JSON.stringify({ open, opening, recovery })
}

// The program every split entry starts with: `yakLend` (@yaks/workerd/lent).
let lender = async () => {
  let { outputFiles } = await build({
    stdin: {
      contents: `import { lending } from '@yaks/workerd/lent'
globalThis.yakLend = lending(crypto)`,
      resolveDir: dirname(fileURLToPath(import.meta.url)),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    write: false,
  })
  return outputFiles[0].text.trim()
}

/** Group a split build's eager modules into one, and have every `import()`
 * draw the random values its module may ask for while it loads. `read` answers
 * a file esbuild made, its source map beside it. */
export let regroup = async (
  root: string,
  source: Metafile,
  entryPoint: string,
  output: string,
  read: (file: string) => string,
) => {
  let entry = Object.keys(source.outputs).find((file) =>
    source.outputs[file].entryPoint == entryPoint
  )!
  let first = resolve(root, entry)
  let eager = new Set(
    [...closure(source, entry)].map((file) => resolve(root, file)),
  )
  let lending = await lender()
  let grouped = await rollup({
    input: first,
    external: native,
    // esbuild already dropped what nothing uses; shaking its output again
    // was half of this pass's CPU and kept only 1% fewer bytes.
    treeshake: false,
    plugins: [{
      name: 'esbuild-output',
      // esbuild just wrote every chunk a chunk imports. Rollup's own
      // resolver reads the chunk's whole directory for each import to check
      // its case, which was most of this pass.
      resolveId: (source, importer) =>
        !importer
          ? source
          : source.startsWith('.')
          ? resolve(dirname(importer), source)
          : null,
      load(id) {
        let code = read(id)
        let map = JSON.parse(read(id + '.map'))
        if (id != first) return { code, map }
        // One line more, which `;` says in a source map.
        return {
          code: `${lending}\n${code}`,
          map: { ...map, mappings: ';' + map.mappings },
        }
      },
      renderDynamicImport: () => ({
        left: '(globalThis.yakLend?.(),import(',
        right: '))',
      }),
    }],
    onwarn(warning) {
      if (warning.code != 'CIRCULAR_DEPENDENCY') console.warn(warning.message)
    },
  })
  try {
    let written = await grouped.write({
      dir: output,
      format: 'es',
      sourcemap: true,
      sourcemapExcludeSources: true,
      compact: true,
      footer: '\n',
      chunkFileNames: '[name]-[hash].js',
      manualChunks: (id) => eager.has(id) ? 'entry' : undefined,
      onlyExplicitManualChunks: true,
    })
    return written.output.filter((part) => part.type == 'chunk')
      .map((part) => ({
        file: part.fileName,
        bytes: new TextEncoder().encode(part.code).byteLength,
        entry: part.isEntry,
        imports: part.imports,
        dynamicImports: part.dynamicImports,
      }))
  } finally {
    await grouped.close()
  }
}

/** The query Worker has one entry and no asset manifest. A single module
 * lets esbuild discard unused exports across its shared app-serving code. */
export let bundleServing = async (
  root: string,
  output: string,
  meta: string,
  entry: 'query' | 'public-serving',
) => {
  try {
    let publicDir = join(root, 'public')
    let site = entry == 'public-serving'
    let names = site ? planned(publicDir).names : {}
    let base = options(
      root,
      names,
      site ? scriptImports(publicDir, names) : {},
    )
    let result = await build({
      ...base,
      define: {
        ...base.define,
        ...site && {
          YAK_DOCS: JSON.stringify(await carried(publicDir)),
          YAK_HEAD_SCRIPTS: await headScripts(),
        },
      },
      entryPoints: [`${entry}/index.ts`],
      splitting: site,
      write: !site,
      outdir: output,
    })
    let source = available(result.metafile!)
    if (site) {
      let made = new Map(
        result.outputFiles!.map((file) => [file.path, file.text]),
      )
      await regroup(
        root,
        source,
        `${entry}/index.ts`,
        output,
        (file) => made.get(file)!,
      )
    }
    io.writeTextFileSync(meta, JSON.stringify(source))
  } finally {
    stop()
  }
}

/** Build the entry and its doors with their source maps. Object hosts group
 * their eager closure without duplicating imports shared with a deferred door. */
export let bundle = async (
  root: string,
  output: string,
  meta: string,
  entryPoint = 'index.ts',
  externalObjects: readonly ObjectHost[] = [],
) => {
  let publicDir = join(root, 'public')
  let names = planned(publicDir).names
  let base = options(
    root,
    names,
    scriptImports(publicDir, names),
    entryPoint,
    externalObjects,
  )
  let scratch = io.makeTempDirSync({
    dir: dirname(output),
    prefix: '.modules-',
  })
  try {
    let built = await build({
      ...base,
      define: {
        ...base.define,
        ...entryPoint == 'index.ts' &&
          { YAK_HEAD_SCRIPTS: await headScripts() },
      },
      outdir: scratch,
    })
    let source = available(built.metafile!)
    if (entryPoint == 'builder-entry.ts') operatorRead(source)
    let modules = await regroup(
      root,
      source,
      entryPoint,
      output,
      io.readTextFileSync,
    )
    io.writeTextFileSync(
      meta + '.modules.json',
      JSON.stringify(modules, null, 2),
    )
    io.writeTextFileSync(meta, JSON.stringify(source, null, 2))
  } finally {
    io.removeSync(scratch, { recursive: true })
    stop()
  }
}

if (import.meta.main) {
  let root = dirname(fileURLToPath(import.meta.url))
  let [output, meta, entry, ...externalObjects] = system.args
  if (entry == 'query' || entry == 'public-serving') {
    await bundleServing(root, resolve(output), resolve(meta), entry)
  } else {
    await bundle(
      root,
      resolve(output),
      resolve(meta),
      entry,
      externalObjects as ObjectHost[],
    )
  }
}
