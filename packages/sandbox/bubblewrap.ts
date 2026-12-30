import {
  connect,
  isConnectionRefused,
  isConnectionReset,
} from '@yaks/process/socket'
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as processCommand } from '@yaks/process/command'
// Bubblewrap sandboxes with one aggregate systemd user scope per sandbox.
// Only workspace is writable and visible to commands; durable control files
// stay outside that mount. The supervisor outlives the host that requested it.
import { resolve } from 'node:path/posix'
import { type Clock, system as runtime } from '@yaks/fp'
import { derivedEid } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import { type Proc, type Stat, tooBig, type Workspace } from '@yaks/machine'
import type {
  Prepare,
  SandboxConnection,
  SandboxProvider,
  SandboxRef,
} from './provider.ts'
import { SandboxReleased } from './provider.ts'
import { transfer } from './archive.ts'
import { FILE_SECONDS, sandboxRunner } from './sandbox-runner.ts'

/** Limits for the whole sandbox, including its supervisor and all commands.
 * cpuQuota is a percentage of one CPU; memoryMax is bytes; tasksMax counts
 * processes and threads. No limit may be left unbounded. */
export type SandboxLimits = {
  cpuQuota: number
  memoryMax: number
  tasksMax: number
}

/** A host tree a sandbox reads and never writes, bound read-only at `target`
 * in the guest (inside /workspace, say). A layer at /workspace itself is the
 * workspace's starting files: the sandbox writes over it (overlayfs) and keeps
 * only what it changes, so making a sandbox copies none of them. */
export type Layer = { source: string; target: string }

/** The layers a host made of a commit, and what it could not make, in words
 * for whoever works in the sandbox. */
export type Layers = { layers: Layer[]; missing?: string }

/** Where a sandbox's workspace is, in the guest. */
export const WORKSPACE = '/workspace'

/** Provider data plus the host's optional commit preparation and grants.
 * The default filesystem is the host's read-only /usr, /bin, /lib and /lib64,
 * the read-only `binds`, and the `layers` the host made of the commit.
 * Network access is opt-in; no host home, /etc, runtime sockets or environment
 * is inherited. image is refused: this provider does not boot images. */
export type SandboxProviderOpts = {
  dir: string
  /** Existing private directory for released sandboxes, on bulk storage. */
  archive?: string
  limits: SandboxLimits
  network?: boolean
  /** More host paths commands read, each bound read-only at the same path
   * (a toolchain's prefix, its download cache) */
  binds?: string[]
  /** What the host made of commit `from` that the sandbox shares rather than
   * copies (its files, a dependency tree), asked once as the sandbox is made,
   * before `prepare` */
  layers?: (from: string) => Promise<Layers>
  env?: (session?: string) => Record<string, string>
  prepare?: Prepare
  /** Milliseconds a supervisor has to start (10 seconds by default) */
  birth?: number
  /** The clock the wait for each answer is kept by */
  clock?: Clock
}

type Hello = {
  cgroup: string
  cpu: string[]
  memory: string
  tasks: string
}
let quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
// How long any request waits for its answer. The supervisor shares the
// sandbox's CPU and memory limits with its commands, so commands that fill them
// slow every answer. Long enough that a short tool call's own deadline, which
// names the process, comes first. A file operation the supervisor ends itself;
// this also covers its turn behind others.
let ANSWER_WAIT = FILE_SECONDS * 2000
// How long a killed supervisor has to unmount, in milliseconds.
let STOP_WAIT = 60_000
let delay = () => new Promise((go) => setTimeout(go, 10))
let exists = async (path: string) => {
  try {
    await io.lstat(path)
    return true
  } catch (e) {
    if (!io.isNotFound(e)) throw e
    return false
  }
}
let checkLimits = (limits: SandboxLimits) => {
  if (
    !Number.isFinite(limits.cpuQuota) || limits.cpuQuota < 1 ||
    !Number.isSafeInteger(limits.memoryMax) ||
    limits.memoryMax < 16 * 1024 * 1024 ||
    !Number.isSafeInteger(limits.tasksMax) || limits.tasksMax < 16
  ) {
    throw new Error(
      'sandbox: positive CPU quota, >=16MiB memory and >=16 tasks required',
    )
  }
}

/** The layer sources the unreleased sandboxes under a provider's `dir` were
 * made from: what a host may not remove while one can still be started. */
export let layersUsed = async (dir: string): Promise<string[]> => {
  let root = resolve(dir)
  let used = new Set<string>()
  for await (let { name, isDirectory } of io.readDir(root)) {
    if (!isDirectory || name.startsWith('.')) continue
    if (await exists(`${root}/.${name}.released`)) continue
    let text = await io.readTextFile(`${root}/${name}/control/config.json`)
      .catch((e) => {
        // Another host process may be archiving it.
        if (!io.isNotFound(e)) throw e
      })
    if (!text) continue
    let { bwrap } = JSON.parse(text) as { bwrap: string[] }
    bwrap.forEach((arg, i) => {
      if (arg == '--overlay-src' || arg == '--ro-bind') used.add(bwrap[i + 1])
    })
  }
  return [...used]
}

// Mounts the overlay in namespaces of the supervisor's own, then gives up the
// capabilities that took: the supervisor runs as the user who started it. Not
// bwrap, whose children AppArmor may refuse the namespaces each command needs.
let MOUNT = 'uid=$1 gid=$2 options=$3 merged=$4; shift 4; ' +
  '/usr/bin/mount -t overlay overlay -o "$options" "$merged" && ' +
  'exec /usr/bin/unshare --user --map-user="$uid" --map-group="$gid" -- "$@"'
// A path as overlay mount options spell it.
let escaped = (path: string) => path.replace(/[\\,:]/g, '\\$&')

/** A sandbox's bwrap command as two: `around` its supervisor, mounting the
 * workspace overlay once at `overlay`/merged, and `each` command's, binding
 * that mount. Overlay mounts sharing the directory they write to do not see
 * each other's writes, and writes through them fail. Without an overlay there
 * is nothing to mount around the supervisor. */
export let mountOnce = (
  bwrap: string[],
  overlay: string,
  user: { uid: number; gid: number },
): { around: string[]; each: string[] } => {
  let at = bwrap.indexOf('--overlay-src')
  if (at < 0) return { around: [], each: bwrap }
  // --overlay-src SOURCE --overlay WRITES WORK TARGET
  let [, source, , writes, , target] = bwrap.slice(at, at + 6)
  let merged = `${overlay}/merged`
  let options = [
    `lowerdir=${escaped(source)}`,
    `upperdir=${escaped(writes)}`,
    `workdir=${escaped(`${overlay}/work`)}`,
    'userxattr',
  ].join()
  return {
    around: [
      '/usr/bin/unshare',
      '--user',
      '--map-root-user',
      '--mount',
      '--',
      '/bin/sh',
      '-c',
      MOUNT,
      'sh',
      `${user.uid}`,
      `${user.gid}`,
      options,
      merged,
    ],
    each: bwrap.toSpliced(at, 6, '--bind', merged, target),
  }
}

/** Local isolated sandboxes; every command in a sandbox shares its limits.
 * Reconstruct this provider with the same data to connect sandboxes or recover
 * command receipts. Release stops the whole scope and retains its files until restored. */
export let sandboxProvider = (
  o: SandboxProviderOpts,
): SandboxProvider & {
  archiveReleased: (ref: SandboxRef) => Promise<void>
} => {
  if (system.os != 'linux') throw new Error('sandbox: Linux is required')
  checkLimits(o.limits)
  o = { ...o, limits: { ...o.limits } }
  let root = resolve(o.dir)
  let archive = o.archive && resolve(o.archive)
  let location = (ref: SandboxRef) => {
    if (ref.address != null) {
      throw new Error('sandbox: cannot attach an address')
    }
    if (!/^[A-Za-z0-9_-]+$/.test(ref.id)) {
      throw new Error('sandbox: id must be a single directory name')
    }
    let dir = `${root}/${ref.id}`
    let control = `${dir}/control`
    let socket = `${control}/control.sock`
    if (new TextEncoder().encode(socket).length > 107) {
      throw new Error(
        'sandbox: control socket path exceeds 107 bytes; use a shorter provider dir',
      )
    }
    let unit = `yak-sandbox-${derivedEid(dir)}.scope`
    // overlayfs's own scratch and where it is mounted, beside the writes it
    // keeps in `workspace`
    let overlay = `${dir}/overlay`
    return {
      dir,
      control,
      socket,
      unit,
      workspace: `${dir}/workspace`,
      overlay,
    }
  }
  let systemctl = async (args: string[]) => {
    let output = await processCommand('/usr/bin/systemctl', {
      args: ['--user', ...args],
      stdout: 'piped',
      stderr: 'piped',
    }).output()
    return {
      ...output,
      text: new TextDecoder().decode(output.stdout).trim(),
      error: new TextDecoder().decode(output.stderr).trim(),
    }
  }
  let marker = (ref: SandboxRef) => `${root}/.${ref.id}.released`
  // A sandbox released under a call (its supervisor killed, its directory
  // archived) fails that call however the socket went; the marker, written
  // before either, says why.
  let rpc = async <T>(
    ref: SandboxRef,
    request: { op: string } & Record<string, unknown>,
  ): Promise<T> => {
    try {
      return await ask<T>(ref, request)
    } catch (e) {
      if (e instanceof CallError || !await exists(marker(ref))) throw e
      throw new SandboxReleased(`sandbox: ${ref.id} was released`)
    }
  }
  let ask = async <T>(
    ref: SandboxRef,
    request: { op: string } & Record<string, unknown>,
  ): Promise<T> => {
    let { socket } = location(ref)
    let conn = await connect({ transport: 'unix', path: socket })
    let late = false
    let cancel = (o.clock ?? runtime).after(ANSWER_WAIT, () => {
      late = true
      conn.close()
    })
    try {
      let bytes = new TextEncoder().encode(JSON.stringify(request) + '\n')
      for (let offset = 0; offset < bytes.length;) {
        offset += await conn.write(bytes.subarray(offset))
      }
      let chunks: Uint8Array[] = []
      let length = 0
      while (true) {
        let buffer = new Uint8Array(65536)
        let n = await conn.read(buffer)
        if (n == null) break
        chunks.push(buffer.slice(0, n))
        length += n
      }
      let all = new Uint8Array(length)
      let offset = 0
      for (let chunk of chunks) {
        all.set(chunk, offset)
        offset += chunk.length
      }
      if (late || !length) {
        throw new Error(`sandbox: ${ref.id} gave no answer for ${request.op}`)
      }
      let result = JSON.parse(new TextDecoder().decode(all))
      if (result.refused) throw new CallError(result.refused, result.error)
      if (result.error != null) throw new Error(`sandbox: ${result.error}`)
      if (!Object.hasOwn(result, 'value')) {
        throw new Error(`sandbox: ${ref.id} gave no answer for ${request.op}`)
      }
      return result.value as T
    } catch (e) {
      if (!late) throw e
      throw new Error(
        `sandbox: ${ref.id} did not answer ${request.op} in ${
          ANSWER_WAIT / 1000
        } s`,
        { cause: e },
      )
    } finally {
      cancel()
      conn.close()
    }
  }
  let halt = async (ref: SandboxRef) => {
    let { unit } = location(ref)
    let state = await systemctl([
      'show',
      unit,
      '--property=LoadState',
      '--value',
    ])
    if (state.text == 'not-found') return
    if (!state.success) {
      throw new Error(`sandbox: cannot inspect scope: ${state.error}`)
    }
    // Release stops execution, not a graceful command stop. Kill all scope
    // members before stopping; a hostile child may ignore TERM indefinitely.
    await systemctl(['kill', '--signal=SIGKILL', unit])
    let result = await systemctl(['stop', unit])
    if (!result.success) {
      let after = await systemctl([
        'show',
        unit,
        '--property=LoadState',
        '--value',
      ])
      if (after.text != 'not-found') {
        throw new Error(`sandbox: cannot stop scope: ${result.error}`)
      }
    }
  }
  // systemd calls a scope stopped while its killed supervisor is still
  // unmounting the overlay, which writes it to disk. The supervisor's socket
  // takes connections until that is over, then refuses them. Only then may its
  // files move or another supervisor mount them.
  let stop = async (ref: SandboxRef) => {
    await halt(ref)
    let cause: unknown
    for (let end = Date.now() + STOP_WAIT; Date.now() < end;) {
      try {
        let conn = await connect({
          transport: 'unix',
          path: location(ref).socket,
        })
        conn.close()
      } catch (e) {
        if (io.isNotFound(e) || isConnectionRefused(e)) return
        // Reset, or a queue our own asking filled: it is still there.
        cause = e
      }
      await delay()
    }
    throw new Error(
      `sandbox: ${ref.id} was still stopping after ${STOP_WAIT / 1000} s`,
      { cause },
    )
  }
  // A supervisor dying as it is asked resets the connection: ask until one
  // answers or the socket refuses.
  let hello = async (ref: SandboxRef) => {
    for (let end = Date.now() + STOP_WAIT;;) {
      try {
        return await rpc<Hello>(ref, { op: 'hello' })
      } catch (e) {
        if (!isConnectionReset(e) || Date.now() > end) throw e
      }
      await delay()
    }
  }
  // A filesystem lock, not a module Map: request/wake/release by independent
  // host processes must never start two supervisors for the same machine.
  let locked = async <T>(ref: SandboxRef, fn: () => Promise<T>): Promise<T> => {
    await io.mkdir(root, { recursive: true, mode: 0o700 })
    // flock runs in its own process: Deno's POSIX record locks are shared
    // by a process and would not serialize concurrent calls in one host.
    // EOF releases this lock even when the requesting host crashes.
    let lock = processCommand('/usr/bin/flock', {
      args: [
        '--exclusive',
        `${root}/.${ref.id}.lock`,
        '/bin/sh',
        '-c',
        'printf x; read -r release',
      ],
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'null',
    }).spawn()
    let reader = lock.stdout.getReader()
    let writer = lock.stdin.getWriter()
    try {
      let acquired = await reader.read()
      if (acquired.done) throw new Error('sandbox: lifecycle lock failed')
      return await fn()
    } finally {
      await writer.close()
      reader.releaseLock()
      await lock.status
    }
  }
  // A stopped sandbox needs none of overlayfs's scratch: the next start makes
  // it again.
  let unmount = (ref: SandboxRef) =>
    io.remove(location(ref).overlay, { recursive: true, force: true })
  let archiveStopped = async (ref: SandboxRef) => {
    if (!archive) return
    await unmount(ref)
    await transfer(location(ref).dir, archive, ref.id)
  }
  let configuration = async (ref: SandboxRef) => {
    let { control } = location(ref)
    let config = JSON.parse(await io.readTextFile(`${control}/config.json`))
    if (
      JSON.stringify(config.limits) != JSON.stringify(o.limits) ||
      config.network != !!o.network
    ) {
      throw new Error(
        'sandbox: existing machine has different provider limits or network',
      )
    }
    return config
  }
  let ensure = async (ref: SandboxRef) => {
    let { control, socket, unit, overlay } = location(ref)
    try {
      await hello(ref)
      return
    } catch (e) {
      if (
        !(io.isNotFound(e) ||
          isConnectionRefused(e))
      ) {
        throw e
      }
    }
    // Retire the previous scope before replacing a supervisor: stale PIDs
    // cannot be trusted, and commands must not outlive a lost control socket.
    await stop(ref)
    if (await exists(socket)) await io.remove(socket)
    let { bwrap } = await configuration(ref)
    // Every supervisor runs this host's runner, not the one its sandbox was
    // made with.
    await io.writeTextFile(`${control}/runner.py`, sandboxRunner, {
      mode: 0o600,
    })
    let { around, each } = mountOnce(bwrap, overlay, {
      uid: system.uid() ?? 0,
      gid: system.gid() ?? 0,
    })
    if (around.length) {
      for (let name of ['work', 'merged']) {
        await io.mkdir(`${overlay}/${name}`, { recursive: true, mode: 0o700 })
      }
    }
    let argv = [
      '/usr/bin/systemd-run',
      '--user',
      '--scope',
      '--collect',
      '--quiet',
      '--expand-environment=no',
      `--unit=${unit}`,
      '-p',
      `CPUQuota=${o.limits.cpuQuota}%`,
      '-p',
      `MemoryMax=${o.limits.memoryMax}`,
      '-p',
      'MemorySwapMax=0',
      '-p',
      `TasksMax=${o.limits.tasksMax}`,
      // A command that runs out of memory dies alone: the runner makes every
      // command the kernel's first choice, and the supervisor and the other
      // commands go on.
      '-p',
      'OOMPolicy=continue',
      '-p',
      'TimeoutStopSec=5s',
      ...around,
      '/usr/bin/python3',
      `${control}/runner.py`,
      control,
      ...each,
    ]
    // The launcher's redirections must happen before backgrounding. Nothing
    // inherits the calling host's output pipes or lifetime after it exits.
    let launcher = await processCommand('/bin/sh', {
      args: [
        '-c',
        `${argv.map(quote).join(' ')} </dev/null >>${
          quote(`${control}/runner.log`)
        } 2>&1 &`,
      ],
      stdin: 'null',
      stdout: 'null',
      stderr: 'piped',
    }).output()
    if (!launcher.success) {
      throw new Error('sandbox: supervisor launcher failed')
    }
    for (let end = Date.now() + (o.birth ?? 10000); Date.now() < end;) {
      try {
        await rpc<Hello>(ref, { op: 'hello' })
        return
      } catch (e) {
        if (
          !(io.isNotFound(e) ||
            isConnectionRefused(e))
        ) throw e
      }
      await delay()
    }
    await stop(ref)
    throw new Error(
      `sandbox: supervisor failed to start: ${await io.readTextFile(
        `${control}/runner.log`,
      )}`,
    )
  }
  let guestPath = (path: string) => resolve(WORKSPACE, path)
  let lend = (ref: SandboxRef): SandboxConnection => {
    let commandId = (call: string) =>
      derivedEid(`sandbox ${ref.id} call ${call}`)
    let writeBytes = (path: string, bytes: Uint8Array) =>
      rpc<void>(ref, {
        op: 'write',
        path: guestPath(path),
        bytes: bytes.toBase64(),
      })
    let workspace: Workspace = {
      poll: 25,
      start: async (command, cwd, call, session) => {
        let id = call ? commandId(call) : crypto.randomUUID()
        await rpc(ref, {
          op: 'start',
          id,
          command,
          cwd: guestPath(cwd ?? '.'),
          env: o.env?.(session) ?? {},
        })
        return id
      },
      receipt: async (call) => {
        let id = commandId(call)
        return await rpc<Proc | null>(ref, { op: 'look', id }) != null
          ? id
          : undefined
      },
      look: (id) => rpc<Proc | null>(ref, { op: 'look', id }),
      tail: (id, n) => {
        if (!Number.isSafeInteger(n) || n < 0) {
          throw new Error('sandbox: invalid line count')
        }
        return n
          ? rpc<string[]>(ref, { op: 'tail', id, n })
          : Promise.resolve([])
      },
      kill: (id, signal) => rpc<void>(ref, { op: 'kill', id, signal }),
      read: async (path) =>
        new TextDecoder().decode(
          Uint8Array.fromBase64(
            await rpc<string>(ref, { op: 'read', path: guestPath(path) }),
          ),
        ),
      readBytes: async (path, max) => {
        let said = await rpc<string | { size: number }>(ref, {
          op: 'read',
          path: guestPath(path),
          max,
        })
        if (typeof said != 'string') throw tooBig(path, said.size, max)
        return Uint8Array.fromBase64(said)
      },
      stat: (paths) =>
        paths.length
          ? rpc<Stat[]>(ref, { op: 'stat', paths: paths.map(guestPath) })
          : Promise.resolve([]),
      write: (path, content) =>
        writeBytes(path, new TextEncoder().encode(content)),
      writeBytes,
    }
    return { workspace, root: WORKSPACE }
  }
  return {
    request: async (request) => {
      let { dir, control, workspace, overlay } = location(request)
      if (request.image != null) {
        throw new Error('sandbox: this provider cannot boot images')
      }
      if (request.from != null && !o.prepare && !o.layers) {
        throw new Error('sandbox: a commit needs layers or a prepare function')
      }
      return await locked(request, async () => {
        if (await exists(`${root}/.${request.id}.released`)) {
          throw new SandboxReleased(
            'sandbox: sandbox was disposed; request a new id',
          )
        }
        if (!await exists(dir)) {
          let staging = await io.makeTempDir({
            dir: root,
            prefix: `.${request.id}-`,
          })
          try {
            let stagedControl = `${staging}/control`
            await io.mkdir(stagedControl, { mode: 0o700 })
            await io.mkdir(`${staging}/workspace`, { mode: 0o700 })
            let bwrap = [
              '/usr/bin/bwrap',
              '--unshare-all',
              '--new-session',
              // Namespace init ignores TERM and can fork after scope stop's
              // signal pass. Tie its lifetime to the supervisor, including
              // while bubblewrap is still setting up the namespace.
              '--die-with-parent',
              '--cap-drop',
              'ALL',
            ]
            if (o.network) bwrap.push('--share-net')
            for (let path of ['/usr', '/bin', '/lib', '/lib64']) {
              if (await exists(path)) bwrap.push('--ro-bind', path, path)
            }
            for (let path of o.binds ?? []) {
              bwrap.push('--ro-bind', resolve(path), resolve(path))
            }
            bwrap.push(
              '--proc',
              '/proc',
              '--dev',
              '/dev',
              '--tmpfs',
              '/tmp',
            )
            let { layers, missing }: Layers = request.from != null && o.layers
              ? await o.layers(request.from)
              : { layers: [] }
            if (layers.some(({ target }) => !target.startsWith('/'))) {
              throw new Error('sandbox: a layer target must be absolute')
            }
            let base = layers.find((l) => resolve(l.target) == WORKSPACE)
            if (base) {
              await io.mkdir(`${staging}/overlay`, { mode: 0o700 })
              bwrap.push(
                '--overlay-src',
                resolve(base.source),
                '--overlay',
                workspace,
                overlay,
                WORKSPACE,
              )
            } else bwrap.push('--bind', workspace, WORKSPACE)
            for (let { source, target } of layers) {
              if (resolve(target) == WORKSPACE) continue
              bwrap.push('--ro-bind', resolve(source), resolve(target))
            }
            bwrap.push(
              '--clearenv',
              '--setenv',
              'PATH',
              '/usr/bin:/bin',
              '--setenv',
              'HOME',
              WORKSPACE,
            )
            await io.writeTextFile(
              `${stagedControl}/runner.py`,
              sandboxRunner,
              {
                mode: 0o600,
              },
            )
            await io.writeTextFile(
              `${stagedControl}/config.json`,
              JSON.stringify({
                limits: o.limits,
                network: !!o.network,
                from: request.from ?? null,
                missing,
                bwrap,
              }),
              { mode: 0o600 },
            )
            await io.rename(staging, dir)
          } finally {
            if (await exists(staging)) {
              await io.remove(staging, { recursive: true })
            }
          }
        }
        let config = await configuration(request)
        if (config.from != (request.from ?? null)) {
          throw new Error('sandbox: id already requested from another commit')
        }
        await ensure(request)
        let lent = {
          ...lend(request),
          ...config.missing ? { missing: String(config.missing) } : {},
        }
        if (!await exists(`${control}/ready`)) {
          if (request.from != null && o.prepare) {
            await o.prepare(request, lent.workspace, lent.root!)
          }
          await io.writeTextFile(`${control}/ready`, '', { mode: 0o600 })
        }
        return lent
      })
    },
    connect: async (ref) => {
      location(ref)
      return await locked(ref, async () => {
        if (await exists(`${root}/.${ref.id}.released`)) {
          throw new SandboxReleased('sandbox: sandbox was disposed')
        }
        await configuration(ref)
        if (!await exists(`${location(ref).control}/ready`)) {
          throw new Error('sandbox: preparation incomplete; retry request')
        }
        await ensure(ref)
        return lend(ref)
      })
    },
    dispose: async (ref) => {
      location(ref)
      await locked(ref, async () => {
        // Keep the trash receipt outside the workspace. A crash during stop
        // can be retried without recreating or deleting editable files.
        await io.writeTextFile(marker(ref), '', {
          mode: 0o600,
        })
        await stop(ref)
        await archiveStopped(ref)
      })
    },
    archiveReleased: async (ref) => {
      location(ref)
      await locked(ref, async () => {
        if (!archive || !await exists(marker(ref))) return
        await stop(ref)
        await archiveStopped(ref)
      })
    },
    restore: async (ref) => {
      await locked(ref, async () => {
        let released = marker(ref)
        location(ref)
        if (archive && await exists(released)) {
          await transfer(`${archive}/${ref.id}`, root, ref.id)
        }
        await configuration(ref)
        if (await exists(released)) await io.remove(released)
      })
    },
    export: async function* (ref, paths) {
      location(ref)
      for (let path of paths) {
        let guest = guestPath(path)
        if (
          path.startsWith('/') || guest == WORKSPACE ||
          !guest.startsWith('/workspace/')
        ) {
          throw new Error(
            'sandbox: exported paths must be under its directory',
          )
        }
        // Read inside bubblewrap, not on the host: a workspace symlink must
        // never turn a file export into a read of the host's private files.
        let bytes = Uint8Array.fromBase64(
          await rpc<string>(ref, { op: 'export', path: guest }),
        )
        yield { path, bytes }
      }
    },
  }
}
