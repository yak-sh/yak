// This program's operating-system boundary. Callers do not depend on its runtime.
import {
  constants,
  cpus,
  format,
  fs,
  hostname as host,
  inspect,
  loadavg,
  pathToFileURL,
  process,
  Readable,
  release,
  uptime,
  Writable,
} from '#platform'
export { type Env, env } from './env.ts'
export { build, os } from './platform.ts'

export { cpus, format, inspect, loadavg }
export {
  clearInterval,
  clearTimeout,
  setInterval,
  setTimeout,
} from '#platform/timers'
export type Signal = NodeJS.Signals
export type {
  ChildProcess,
  CommandOptions,
  CommandOutput,
  CommandStatus,
} from './command.ts'
export let args: string[] = process.argv.slice(2)
export let pid = process.pid
export let ppid = process.ppid
export let cwd = (): string => process.cwd()
export let execPath = (): string => process.execPath
// Deno names a module run from a URL (`deno run jsr:…`) only as
// `Deno.mainModule`: its `process.argv[1]` is a placeholder file.
let deno = (globalThis as { Deno?: { mainModule: string } }).Deno
let main = (): string =>
  deno?.mainModule ??
    (process.argv[1] ? pathToFileURL(process.argv[1]).href : '')
export let mainModule: string = main()

/** Read again what this module read of its process as it loaded. A program
 * started from a heap snapshot loaded it in the process that built the
 * snapshot, so it calls this first; every importer sees the new values. */
export let resume = (): void => {
  args = process.argv.slice(2)
  pid = process.pid
  ppid = process.ppid
  mainModule = main()
}

// Deno tells a main module whose top-level await rejected as an unhandled
// rejection, the same way it tells a promise nobody held. Importing the main
// module after it failed rejects with that same reason; an import made while
// it still runs says nothing of how it ends, so each question imports anew. A
// Worker has no `Deno.mainModule`, and its `argv[1]` names the main thread's
// module, so a Worker never imports it.
let NONE = Symbol('none')

/** Whether `reason`, met as an unhandled rejection, is the main module's own
 * failure (a top-level await that rejected) rather than a promise nobody
 * held. Answers within `ms`. */
export let mainFailed = async (reason: unknown, ms = 50): Promise<boolean> => {
  if (!deno?.mainModule) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  let failure = await Promise.race([
    import(deno.mainModule).then(() => NONE, (failure) => failure),
    new Promise((done) => timer = setTimeout(done, ms, NONE)),
  ])
  clearTimeout(timer)
  return failure !== NONE && failure === reason
}
export let version = { ...process.versions }
export let runtimeName = process.versions.deno ? 'deno' : 'node'
export let runtimeVersion = process.versions.deno ?? process.versions.node
export let osRelease = release
export let uid = (): number | null => process.getuid?.() ?? null

/** The group this process runs as, or null where the system has none. */
export let gid = (): number | null => process.getgid?.() ?? null
/** When this machine last started, in milliseconds since the epoch. */
export let booted = (): number => Date.now() - uptime() * 1000
/** What this machine calls itself. */
export let hostname = (): string => host()
export let exit = (code?: number): never => process.exit(code)
export let setExitCode = (code: number): void => {
  process.exitCode = code
}
export let kill = (pid: number, signal: Signal | number = 'SIGTERM'): void => {
  process.kill(pid, signal)
}
/** The parent's IPC channel closing, including before this listener starts.
 * The channel is separate from stdin and is not inherited by grandchildren. */
export let disconnected = (
  source: {
    connected?: boolean
    once: (event: 'disconnect', listener: () => void) => unknown
  } = process,
): Promise<void> =>
  new Promise((resolve) =>
    source.connected ? source.once('disconnect', resolve) : resolve()
  )
export let addSignalListener = (signal: Signal, fn: () => void): void => {
  process.on(signal, fn)
}
export let removeSignalListener = (signal: Signal, fn: () => void): void => {
  process.off(signal, fn)
}
/** Hear each rejection nobody held, which then does not end the process,
 * until the returned function is called. Deno tells the global scope of one
 * and Node tells `process`. */
export let onStray = (heard: (reason: unknown) => void): () => void => {
  if (!deno) {
    process.on('unhandledRejection', heard)
    return () => void process.off('unhandledRejection', heard)
  }
  let told = (event: PromiseRejectionEvent) => {
    event.preventDefault()
    heard(event.reason)
  }
  globalThis.addEventListener('unhandledrejection', told)
  return () => globalThis.removeEventListener('unhandledrejection', told)
}
export let cpuUsage = process.cpuUsage
export let memoryUsage = (): NodeJS.MemoryUsage => process.memoryUsage()

// glibc keeps what a process frees resident, for its next allocations: a test
// runtime that closed hundreds of databases still held 280 MB of their pages.
// `malloc_trim` gives it back. Deno alone opens a library, and only glibc's
// libc has the call (musl's and macOS's do not), so elsewhere `trim` does
// nothing.
type Trims = { symbols: { malloc_trim: (pad: bigint) => number } }
let trims: Trims | null | undefined
let libc = (): Trims | null => {
  let deno = (globalThis as unknown as {
    Deno?: { dlopen: (path: string, symbols: object) => Trims }
  }).Deno
  if (!deno || process.platform != 'linux') return null
  try {
    return deno.dlopen('libc.so.6', {
      malloc_trim: { parameters: ['usize'], result: 'i32' },
    })
  } catch {
    // A libc that is not glibc's.
    return null
  }
}

/** Gives the memory this process freed back to the system, where it can. */
export let trim = (): void => {
  ;(trims === undefined ? trims = libc() : trims)?.symbols.malloc_trim(0n)
}
export let signalCode = (signal: Signal | null): number =>
  signal ? 128 + (constants.signals[signal] ?? 0) : 1
export let unrefTimer = (timer: unknown): void => {
  if (
    timer && typeof timer == 'object' && 'unref' in timer &&
    typeof timer.unref == 'function'
  ) timer.unref()
}
export type Input = {
  isTerminal: () => boolean
  setRaw: (raw: boolean, options?: { cbreak?: boolean }) => void
  readable: ReadableStream<Uint8Array<ArrayBuffer>>
  read: (buffer: Uint8Array, signal?: AbortSignal) => Promise<number | null>
  readSync: (buffer: Uint8Array) => number | null
}
export type Output = {
  isTerminal: () => boolean
  writeSync: (buffer: Uint8Array) => number
  write: (buffer: Uint8Array) => Promise<number>
  writable: WritableStream<Uint8Array>
}
let input: ReadableStream<Uint8Array<ArrayBuffer>> | undefined
export let stdin: Input = {
  isTerminal: () => !!process.stdin.isTTY,
  setRaw: (raw: boolean, _options?: { cbreak?: boolean }) => {
    process.stdin.setRawMode(raw)
  },
  get readable(): ReadableStream<Uint8Array<ArrayBuffer>> {
    return input ??= Readable.toWeb(process.stdin) as ReadableStream<
      Uint8Array<ArrayBuffer>
    >
  },
  read: async (buffer, signal): Promise<number | null> => {
    signal?.throwIfAborted()
    let stream = process.stdin
    let chunk: Buffer | null = stream.read(buffer.length)
    if (!chunk) {
      if (stream.readableEnded) return null
      await new Promise<void>((resolve, reject) => {
        let clear = () => {
          stream.off('readable', ready)
          stream.off('error', failed)
          stream.off('end', ready)
          signal?.removeEventListener('abort', aborted)
        }
        let ready = () => {
          clear()
          resolve()
        }
        let failed = (error: Error) => {
          clear()
          reject(error)
        }
        let aborted = () => {
          clear()
          reject(signal?.reason)
        }
        stream.once('readable', ready)
        stream.once('error', failed)
        stream.once('end', ready)
        signal?.addEventListener('abort', aborted, { once: true })
      })
      signal?.throwIfAborted()
      chunk = stream.read(buffer.length) ?? stream.read()
    }
    if (!chunk) return null
    let count = Math.min(buffer.length, chunk.length)
    buffer.set(chunk.subarray(0, count))
    if (chunk.length > count) stream.unshift(chunk.subarray(count))
    return count
  },
  readSync: (buffer: Uint8Array) =>
    fs.readSync(0, buffer, 0, buffer.length, null) || null,
}
let output = (
  stream: () => typeof process.stdout | typeof process.stderr,
  fd: number,
): Output => ({
  isTerminal: () => !!stream().isTTY,
  writeSync: (buffer: Uint8Array) => fs.writeSync(fd, buffer),
  write: (buffer: Uint8Array): Promise<number> =>
    new Promise((resolve, reject) => {
      stream().write(
        buffer,
        (error) => error ? reject(error) : resolve(buffer.length),
      )
    }),
  get writable(): WritableStream<Uint8Array> {
    return Writable.toWeb(stream())
  },
})
export let stdout: Output = output(() => process.stdout, 1)
export let stderr: Output = output(() => process.stderr, 2)
export let consoleSize = (): { columns: number; rows: number } => ({
  columns: process.stdout.columns ?? 80,
  rows: process.stdout.rows ?? 24,
})
