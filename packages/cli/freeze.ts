// Builds the snapshot a read starts from when no server answers (./frozen.ts):
// one script of the CLI and its plugins, run by Node's snapshot builder. It is
// a cache: with no `node`, or a build that fails, commands run as they would
// without one.
//
// A read that found neither a server nor a snapshot starts this in the
// background, from its runtime slot (./runtime.ts `freezing`).

import { build, type Plugin, stop } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { command } from '@yaks/process/command'
import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
import { exported, implied, read, used } from './config.ts'
import type { Made, Rehearsal } from './frozen.ts'
import { mint } from '@yaks/graph/identity'
import { compose } from './host.ts'
import { declarations } from './declarations.ts'
import { frozenAt, frozenFor, type Kept, keptText } from './kept.ts'
import { placed } from './line.ts'
import { reporter } from './report.ts'
import { runtimeRoot, runtimeSource } from './runtime.ts'

let FACETS = [
  'vocab',
  'graph',
  'tools',
  'machine-tools',
  'cli',
  'views',
  'tui',
]
let ROOT = new URL('../../', import.meta.url)

// The packages whose deferred imports a read may run. Another's are left out,
// and a command that asks for one is left to the CLI.
let HELD =
  /\/packages\/(cli|host|graph|tools|sqlite|sql|session|query|vocab|render|markdown|task|doc|api|fts|trace|process|file|blob)\/[^/]+$/

// npm modules a read never needs. The lexer is one: it only proves the
// declarations kept between processes (./memo.ts), which a snapshot holds in
// memory, and reading typescript's 9 MB in a rehearsal left its 32 MiB buffer
// in every snapshot, for each command to load.
let LEFT_OUT = /^(typescript|undici|esbuild|es-module-lexer\/js)$/

// Built-ins a snapshot cannot hold open, asked for when first used.
let LATER = /^(node:)?(sqlite|http|https|http2|tls)$/

let slashes = (path: string) => pathToFileURL(path).href

let plugins = (root: string): Plugin[] => [{
  name: 'left-out',
  setup(b) {
    b.onResolve({ filter: /.*/ }, ({ kind, importer, path }) => {
      let out = kind == 'dynamic-import' && importer.startsWith('/') &&
        !HELD.test(importer) && !/^node:/.test(path)
      return out || LEFT_OUT.test(path)
        ? { path, namespace: 'left-out' }
        : undefined
    })
    b.onLoad({ filter: /.*/, namespace: 'left-out' }, ({ path }) => ({
      // It loads, and says it is lacking at each use: a module that throws as
      // it loads is remembered as failed, and a later use would say nothing.
      contents: `module.exports = __lacking(${JSON.stringify(path)})`,
      loader: 'js',
    }))
  },
}, {
  name: 'later',
  setup(b) {
    b.onResolve({ filter: LATER }, ({ path }) => ({
      path: path.replace(/^node:/, ''),
      namespace: 'later',
    }))
    b.onLoad({ filter: /.*/, namespace: 'later' }, async ({ path }) => {
      let names = Object.keys(await import(`node:${path}`))
        .filter((n) => n != 'default')
      return {
        loader: 'js',
        contents: `for (let k of ${
          JSON.stringify(names)
        }) Object.defineProperty(
          exports, k, { enumerable: true,
            get: () => process.getBuiltinModule('node:${path}')[k] })`,
      }
    })
  },
}, {
  name: 'engine',
  setup(b) {
    // @yaks/sqlite's engine is whichever one the program chose.
    b.onResolve(
      { filter: /^#platform$/ },
      ({ importer }) =>
        importer.includes('/packages/sqlite/')
          ? { path: 'engine', namespace: 'engine' }
          : undefined,
    )
    b.onLoad({ filter: /.*/, namespace: 'engine' }, () => ({
      resolveDir: `${root}/packages/sqlite`,
      contents: `export { engine as node } from '@yaks/node/sqlite'
        let chosen
        export let choose = (engine) => { chosen = engine }
        export let engine = { open: (...args) => chosen.open(...args) }`,
    }))
  },
}, {
  name: 'home',
  setup(b) {
    // A module's address stays the one it has in the tree.
    b.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async ({ path }) => {
      let text = await disk.readTextFile(path)
      if (!/import\.meta\.(url|resolve)/.test(text)) return
      let kind = /[jt]sx?$/.exec(path)![0] as 'ts'
      return {
        loader: kind,
        contents: text.replaceAll(
          'import.meta.url',
          JSON.stringify(slashes(path)),
        ).replaceAll(
          'import.meta.resolve',
          `__resolve(${JSON.stringify(path)})`,
        ),
      }
    })
  },
}]

/** The one script: every module by its address, and the program over them. */
let bundle = async (config: string, made: Made, rehearsal: Rehearsal) => {
  let root = fileURLToPath(ROOT).replace(/\/$/, '')
  let names = [...new Set((implied(read(config)).plugins ?? []).map(used))]
  let table: Record<string, string> = {}, held = new Set<string>()
  let packages = await Array.fromAsync(disk.readDir(`${root}/packages`))
  // Every facet's address, so one that is not held is still known to exist.
  for (let name of packages.map((p) => `@yaks/${p.name}`).concat(names)) {
    for (let facet of ['', ...FACETS, 'effects', 'routes', 'ui', 'service']) {
      let key = facet ? `${name}/${facet}` : name
      try {
        table[key] = import.meta.resolve(key)
      } catch { /* It has no such facet. */ }
    }
  }
  for (let name of names) {
    for (let facet of FACETS) {
      if (!exported(name, facet)) continue
      let at = import.meta.resolve(`${name}/${facet}`)
      if (/^file:.*\.[jt]sx?$/.test(at)) held.add(at)
    }
  }
  for (let own of ['local.ts', 'derive.ts']) {
    held.add(new URL(own, import.meta.url).href)
  }
  let lends = [...held].map((at) =>
    `${JSON.stringify(at)}: () => import(${JSON.stringify(fileURLToPath(at))})`
  )
  let { outputFiles } = await build({
    stdin: {
      resolveDir: `${root}/packages/cli`,
      loader: 'ts',
      contents: `
        import { lend } from '@yaks/fp/imports'
        import { frozen } from './frozen.ts'
        import { choose, node } from 'engine:sqlite'
        lend({ ${lends.join(',\n')} })
        frozen(${JSON.stringify(made)}, ${JSON.stringify(rehearsal)},
          node, choose, __lacked)
          .catch((error) => { console.error(error); process.exit(1) })`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'node',
    target: 'esnext',
    mainFields: ['module', 'main'],
    jsx: 'automatic',
    minify: true,
    // One character outside ASCII doubles what the whole source takes.
    charset: 'ascii',
    logLevel: 'silent',
    external: ['jsr:*', 'npm:*', 'cloudflare:*', '*.node', '*.wasm'],
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.main': 'false',
    },
    banner: {
      js: `var __lacked = []
var __lacking = (name) => Object.create(new Proxy({}, {
  get: (_, key) => {
    if (typeof key == 'symbol' || key == 'then' || key == '__esModule') return
    __lacked.push(name)
    throw new Error(name + ' is not in this snapshot')
  },
}))
var __table = ${JSON.stringify(table)}
var __resolve = (from) => (s) => {
  if (Object.hasOwn(__table, s)) return __table[s]
  if (/^[a-z]+:/.test(s)) return s
  if (!s.startsWith('@yaks/')) {
    // An npm package is found from the module that names it.
    try {
      let at = process.getBuiltinModule('node:module').createRequire(from).resolve(s)
      return process.getBuiltinModule('node:url').pathToFileURL(at).href
    } catch { return 'file:///left-out/' + s }
  }
  let [scope, name, ...rest] = s.split('/')
  throw new TypeError("Unknown export './" + rest.join('/') + "' for '" + scope + '/' + name + "'.")
}`,
    },
    plugins: [{
      name: 'chosen',
      setup(b) {
        b.onResolve({ filter: /^engine:sqlite$/ }, () => ({
          path: 'engine',
          namespace: 'engine',
        }))
      },
    }, ...plugins(root)],
  }).finally(stop)
  // `charset` leaves what a regular expression or a comment holds.
  return outputFiles[0].text.replace(
    /[\u0080-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  )
}

export let failureText = (said: string): string =>
  said.length <= 4000 ? said : `${said.slice(0, 1000)}\n…\n${said.slice(-2997)}`

let ran = async (program: string, args: string[], cwd: string) => {
  let { success, stderr } = await command(program, {
    args,
    cwd,
    env: { NODE_OPTIONS: '' },
    stdin: 'null',
    stdout: 'null',
    stderr: 'piped',
  }).output()
  let said = new TextDecoder().decode(stderr)
  if (!success) throw new Error(`${program} failed: ${failureText(said)}`)
}

/** Freeze the CLI for the config at `path`, which says `text`, into `out`. */
let freeze = async (
  path: string,
  text: string,
  commit: string,
  out: string,
): Promise<void> => {
  let dir = await disk.makeTempDir({ prefix: 'yak-freeze-' })
  try {
    // A graph of its own, with the config's plugins and none of its places:
    // what a rehearsal reads stays in the snapshot.
    let { plugins } = JSON.parse(text)
    let config = `${dir}/yak.json`
    await disk.writeTextFile(
      config,
      JSON.stringify({
        db: './rehearsal.db',
        numbers: true,
        duties: false,
        plugins,
      }),
    )
    let host = await compose(read(config), ['graph'])
    await host.graph.apply([
      { task: {}, doc: { title: 'A rehearsal', body: 'One *read*.' } },
      { task: {}, doc: { title: 'Another', body: '- a\n- b' } },
    ].map((b) => ({ entity: { eid: mint() }, ...b })))
    await host.close()
    let env = Object.fromEntries(
      Object.entries(system.env.toObject())
        .filter(([name]) => name.startsWith('YAK_RUNTIME_')),
    )
    let declared = `${dir}/declared.json`
    await disk.writeTextFile(
      declared,
      JSON.stringify(await declarations(implied(read(path)), true)),
    )
    let script = `${dir}/yak.js`
    await disk.writeTextFile(
      script,
      await bundle(path, { path, text, commit, env }, {
        config,
        answers: `${dir}/answers`,
        declared,
      }),
    )
    await ran('node', [script], dir)
    await ran('node', ['--snapshot-blob', out, '--build-snapshot', script], dir)
  } finally {
    await disk.remove(dir, { recursive: true })
  }
}

// The reads a snapshot answers, as they are typed.
let commandsOf = async (path: string) => [
  'help',
  'version',
  ...(await declarations(implied(read(path)), true)).tools
    .filter((t) => t.readOnly && !t.roles?.some((role) => role != 'graph'))
    .map((t) => t.name.replaceAll('_', ' ')),
]

let WEEK = 7 * 24 * 3_600_000

/** Keep a snapshot for the config at `path` of the commit this runtime runs
 * (./runtime.ts), unless one is kept or being built. A commit whose snapshot
 * fails to build is recorded too, so it is tried once. */
export let keep = async (path: string): Promise<void> => {
  let commit = system.env.get('YAK_RUNTIME_COMMIT')
  if (!commit) throw new Error('only a runtime slot is frozen')
  let root = fileURLToPath(runtimeSource(ROOT.href)).replace(/\/$/, '')
  let text = await disk.readTextFile(path)
  let place = placed(JSON.parse(text), path)
  if (!place) return
  let at = frozenAt(root, path, (name) => system.env.get(name))
  let cache = disk.dirname(at)
  // A snapshot holds its config, so the directory is its owner's alone.
  await disk.mkdir(cache, { recursive: true, mode: 0o700 })
  let lock = await disk.open(`${cache}/.lock`, { create: true, write: true })
  try {
    if (!await lock.tryLock(true) || frozenFor(at, commit, text)) return
    let blob = `${at}.${commit}.blob`
    let kept: Kept = { commit, text, at: place, commands: [] }
    try {
      // A plugin named by a path can change with no commit to say so.
      let own = (read(path).plugins ?? []).map(used)
        .every((p) => p.startsWith('@yaks/'))
      if (own) {
        await freeze(path, text, commit, blob)
        kept = { ...kept, blob, commands: await commandsOf(path) }
      }
    } catch (error) {
      if (!runtimeRoot()) throw error
      // A machine with no Node has no snapshots.
      if (!(error instanceof disk.errors.NotFound)) {
        await reporter(read(path))(error, { tags: { step: 'freeze' } })
      }
    }
    await disk.writeTextFile(`${at}.new`, keptText(kept))
    await disk.rename(`${at}.new`, at)
    for await (let { name } of disk.readDir(cache)) {
      let file = `${cache}/${name}`
      if (name == '.lock' || file == kept.blob || file == at) continue
      let made = (await disk.stat(file)).mtime?.getTime() ?? 0
      if (file.startsWith(`${at}.`) || Date.now() - made > WEEK) {
        await disk.remove(file)
      }
    }
  } finally {
    lock.close()
  }
}

if (import.meta.main) {
  await keep(system.args[0]).catch((error) => {
    // Only a runtime slot's failure is the product's. Run by hand from a
    // checkout, which may hold an experiment, it is told to whoever ran it.
    if (runtimeRoot()) throw error
    console.error(error)
    system.exit(1)
  })
}
