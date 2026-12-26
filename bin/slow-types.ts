// The part of a publish dry run a change's own run has time for: JSR refuses
// an export whose type is not written out (a "slow type"), and Deno's linter
// reads a package's public API for those in a fraction of a second, where the
// dry run copies the workspace first (bin/publish.ts `project`). Main's CI
// still dry-runs every package's publish (`deno task check:publish`).
//
//   deno run -A bin/slow-types.ts packages/task packages/cli
import { dirname, join, relative } from 'node:path'
import { jsr } from './publish.ts'

let root = new URL('../', import.meta.url).pathname
let read = (path: string) => {
  try {
    return JSON.parse(Deno.readTextFileSync(path))
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined
    throw error
  }
}

/// scripted({ '.': './mod.ts', './page': './page.js' }) -> true
/// scripted({ '.': './mod.ts' }) -> false
/// scripted('./mod.ts') -> false
/** Whether a package exports a JavaScript file. JSR only warns about such a
 * package, and reads none of its exports for slow types. */
export let scripted = (exports?: string | Record<string, unknown>): boolean =>
  Object.values(typeof exports == 'string' ? { '.': exports } : exports ?? {})
    .some((file) => /\.[cm]?js$/.test(String(file)))

/// reached(['./mod.ts'], (f) => f == 'mod.ts' ? "export * from './a.ts'" : '')
///   -> new Map([['mod.ts', true], ['a.ts', true]])
/// reached(['./mod.ts'], (f) => f == 'mod.ts' ? "export { b as c } from './a.ts'" : '')
///   -> new Map([['mod.ts', true], ['a.ts', new Set(['b'])]])
/** These files of a package and every one they pass on, each with the names of
 * it that are public, or true where all it exports is. Deno's linter reports a
 * slow type only in a file the config names, so a file passed on is named too. */
export let reached = (
  files: string[],
  source: (file: string) => string,
): Map<string, true | Set<string>> => {
  let found = new Map<string, true | Set<string>>()
  let visit = (file: string, names: true | Set<string>) => {
    let had = found.get(file)
    if (had === true) return
    if (names !== true && had) {
      if ([...names].every((name) => had.has(name))) return
      names = new Set([...had, ...names])
    }
    found.set(file, names)
    let passed = source(file).matchAll(
      /^export (?:\*( as \w+)?|\{([^}]*)\}) from '(\.[^']+\.ts)'/gm,
    )
    for (let [, as, list, to] of passed) {
      let next = join(dirname(file), to)
      if (list == undefined) {
        visit(next, as ? true : names)
        continue
      }
      let wanted = list.replace(/\/\/.*$/gm, '').split(',').flatMap((item) => {
        let [name, out = name] = item.trim().replace(/^type /, '')
          .split(/\s+as\s+/)
        return name && (names === true || names.has(out)) ? [name] : []
      })
      if (wanted.length) visit(next, new Set(wanted))
    }
  }
  for (let file of files) visit(join(file), true)
  return found
}

type Diagnostic = {
  filename: string
  range: { start: { line: number; col: number } }
  message: string
  hint?: string
}

/// named(2, 'let a = 1\nexport let b = () => 1') -> 'b'
/// named(3, 'export let b = (\n  c: string,\n  d = f(),\n) => 1') -> 'b'
/** The top-level declaration a line is in. A diagnostic can point inside one,
 * at a parameter, where the word there is not the name that is public. */
export let named = (line: number, text: string): string | undefined =>
  text.split('\n').slice(0, line).findLast((l) => DECLARED.test(l))
    ?.match(DECLARED)?.[1]
let DECLARED =
  /^(?:export )?(?:default )?(?:declare )?(?:abstract |async )?(?:let|const|var|function\*?|class|interface|type|enum|namespace) ([\w$]+)/

/// lintConfig({ name: '@yaks/a', version: '1.0.0', exports: { '.': './mod.ts' } }, '../../packages/a')
///   -> { name: '@yaks/a', version: '1.0.0', exports: { '.': './../../packages/a/mod.ts' }, lint: { rules: { tags: [], include: ['no-slow-types'] } } }
/** A lint config reading one package's public API, as JSR will, from a
 * directory `to` the package is reached by. */
export let lintConfig = (
  { name, version, exports }: {
    name?: string
    version?: string
    exports?: string | Record<string, unknown>
  },
  to: string,
): Record<string, unknown> => ({
  name,
  version,
  exports: Object.fromEntries(
    Object.entries(
      typeof exports == 'string' ? { '.': exports } : exports ?? {},
    )
      .map((
        [key, file],
      ) => [key, `./${to}/${String(file).replace(/^\.\//, '')}`]),
  ),
  lint: { rules: { tags: [], include: ['no-slow-types'] } },
})

if (import.meta.main) {
  let dir = await Deno.makeTempDir({ prefix: 'slow-types-' })
  try {
    let runs = await Promise.all(Deno.args.map(async (member, i) => {
      let pkg = read(`${root}${member}/package.json`)
      let own = read(`${root}${member}/deno.json`)
      if (!pkg?.name || !own || own.publish === false) return undefined
      let config = jsr(pkg, own)
      if (scripted(config.exports)) return undefined
      let entries = typeof config.exports == 'string'
        ? [config.exports]
        : Object.values(config.exports ?? {}).map(String)
      let source = (file: string) =>
        Deno.readTextFileSync(`${root}${member}/${file}`)
      let files = reached(entries, source)
      let exports = Object.fromEntries(
        [...files.keys()].map((file) => [`./${file}`, `./${file}`]),
      )
      let file = `${dir}/${i}.json`
      await Deno.writeTextFile(
        file,
        JSON.stringify(
          lintConfig({ ...config, exports }, relative(dir, `${root}${member}`)),
        ),
      )
      let run = await new Deno.Command(Deno.execPath(), {
        args: ['lint', '--json', '--config', file, `${root}${member}`],
        cwd: root,
        stdout: 'piped',
        stderr: 'piped',
      }).output()
      if (run.success) return []
      let out = new TextDecoder().decode(run.stdout)
      if (!out.trim()) return [new TextDecoder().decode(run.stderr)]
      let { diagnostics, errors } = JSON.parse(out) as {
        diagnostics: Diagnostic[]
        errors: unknown[]
      }
      return [
        ...errors.map((error) => JSON.stringify(error)),
        ...diagnostics.flatMap(
          ({ filename, range: { start }, message, hint }) => {
            let path = relative(`${root}${member}`, new URL(filename).pathname)
            let names = files.get(path)
            let name = named(start.line, source(path))
            if (names instanceof Set && !names.has(name ?? '')) return []
            return [
              `${member}/${path}:${start.line}:${start.col + 1} ${
                name ?? ''
              }: ${message}${hint ? `; ${hint}` : ''}`,
            ]
          },
        ),
      ]
    }))
    for (let line of runs.flatMap((lines) => lines ?? [])) {
      console.error(line)
      Deno.exitCode = 1
    }
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}
