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

/// starred(['./mod.ts'], (f) => f == 'mod.ts' ? "export * from './a.ts'" : '')
///   -> ['mod.ts', 'a.ts']
/** These files of a package and every one they pass on whole (`export *`).
 * Deno's linter reports a slow type only in a file the config names, and all
 * such a file exports is public. One passed on by name is left to CI, since
 * the rest of what its file exports may not be public. */
export let starred = (
  files: string[],
  source: (file: string) => string,
): string[] => {
  let found = new Set(files.map((file) => join(file)))
  for (let file of found) {
    let stars = source(file).matchAll(
      /^export \* (?:as \w+ )?from '(\.[^']+\.ts)'/gm,
    )
    for (let [, to] of stars) found.add(join(dirname(file), to))
  }
  return [...found]
}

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
      let named = typeof config.exports == 'string'
        ? [config.exports]
        : Object.values(config.exports ?? {}).map(String)
      let exports = Object.fromEntries(
        starred(
          named,
          (file) => Deno.readTextFileSync(`${root}${member}/${file}`),
        ).map((file) => [`./${file}`, `./${file}`]),
      )
      let file = `${dir}/${i}.json`
      await Deno.writeTextFile(
        file,
        JSON.stringify(
          lintConfig({ ...config, exports }, relative(dir, `${root}${member}`)),
        ),
      )
      return await new Deno.Command(Deno.execPath(), {
        args: ['lint', '--config', file, `${root}${member}`],
        cwd: root,
        stdout: 'piped',
        stderr: 'piped',
      }).output()
    }))
    for (let run of runs) {
      if (!run || run.success) continue
      await Deno.stdout.write(run.stdout)
      await Deno.stderr.write(run.stderr)
      Deno.exitCode = 1
    }
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}
