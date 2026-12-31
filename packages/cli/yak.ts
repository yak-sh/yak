// The `yak` command: ./main.ts is what it runs, and this module is where it
// starts.
//
// A checkout changes under a running command: a landing rewrites main's
// checkout file by file, and Deno reads a module when something first imports
// it. A command loading from the checkout as it moved would join modules of
// two commits, one importing a name the other has yet to export. So a command
// started from a checkout loads only the land lock (@yaks/git/hold, whose one
// import is @yaks/file/io, which imports Node's alone), waits out a landing,
// loads the launcher and reads the checkout under that lock, held shared
// (`yak serve` first mints the vocabulary's missing ids into it), and
// runs, in this process, the copy of this module in a snapshot of it
// (./runtime.ts `launch`), a tree nothing rewrites while a process runs from
// it. A release from JSR, an install without `.git`, and the snapshot itself
// never change, and run here.
//
//   yak task list           # the command, from its checkout's snapshot
//   yak serve --config yak.json

import { hold } from '@yaks/git/hold'
import * as io from '@yaks/file/io'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The Git directory every worktree of the checkout at `root` shares, read as
 * Git reads it: `.git` is that directory, or a file naming the worktree's
 * own, whose `commondir` names the shared one. Undefined when `root` is no
 * Git checkout. */
export let common = async (root: string): Promise<string | undefined> => {
  let dot = resolve(root, '.git')
  let found = await io.stat(dot).catch(() => undefined)
  if (!found?.isFile) return found && dot
  let own = resolve(root, (await io.readTextFile(dot)).slice(8).trim())
  let shared = await io.readTextFile(`${own}/commondir`).catch(() => '.')
  return resolve(own, shared.trim())
}

/** Wait until no landing writes the checkout at `root`, and keep the next
 * from writing it until the returned release. Undefined when `root` is no Git
 * checkout. */
export let steady = async (
  root: string,
): Promise<(() => void) | undefined> => {
  let dir = await common(root)
  return dir ? hold(dir, false) : undefined
}

// The command, from argv to its exit.
//
// An interrupt winds the command down rather than cutting it off
// (@yaks/process/wind). The command holds the process open: the first
// interrupt stops every graph it opened (./held.ts `stop`), so `yak serve`
// takes no new request, no new effect and no new step, and the command
// finishes what it started and closes the way it always does, for as long as
// that takes. A command with nothing open has nothing to finish, and ends at
// once. Either way the process exits with the interrupt's code. A second
// interrupt ends its duty threads where they stand (./held.ts
// `cut`), closes with the interrupt's code, and exits.
export let start = async (argv: string[]): Promise<void> => {
  let root = new URL('../../', import.meta.url)
  let pinned = Deno.env.get('YAK_RUNTIME_ROOT') == root.href.replace(/\/$/, '')
  let release = root.protocol == 'file:' && !pinned
    ? await steady(fileURLToPath(root))
    : undefined
  if (release) {
    // `yak serve` mints a `$id` for each word its checkout's vocab.json files
    // lack (./vocab-ids.ts), with no landing under way, before the snapshot
    // takes the checkout. A failure leaves the words held by their labels.
    if (argv[0] == 'serve') {
      await import('./vocab-ids.ts').then(({ mintIds }) => mintIds(root))
        .catch((error) => console.error('yak serve: vocab ids:', error))
    }
    let { launch } = await import('./runtime.ts').catch((error) => {
      release()
      throw error
    })
    return launch(argv, release)
  }
  let [system, { listen, wind }, { inspector }] = await Promise.all([
    import('@yaks/process/system'),
    import('@yaks/process/wind'),
    import('./runtime.ts'),
  ])
  listen()
  let port = system.env.get('YAK_WORK_INSPECT')
  if (port && argv.includes('work')) {
    let { open } = await import('node:inspector')
    open(inspector(port), '127.0.0.1')
  }
  // A supervised process keeps what it runs beside its ready file, for the
  // next restart to compare (./code.ts).
  let ready = flag(argv, 'ready')
  let forget = async () => {}
  if (ready) {
    let [{ codeFile, record }, { watchdog }] = await Promise.all([
      import('./code.ts'),
      import('./watchdog.ts'),
    ])
    let recorded = record(codeFile(ready), flag(argv, 'config')).stop
    // A unit's watchdog hears this main thread while it runs (./watchdog.ts).
    let quiet = watchdog()
    forget = () => {
      quiet()
      return recorded()
    }
  }
  // Resolve the repository's default from the same frozen tree as the CLI.
  // Children inherit it, and a new launcher can select its own tree's pin.
  if (pinned && !Deno.env.has('DENO_SQLITE_PATH')) {
    let { importing } = await import('@yaks/fp/imports')
    let { library } = await importing(new URL('bin/sqlite.ts', root).href)
    Deno.env.set('YAK_SQLITE_PATH', await library())
  }
  let { main, closeAccounts, close, cut, stop } = await import('./main.ts')
  // A standalone invocation owns this process, including snapshot startup.
  let ran = main(argv, [], import.meta.main || pinned ? 0 : undefined)
  // A web leaves once a newer one of its role is ready, as a worker does
  // (./lifetime.ts): the peer its stop hook warmed gives way to the unit that
  // came back, and an old web gives way to its handover's replacement.
  let unwatch = () => {}
  if (ready && argv[0] == 'serve') {
    let { leaving } = await import('./lifetime.ts')
    unwatch = leaving(ready, (why) => {
      console.error(`yak serve is leaving: ${why}`)
      stop()
    })
  }
  ran.then(unwatch, unwatch)
  wind.hold({
    drain: () => stop() ? ran : undefined,
    force: () => cut(),
  })
  wind.done.then(async (code) => {
    await close(code)
    await closeAccounts()
    await forget()
    system.exit(code)
  })
  // An interrupted command returns 0 once it has drained, often before the
  // wind is done. The interrupt's code still ends the process: a supervisor
  // reads 0 as a unit that left on purpose and never starts it again
  // (./yak-unit-handoff.conf).
  ran.then(async (code) => {
    await forget()
    system.exit(wind.code ?? code)
  })
}

/// flag(['work', '--ready', '/r/a.ready'], 'ready') -> '/r/a.ready'
/// flag(['serve', '--config=yak.json'], 'config') -> 'yak.json'
/// flag(['serve'], 'ready') -> undefined
/** The value a command line gives `--name`. */
export let flag = (argv: string[], name: string): string | undefined => {
  let at = argv.indexOf(`--${name}`)
  if (at >= 0) return argv[at + 1]
  return argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
}

if (import.meta.main) start(Deno.args)
