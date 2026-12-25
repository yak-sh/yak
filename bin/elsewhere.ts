// A heavy command runs on the machine named for it, so its memory is that
// machine's and not the box's, where the agents are (T-1463). A clone names
// one with `git config yak.machine <address>`, a @yaks/machine address such
// as ssh://yak@34.186.247.59, and whatever starts the work may name another
// with YAK_MACHINE in its environment. The machine is set up by
// bin/run-machine-setup: a bare clone of origin at ~/repo.git, disposable
// runs under ~/runs, and a reusable scoped checkout under ~/scoped-run.
//
// A run there is this checkout as it stands: a worktree reset to the commit
// the work builds on, which the machine fetches from origin when it has not
// got it, and every change since, committed, staged, unstaged or untracked,
// sent as one binary diff and applied to the index. The command starts in its
// own systemd scope with the caller's limits (@yaks/machine/execution), so a
// run that grows past its cap is the one ended. What it prints comes back as
// it prints it, and its exit code is the caller's.
//
// A run waits for its slice's measured headroom (@yaks/machine/room) and
// reserves room while its workload is still growing.
//
// A run goes elsewhere when it can, and that is never why it fails: with no
// machine named, or one that cannot be reached or cannot take the change, the
// caller runs the command here. To run one here on purpose:
//
//   YAK_MACHINE= deno task test

import { follow } from '@yaks/machine'
import type { ComputerTransport } from '@yaks/machine'
import {
  computer,
  localConnector,
  quote,
  sshConnector,
} from '@yaks/machine/connectors'
import { executionWorkspace } from '@yaks/machine/execution'
import { fits, NEED, room } from '@yaks/machine/room'
import { sleep } from '@yaks/fp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { applicationSlice } from '@yaks/process/isolate'
import { processDoc } from '@yaks/process/vocab'

/** Git's answer to `args` with `env` beside this process's, as bytes. */
export type Git = (
  args: string[],
  env?: Record<string, string>,
) => Promise<Uint8Array>

export let git: Git = async (args, env) => {
  let result = await new Deno.Command('git', {
    args,
    env,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  if (!result.success) {
    throw new Error(
      `git ${args[0]} refused: ${
        new TextDecoder().decode(result.stderr).trim()
      }`,
    )
  }
  return result.stdout
}

let text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim()

/** The machine heavy commands go to, if one is named: by `YAK_MACHINE`, set
 * by whatever starts the work (empty for here), or else by the clone. */
export let machine = async (
  run: Git = git,
  env: (name: string) => string | undefined = (name) => Deno.env.get(name),
): Promise<string | undefined> => {
  let named = env('YAK_MACHINE') ??
    await run(['config', '--get', 'yak.machine']).then(text, () => '')
  return named || undefined
}

/**
 * This checkout's work since `from`, as one binary diff: every change git
 * would commit with `git add -A`, made in a copy of the index so the
 * checkout's own stays as it is.
 */
export let work = async (from: string, run: Git = git): Promise<Uint8Array> => {
  let index = await Deno.makeTempFile({ prefix: 'elsewhere-index-' })
  try {
    let own = text(
      await run(['rev-parse', '--path-format=absolute', '--git-path', 'index']),
    )
    await Deno.copyFile(own, index).catch((e) => {
      if (!(e instanceof Deno.errors.NotFound)) throw e
    })
    let env = { GIT_INDEX_FILE: index }
    await run(['add', '-A'], env)
    let tree = text(await run(['write-tree'], env))
    return await run([
      'diff',
      '--binary',
      '--full-index',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      from,
      tree,
    ])
  } finally {
    await Deno.remove(index)
  }
}

let base64 = (bytes: Uint8Array) => {
  let out = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  return btoa(out)
}

/** Where run `id` lives on its machine, and the clone its trees come from. */
let place = (id: string) => `repo=$HOME/repo.git run=$HOME/runs/${id}`

/** Transfer a patch before launching its run. */
export let stage = (id: string, diff: Uint8Array) =>
  `set -eu
${place(id)}
mkdir -p -- "$run"
printf '%s' ${quote(base64(diff))} | base64 -d > "$run/work.diff"
printf '%s' "$run"`

// A checkout owns its compiled modules and SQLite caches. Only downloads
// are shared, so dropping a checkout never takes a lock on another run's
// module cache. The warm tree keeps its cache under the same checkout lock.
let cache =
  `downloads=${'$'}{DENO_DIR:-${'$'}{XDG_CACHE_HOME:-$HOME/.cache}/deno}
export DENO_DIR="${'$'}{tree%/*}/deno"
mkdir -p -- "$DENO_DIR" "$downloads/npm" "$downloads/remote"
for name in npm remote; do
  ln -sfn -- "$downloads/$name" "$DENO_DIR/$name"
done`

let checkout = (from: string) =>
  `{
  flock 9
  git -C "$repo" cat-file -e ${quote(from + '^{commit}')} 2>/dev/null ||
    git -C "$repo" -c gc.auto=0 -c maintenance.auto=false fetch -q origin
  if test -f "$tree/.git"; then
    reuse=1
  else
    reuse=0
    git -C "$repo" worktree prune
    git -C "$repo" worktree add -q --detach "$tree" ${quote(from)}
  fi
} 9>"$repo/runs.lock"
cd "$tree"
if test "$reuse" = 1; then
  previous=$(git write-tree)
  git checkout -q --force --detach ${quote(from)}
  git clean -q -ffdx -e node_modules -e '/.cache/deno-test-*/'
fi
if test -s "$run/work.diff"; then git apply --index --binary "$run/work.diff"; fi
if test "$reuse" = 1 &&
   ! git diff --cached --quiet "$previous" -- package.json ':(glob)**/package.json' pnpm-workspace.yaml .npmrc patches; then
  rm -f node_modules/.pnpm/lock.yaml
fi
${cache}
bin/workspace-dependencies > "$run/dependencies.log" 2>&1 ||
  { cat "$run/dependencies.log" >&2; exit 1; }`

/**
 * The control script making run `id` ready on its machine: a worktree at
 * `from`, fetched from origin when the machine has not got it, with `diff`
 * applied and the checkout's dependencies installed (bin/workspace-dependencies,
 * whose install log is said only when it fails). It answers the run's
 * directory. The machine's clone takes one run's fetch and worktree at a
 * time.
 */
export let prepare = (id: string, from: string, diff: Uint8Array) =>
  `${stage(id, diff)} >/dev/null
tree=$run/tree
${checkout(from)}
printf '%s' "$run"`

/** Scoped checks can keep one checkout's compiler caches warm. Hold its
 * flock for the command's lifetime. A second run starts in its own tree
 * immediately. The reusable tree and lock live outside the directory whose
 * files tmpfiles ages out (bin/run-machine-setup). */
export let scoped = (id: string, from: string, cmd: string) =>
  `set -eu
${place(id)}
tree=$run/tree
shared=$HOME/scoped-run
mkdir -p -- "$shared"
exec 8>"$shared/lock"
if flock -n 8; then tree=$shared/tree; else exec 8>&-; fi
${checkout(from)}
touch "$run/prepared"
( ${cmd} )`

/** The control script removing run `id` and its worktree, in the background:
 * a run's tree is hundreds of megabytes, and its caller need not wait. The
 * run's private Deno caches go with it. The clone's housekeeping shares
 * the lock used for creating and fetching worktrees. */
export let tidy = (id: string) =>
  `${place(id)}
setsid bash -c '
rm -rf -- "$1"
flock "$2/runs.lock" sh -c '"'"'git -C "$1" worktree prune && git -C "$1" gc --auto --quiet'"'"' gc "$2"
' tidy "$run" "$repo" </dev/null >/dev/null 2>&1 &`

/// command(['deno', 'task', 'test', 'a b'], { A: '1' }) -> "A='1' exec 'deno' 'task' 'test' 'a b'"
/** `argv` as one command line, with `env` set for it. */
export let command = (argv: string[], env: Record<string, string> = {}) =>
  [
    ...Object.entries(env).map(([name, value]) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new Error('Invalid environment name: ' + name)
      }
      return `${name}=${quote(value)}`
    }),
    'exec',
    ...argv.map(quote),
  ].join(' ')

// Sample headroom and claim it under the same lock, so simultaneous starts
// see each other's reservations even before their memory use grows. An
// abandoned reservation expires after the same settling time as a live one.
let reserve = (id: string, reading: string) =>
  `set -eu
${place(id)}
mkdir -p -- "$run"
exec 9>"$HOME/runs/.admission.lock"
flock 9
(
${reading}
)
held=$(find "$HOME/runs" -mindepth 2 -maxdepth 2 -name reserved ! -path "$run/reserved" -newermt "@$(($(date +%s) - ${
    NEED.settle / 1000
  }))" -printf . | wc -c)
touch "$run/reserved"
printf 'Reserved: %s\\n' "$held"`

/** Claim room in the managed slice, releasing the claim if it does not fit. */
export let admit = async (
  transport: ComputerTransport,
  id: string,
  read = room,
): Promise<boolean> => {
  let held = 0
  let measured = await read({
    execute: async (script) => {
      let out = await transport.execute(reserve(id, script))
      let last = out.lastIndexOf('\nReserved: ')
      if (last < 0) throw new Error('Runner reservation count is missing')
      held = Number(out.slice(last + '\nReserved: '.length))
      return out.slice(0, last + 1)
    },
  }, applicationSlice)
  if (fits(measured, NEED, held)) return true
  await transport.execute(`${place(id)}\nrm -f -- "$run/reserved"`)
  return false
}

/** Reconnect a status or output read. Reads can be replayed without starting
 * another run or advancing the output offset. */
export let readAgain = async <T>(
  read: () => Promise<T>,
  pause: (ms: number) => Promise<void>,
): Promise<T> => {
  for (let attempt = 0;; attempt++) {
    try {
      return await read()
    } catch (error) {
      if (attempt == 2) throw error
      await pause(250 * (attempt + 1))
    }
  }
}

/** The connectors a clone's machine may be reached by. Their options come
 * from the box's ssh configuration, never from the address. */
let reach = (address: string) =>
  computer(address, { local: localConnector(), ssh: sshConnector() })

let stdout = async (bytes: Uint8Array) => {
  while (bytes.length) bytes = bytes.subarray(await Deno.stdout.write(bytes))
}

export type Options = {
  /** the machine's address, or none for here: by default, the one named */
  named?: () => Promise<string | undefined>
  /** the commit the work builds on, asked once a machine is named */
  from: () => Promise<string>
  /** the change the run applies to that commit: by default this checkout's
   * work since it; an empty one runs the commit as it landed */
  diff?: (from: string) => Promise<Uint8Array>
  /** what the command does to this checkout itself, done here before its
   * work is taken, since the copy there is thrown away */
  before?: () => Promise<unknown>
  /** what the command's environment adds */
  env?: Record<string, string>
  /** the command's systemd scope properties, such as `MemoryMax=6G` */
  limits?: string[]
  /** Whether to prepare a dedicated checkout for the whole repository. */
  whole?: boolean
  run?: Git
  connect?: (address: string) => Promise<ComputerTransport>
  write?: (bytes: Uint8Array) => Promise<void>
  say?: (line: string) => void
  /** how a run waiting for room waits between looks */
  pause?: (ms: number) => Promise<void>
}

/**
 * Run `argv` on this clone's machine in a copy of this checkout's work, and
 * answer its exit code; or nothing, once said why, when it ran nowhere and
 * the caller is to run it here. A run that loses its machine partway is ended
 * there where it can be, and the caller runs it here from the start; an
 * interrupted one is ended there, and answers as interrupted. An `argv` still
 * being worked out has the machine made ready meanwhile, and one that comes to
 * nothing runs nothing there.
 */
export let elsewhere = async (
  argv: string[] | Promise<string[] | undefined>,
  {
    from,
    env = {},
    limits = [],
    whole = true,
    run = git,
    connect = reach,
    write = stdout,
    say = (line) => console.error(line),
    pause = sleep,
    named = () => machine(run),
    before = () => Promise.resolve(),
    diff: change = (at) => work(at, run),
  }: Options,
): Promise<number | undefined> => {
  let address = await named()
  if (!address) return
  let id = crypto.randomUUID()
  let transport: ComputerTransport | undefined
  let end = () => Promise.resolve()
  let interrupted = false
  let interrupt = () => {
    interrupted = true
    void end()
  }
  Deno.addSignalListener('SIGINT', interrupt)
  Deno.addSignalListener('SIGTERM', interrupt)
  try {
    transport = await connect(address)
    let at = await from()
    await before()
    let diff = await change(at)
    // A whole run waits for room there, as an agent waits for room here: the
    // machine slows down rather than falls over. A scoped run that finds no
    // room runs here at once: the remote machine is shared, and a gate that
    // waits on it is the slow gate (#83e52294ea).
    let interval = 5_000
    for (let n = 0; !await admit(transport, id); n++) {
      if (!whole) {
        say(`elsewhere: ${address} has no room; running here`)
        return
      }
      if (n * interval % 60_000 == 0) {
        say(`elsewhere: ${address} has no room yet; waiting`)
      }
      await pause(interval)
      if (interrupted) return 130
    }
    let staging = whole ? prepare(id, at, diff) : stage(id, diff)
    let dir = (await transport.execute(staging)).trim()
    if (!dir.startsWith('/')) throw new Error('the machine named no run')
    let line = await argv
    if (!line) return interrupted ? 130 : undefined
    let vocab = loadVocab([processDoc])
    let workspace = executionWorkspace(
      graph({ storage: ram(vocab), vocab }),
      transport,
      {
        workspace: id,
        root: whole ? `${dir}/tree` : dir,
        receipts: `${dir}/receipts`,
        limits,
      },
    )
    if (interrupted) return 130
    let cmd = command(line, whole ? { ...env, DENO_DIR: `${dir}/deno` } : env)
    let process = await workspace.start(whole ? cmd : scoped(id, at, cmd))
    end = () => workspace.kill(process, 'SIGTERM').catch(() => {})
    if (interrupted) await end()
    let ended = await follow(
      {
        poll: workspace.poll,
        look: (id) => readAgain(() => workspace.look(id), pause),
        output: (id, offset) =>
          readAgain(() => workspace.output(id, offset), pause),
      },
      process,
      write,
    )
    let code = ended?.exit?.code
    if (interrupted) return 130
    if (
      !whole && code &&
      (await workspace.stat(['prepared']))[0]?.kind == 'missing'
    ) {
      throw new Error('could not prepare the scoped checkout')
    }
    if (code == null) {
      say(`elsewhere: ${address}: the run ended with no exit code`)
    }
    return code ?? 1
  } catch (e) {
    await end()
    if (interrupted) return 130
    say(`elsewhere: ${address}: ${(e as Error).message.trim()}; running here`)
    return
  } finally {
    Deno.removeSignalListener('SIGINT', interrupt)
    Deno.removeSignalListener('SIGTERM', interrupt)
    await transport?.execute(tidy(id)).catch(() => {})
  }
}
