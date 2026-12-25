// The task-local carrier a server runtime gives the trace (Deno, Node, or a
// Worker with node compatibility), installed by importing this: once per
// runtime, whatever hosts it composes. A module of its own, so what reads the
// context depends on this much and on no host (@yaks/fp/fills).
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Context, installContext } from './mod.ts'

let local = new AsyncLocalStorage<Context | undefined>()
installContext({
  get: () => local.getStore(),
  run: (ctx, work) => local.run(ctx, work),
})
