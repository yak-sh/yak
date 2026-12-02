// `cloudflare:workers` under Deno, for the one module that asks for it there:
// the OAuth provider identity.ts is built on imports it for one `instanceof`,
// and the kernel in memory (probe.ts `kernel`) serves identity.ts. A resolve
// hook points the name here (./runtime-resolve.ts); esbuild never runs it, so
// a bundle always gets the runtime's own.
//
// What is here is what the provider asks of it: the entrypoint base class,
// the object and RPC base classes the Worker's classes extend
// (facets/kernel-worker.ts, read by index_test.ts), and the one global it reads as it loads, the compatibility flags
// wrangler.toml gives the Worker, which is where it learns whether it may
// fetch a client's metadata document (identity.ts `cimd`).
import * as io from '@yaks/file/io'
import { parse } from 'smol-toml'

type Flags = { compatibility_flags: string[] }
let { compatibility_flags } = parse(
  io.readTextFileSync(new URL('./wrangler.toml', import.meta.url)),
) as Flags
;(globalThis as { Cloudflare?: unknown }).Cloudflare ??= {
  compatibilityFlags: Object.fromEntries(
    compatibility_flags.map((flag) => [flag, true]),
  ),
}

export class WorkerEntrypoint<E = unknown> {
  ctx: unknown
  env: E
  constructor(ctx: unknown, env: E) {
    this.ctx = ctx
    this.env = env
  }
}

export class DurableObject<E = unknown> extends WorkerEntrypoint<E> {}

export class WorkflowEntrypoint<E = unknown> extends WorkerEntrypoint<E> {}

export class RpcTarget {}
export let exports = {}

// Retain an invocation's asynchronous delivery in the caller's process.
let pending = new Set<Promise<unknown>>()
export let waitUntil = (work: Promise<unknown>) => {
  pending.add(work)
  void work.then(() => pending.delete(work), () => pending.delete(work))
}
