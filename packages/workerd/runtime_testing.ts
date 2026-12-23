// `cloudflare:workers` under Deno (not part of the published package): the
// entrypoint, object and RPC base classes a Worker's classes extend, and
// `waitUntil`. `workersRuntime` (./resolve_testing.ts) points the name here; a
// bundle always gets the runtime's own.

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
