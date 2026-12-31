import { AttemptFailure, call, CallFailed } from '@yaks/outside'
import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
import { command as launchCommand } from '@yaks/process/command'
// `deno run -A jsr:@yaks/cli/install`: puts `yak` on this machine at the
// release this module came from, so the command, every plugin a config names
// by package (./config.ts `located`) and the canvas it bundles are one set.
//
// A bare `deno install -g jsr:@yaks/cli/yak` is not that on the day a release
// publishes (./release.ts): the install takes the release before, and a `yak`
// pinned to the new one has every plugin it names refused until the day is
// out, since a global install's command keeps none of the flags it was
// installed with. What it does keep is a config, copied beside the command,
// so the config written here is the release's (./release.ts `released`).
//
// It installs the newest release a day old, whole; `--minimum-dependency-age=0`
// takes the release published today. Deno keeps the release list it fetched,
// so an update adds `--reload=jsr:@yaks/cli`, or it installs the release it
// found before.
//
// It updates what it installed and nothing else: a `yak` that is anything but
// this package's from jsr.io, such as the shim a checkout's `deno task install`
// writes, stays as it is.

import cli from './package.json' with { type: 'json' }
import { released } from './release.ts'

/** The `deno` arguments that install `yak` at `version` under `config`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(install('1.2.3', '/tmp/c.json').at(-1), 'jsr:@yaks/cli@1.2.3/yak')
 * ```
 */
export let install = (version: string, config: string): string[] => [
  'install',
  '--global',
  '--allow-all',
  // Deno's own lines as a first command fetches modules say nothing to whoever
  // ran it; its errors print all the same.
  '--quiet',
  '--force',
  '--name',
  'yak',
  '--config',
  config,
  `jsr:${cli.name}@${version}/yak`,
]

/** Where `deno install --global` puts `yak`. */
export let target = (
  env: (name: string) => string | undefined = system.env.get,
): string =>
  disk.join(
    env('DENO_INSTALL_ROOT') || disk.join(disk.homedir(), '.deno'),
    'bin',
    'yak',
  )

/** Whether the command file `text` is one this installer wrote, so its to
 * update.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(ours("exec deno run --allow-all 'jsr:@yaks/cli@1.2.3/yak' \"$@\""), true)
 * assertEquals(ours("exec '/home/me/yak/bin/yak' \"$@\""), false)
 * ```
 */
export let ours = (text: string): boolean => text.includes(`jsr:${cli.name}@`)

/** The `deno` arguments that run `yak` at `version` under `config`, with
 * `args`: what the installed command runs, without installing it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(run('1.2.3', '/tmp/c.json', ['help']).slice(-2), ['jsr:@yaks/cli@1.2.3/yak', 'help'])
 * ```
 */
export let run = (
  version: string,
  config: string,
  args: string[],
): string[] => [
  'run',
  '--allow-all',
  '--config',
  config,
  `jsr:${cli.name}@${version}/yak`,
  ...args,
]

/** A first `yak init` and `yak task list`, against a scratch graph in `dir`:
 * a command imports the plugins a config names by name, which `deno install`
 * never fetched, since it follows literal imports only. Run here, the wait to
 * fetch and compile them is part of installing, and a person's first command
 * finds them. */
export let warming = (dir: string): string[][] => [
  ['--config', `${dir}/warm/yak.json`, 'init'],
  ['--config', `${dir}/warm/yak.json`, 'task', 'list'],
]

/** A first `yak serve` on that scratch graph, at `port`, asked for its canvas
 * and stopped once it says it is ready, in the file `ready`: serving imports
 * the facets of the web role, bundles the page, and, as it warms, starts its
 * readers and the workers for its duty roles, none of which a command before
 * it fetched, so a person's first `yak serve` would otherwise download them as
 * it starts.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(serving('/tmp/i', 9).slice(-5), ['serve', '--port', '9', '--ready', '/tmp/i/ready'])
 * ```
 */
export let serving = (dir: string, port: number): string[] => [
  '--config',
  `${dir}/warm/yak.json`,
  'serve',
  '--port',
  String(port),
  '--ready',
  `${dir}/ready`,
]

/** What a warm-up of `yak serve` asks for once it listens, after the page at
 * `/`: everything the page loads (its canvas, stylesheet, icons, manifest),
 * which serve makes from the files Deno then keeps, so a first `yak serve`
 * answers with them offline too.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(loads('<link href="/web/s.css" /><a href="https://x"><script src="/web/app.js">'), ['/web/s.css', '/web/app.js'])
 * ```
 */
export let loads = (page: string): string[] =>
  [...page.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map(([, path]) => path)

// Once `path` exists, or an error at `by`.
let appeared = async (path: string, by: number) => {
  for (;;) {
    try {
      return void await disk.stat(path)
    } catch (error) {
      if (!disk.isNotFound(error)) throw error
    }
    if (Date.now() > by) throw new Error(`${path} never appeared`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

// A port nothing listens on, from the system, released for serve to take.
let free = () => {
  let listener = Deno.listen({ hostname: '127.0.0.1', port: 0 })
  let { port } = listener.addr as Deno.NetAddr
  listener.close()
  return port
}

// The answer to `url`, once something listens there and makes it, or an
// error at `by`. A page that fails is asked for again, since serve makes it
// again on the next request (./page.ts `kept`): on a cold cache the canvas's
// first make can outrun serve's limit while it downloads, and what it fetched
// stays for the next.
let answered = async (url: string, by: number) => {
  for (;;) {
    let failure: unknown
    try {
      let res = await fetch(url)
      let body = await res.text()
      if (res.ok) return body
      failure = new Error(`${url} answered ${res.status}: ${body}`)
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      failure = error
    }
    if (Date.now() > by) throw failure
    await new Promise((r) => setTimeout(r, 100))
  }
}

let deno = (args: string[], cwd: string, quiet = false, signal?: AbortSignal) =>
  launchCommand(system.execPath(), {
    args,
    cwd,
    signal,
    stdout: quiet ? 'null' : 'inherit',
    stderr: quiet ? 'piped' : 'inherit',
  }).output()

let installed = (args: string[], cwd: string) =>
  call({
    service: 'jsr',
    name: 'install-cli',
    replay: { kind: 'never' },
    totalTimeout: 10 * 60_000,
  }, async (signal) => {
    let { code } = await deno(args, cwd, false, signal)
    if (code) throw new AttemptFailure({ response: code })
    return code
  }).catch((error) => {
    if (
      error instanceof CallFailed && typeof error.raw == 'number'
    ) return error.raw
    throw error
  })

// The `yak` already here that is someone else's, by its path.
let another = async () => {
  let path = target()
  try {
    return ours(await disk.readTextFile(path)) ? undefined : path
  } catch (error) {
    if (disk.isNotFound(error)) return
    throw error
  }
}

let main = async () => {
  let kept = await another()
  if (kept) {
    console.error(
      `${kept} was not installed from jsr.io, so it stays as it is. To use ` +
        `yak ${cli.version} instead, delete that file and run this again; to ` +
        'have both, set DENO_INSTALL_ROOT to another directory',
    )
    return system.setExitCode(1)
  }
  let dir = await disk.makeTempDir({ prefix: 'yak-install-' })
  try {
    let config = `${dir}/deno.json`
    await disk.writeTextFile(config, JSON.stringify(released))
    // Run from the empty directory, since `deno install` also folds in the
    // dependencies of any package.json it finds above where it runs.
    let code = await installed(install(cli.version, config), dir)
    if (code == 0) {
      console.log('fetching the plugins a first command needs…')
      // A warm-up is a first command: one that fails is a `yak` that does not
      // run, whatever `deno install` said.
      let failed: string | undefined
      for (let args of warming(dir)) {
        let warmed = await deno(run(cli.version, config, args), dir, true)
        if (!warmed.success) {
          console.error(new TextDecoder().decode(warmed.stderr).trim())
          failed = `yak ${args.slice(2).join(' ')}`
          break
        }
      }
      if (!failed) {
        let port = free()
        let server = launchCommand(system.execPath(), {
          args: run(cli.version, config, serving(dir, port)),
          cwd: dir,
          stdout: 'null',
          stderr: 'null',
        }).spawn()
        try {
          let by = Date.now() + 300_000
          let at = (path: string) =>
            answered(`http://127.0.0.1:${port}${path}`, by)
          for (let path of loads(await at('/'))) await at(path)
          await appeared(`${dir}/ready`, by)
        } catch (error) {
          console.error(String(error))
          failed = 'yak serve'
        } finally {
          server.kill('SIGINT')
          await server.status
        }
      }
      if (failed) {
        console.error(
          `yak ${cli.version} is installed but does not run: \`${failed}\` failed (above)`,
        )
        code = 1
      } else {
        console.log(
          `yak ${cli.version} is installed. Next: yak auth yaks.app ` +
            'signs you in to yaks.app, or yak init starts a graph on this machine',
        )
      }
    }
    system.setExitCode(code)
  } finally {
    await disk.remove(dir, { recursive: true })
  }
}

if (import.meta.main) await main()
