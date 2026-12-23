/**
 * `@yaks/platform/compiler-worker`: the Worker in front of the compiler
 * (workers/yak/esbuild). A host posts it an app's ask, and it posts the
 * compiler's container (@yaks/esbuild/compile) a job: that ask, with the
 * toolkit catalog captured by that host's deployment beside it. The platform
 * supplies the catalog; an app never does. What the container answers is what
 * this answers.
 *
 * The runtime keeps the container warm while the Durable Object sleeps. A
 * compile cut short by an interrupted container is sent again. What a container
 * fetches and builds it keeps on its shelf (./compiler-shelf.ts, in the object's
 * SQLite), which the next container, started cold, takes from.
 *
 * It also strips TypeScript and JSX with no container woken, so sucrase is in
 * this Worker's upload and not the kernel's, whose every isolate compiles all it
 * uploads (./app-compiler.ts `stripping`), and compiles a module on its own the
 * same way (`compiled`).
 *
 * @module
 */
import { compiler } from '@yaks/esbuild/container'
import type { FileOptions } from '@yaks/esbuild/file'
import { forwarded } from '@yaks/esbuild/forward'
import { compiled, strip } from '@yaks/esbuild/strip'
import { shelf, shelving } from './compiler-shelf.ts'

type Container = Parameters<typeof compiler>[0]
type Door = NonNullable<Parameters<typeof compiler>[3]>

/** What the runtime makes the compiler's object with. */
export type State = {
  container?: Container
  storage: { sql: Parameters<typeof shelf>[0] }
  exports?: { Shelf?: (options: { props: object }) => Door }
}

/** The compiler's object, as its Worker's other entrypoints call it. */
export type Compiler = ReturnType<typeof shelf> & {
  fetch: (request: Request) => Promise<Response>
  warm: () => Promise<void>
  alarm: () => void
}

/** The compiler Worker's bindings. */
export type Env = {
  COMPILER: {
    getByName: (
      name: string,
    ) => Pick<Compiler, 'fetch' | 'warm' | 'take' | 'keep'>
  }
}

// The object whose container compiles, unless a job is replayed; its
// storage holds the one shelf both containers take from.
let HOME = 'cf-singleton-container'

/** The Durable Object that holds the container and its shelf. */
export let compilerObject = (ctx: State): Compiler => {
  let compile = compiler(
    ctx.container!,
    undefined,
    undefined,
    ctx.exports?.Shelf?.({ props: {} }),
  )
  let kept = shelf(ctx.storage.sql)
  return {
    fetch: (request) => compile(request),
    warm: () => compile.warm(),
    take: (key) => kept.take(key),
    keep: (key, bytes) => kept.keep(key, bytes),
    // Consumes the last alarm from a deployment that used the Containers SDK.
    alarm: () => {},
  }
}

/** The container's shelf, which the object intercepts for it. */
export let shelfDoor = (
  env: Env,
): { fetch: (req: Request) => Promise<Response> } => ({
  fetch: (req) => shelving(env.COMPILER.getByName(HOME))(req),
})

/** What a host's binding reaches. */
export let compilerDoor = (env: Env): {
  fetch: (req: Request) => Promise<Response>
  warm: () => Promise<void>
  strip: (path: string, source: string) => string | Promise<string>
  compiled: (path: string, source: string, options: FileOptions) => string
} => ({
  fetch: (req) =>
    forwarded(
      req,
      (job, retry) =>
        env.COMPILER.getByName(retry ? 'replacement' : HOME).fetch(job),
    ),
  // Wakes the compiler ahead of a job its caller knows is coming, so the job
  // finds the object and its container up.
  warm: () => env.COMPILER.getByName(HOME).warm(),
  strip,
  // One module compiled on its own for the browser (@yaks/esbuild/file), for a
  // host that keeps the output under its name.
  compiled,
})
