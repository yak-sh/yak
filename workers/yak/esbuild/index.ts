// yak-esbuild (D-40376): the Worker in front of the compiler. The kernel's
// ESBUILD binding posts it an app's ask, and it posts the compiler's
// container (./Dockerfile, @yaks/esbuild/compile) a job: that ask, with the
// toolkit catalog captured by that kernel deployment beside it. The platform
// supplies the catalog; an app never does. What the container answers is
// what this answers.
//
// The runtime keeps the container warm while the Durable Object sleeps. A
// compile cut short by an interrupted container is sent again. What a
// container fetches and builds it keeps on its shelf (@yaks/platform/compiler-shelf, in the
// object's SQLite), which the next container, started cold, takes from.
//
// It also strips TypeScript and JSX to JavaScript for the kernel, here in the
// Worker with no container woken: the kernel's module walk and code mode
// call `strip` over the binding, so sucrase is in this upload and not the
// kernel's, whose every isolate compiles all it uploads (../esbuild.ts
// `stripping`, T-133988), and compiles a module on its own the same way
// (`compiled`, D-499).
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import { compiled, strip } from '@yaks/esbuild/strip'
import type { FileOptions } from '@yaks/esbuild/file'
import { forwarded } from '../../../packages/esbuild/forward.ts'
import { compiler } from '../../../packages/esbuild/container.ts'
import { shelf, shelving } from '@yaks/platform/compiler-shelf'

type Env = { COMPILER: DurableObjectNamespace<Compiler> }
type Exports = { Shelf?: (options: { props: object }) => Fetcher }

// The object whose container compiles, unless a job is replayed; its
// storage holds the one shelf both containers take from.
let HOME = 'cf-singleton-container'

export class Compiler extends DurableObject<Env> {
  #compile = compiler(
    this.ctx.container!,
    undefined,
    undefined,
    (this.ctx as { exports?: Exports }).exports?.Shelf?.({ props: {} }),
  )
  #shelf = shelf(this.ctx.storage.sql)

  override fetch(request: Request): Promise<Response> {
    return this.#compile(request)
  }

  warm(): Promise<void> {
    return this.#compile.warm()
  }

  take(key: string): Promise<ArrayBuffer | null> {
    return this.#shelf.take(key)
  }

  keep(key: string, bytes: ArrayBuffer): Promise<void> {
    return this.#shelf.keep(key, bytes)
  }

  // Consume the last alarm from a deployment that used the Containers SDK.
  override alarm() {}
}

/** The container's shelf, which the Compiler intercepts for it. */
export class Shelf extends WorkerEntrypoint<Env> {
  override fetch(req: Request): Promise<Response> {
    return shelving(this.env.COMPILER.getByName(HOME))(req)
  }
}

export default class extends WorkerEntrypoint {
  // The runtime sets this; `declare` names its type without a field.
  declare env: Env

  override fetch(req: Request): Promise<Response> {
    return forwarded(
      req,
      (job, retry) =>
        this.env.COMPILER.getByName(retry ? 'replacement' : HOME)
          .fetch(job),
    )
  }

  // Wake the compiler ahead of a job its caller knows is coming, so the job
  // finds the object and its container up.
  warm(): Promise<void> {
    return this.env.COMPILER.getByName(HOME).warm()
  }

  strip(path: string, source: string): string | Promise<string> {
    return strip(path, source)
  }

  // One module compiled on its own for the browser (@yaks/esbuild/file), for
  // a host that keeps the output under its name.
  compiled(path: string, source: string, options: FileOptions): string {
    return compiled(path, source, options)
  }
}
