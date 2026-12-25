import { AsyncLocalStorage } from 'node:async_hooks'
import { mint } from '@yaks/graph'
import {
  exports as loopback,
  RpcTarget,
  WorkerEntrypoint,
} from 'cloudflare:workers'
import type { Deferred } from '@yaks/workerd'
import type { Caller } from '@yaks/egress'
import { lazy } from '@yaks/fp'
import { type Env, hasScriptBrowser } from '../env.ts'
import type { Evaluate } from '@yaks/code-mode'
import type {
  Lend,
  Outbound,
  ScriptAttempt,
  ScriptTrace,
  Tail,
} from '@yaks/code-mode/worker-loader'
import { caught } from '@yaks/workerd/defects'
import { homeOf } from '../outlast-home.ts'
import type { ScriptBill } from '../script-spend.ts'
import { entered, shelved } from './object-runtime.ts'

// The Worker receives the same capabilities in a request and in a REPL cell:
// scoped egress, a tail to settle the bill, and optional browser access.
export let lending = (env: Env): Lend => {
  let services = loopback as {
    ScriptOutbound(
      opts: { props: { caller?: Caller; attempt?: ScriptAttempt } },
    ): Outbound
    ScriptTail(
      opts: { props: { call: string } },
    ): Tail
    ScriptBrowser(
      opts: { props: { scope: string } },
    ): Outbound
  }
  return {
    outbound: (caller, attempt) =>
      services.ScriptOutbound({
        props: { ...caller ? { caller } : {}, ...attempt ? { attempt } : {} },
      }),
    tail: (call) => services.ScriptTail({ props: { call } }),
    ...hasScriptBrowser(env)
      ? { browser: () => services.ScriptBrowser({ props: { scope: mint() } }) }
      : {},
  }
}

type Bridge = Parameters<Evaluate>[1]

/** A script's way back to its caller's tools, as the script's Worker calls
 * it over RPC. workerd runs such a call with no AsyncLocalStorage of the
 * request that made the target, so each call runs in the request's context,
 * taken when the target is made. Without it a nested call's waits were on no
 * tally (lib/hops.ts), so an Operator turn could not say where a script's
 * nested reads spent their time (bug bdf40021), and the request's read memo
 * and directory writes were not the call's. */
export let bridging = (bridge: Bridge) => {
  let snapshot = AsyncLocalStorage.snapshot()
  let within = <T>(run: () => T): T => snapshot(run) as T
  return new class extends RpcTarget {
    call(set: string, name: string, args: string) {
      return within(() => bridge.call(set, name, args))
    }
    read(id: string) {
      return within(() => bridge.read(id))
    }
    file(app: string, args: string) {
      return within(() => bridge.file!(app, args))
    }
    mount(app: string, path: string) {
      return within(() => bridge.mount!(app, path))
    }
  }()
}

// Loading the evaluator happens on the first script call in this environment.
let evaluating = (env: Env, loader: NonNullable<Env['LOADER']>) =>
  lazy(async () => {
    let [{ evaluator }, { reserveScript, browseScript }] = await Promise.all([
      import('@yaks/code-mode/worker-loader'),
      import('../script-spend.ts'),
    ])
    let repls = env.REPLS
    return evaluator<ScriptBill>(loader, bridging, {
      lend: lending(env),
      report: caught,
      permit: (bill) => reserveScript(env, bill),
      browse: (bill, work) => browseScript(env, bill, work),
      ...repls
        ? { repls: (repl: string) => repls.get(repls.idFromName(repl)) }
        : {},
    })
  })

export let agentEnv = (env: Env): Env => {
  let lent = shelved(env)
  if (!env.LOADER) return lent
  let evaluate = evaluating(env, env.LOADER)
  return {
    ...lent,
    CODE_MODE: async (...args) => (await evaluate())(...args),
  }
}

export let scriptClasses = (): Record<string, Deferred> => ({
  ScriptOutbound: entered(WorkerEntrypoint, ['fetch'], async (ctx, env) => {
    let { scriptOutbound } = await import('../outbound.ts')
    let { caller, attempt } =
      (ctx as { props: { caller?: Caller; attempt?: ScriptAttempt } }).props
    return {
      fetch: async (req: Request) => {
        if (attempt) {
          let objects = env.OUTLAST!
          await objects.get(objects.idFromName(homeOf(attempt.object))).effect(
            attempt.id,
          )
        }
        return scriptOutbound(req, env, caller)
      },
    }
  }),
  ScriptBrowser: entered(WorkerEntrypoint, ['fetch'], async (ctx, env) => {
    let { scriptBrowserDoor } = await import('../script-browser.ts')
    let { scope } = (ctx as { props: { scope: string } }).props
    return { fetch: scriptBrowserDoor(env, scope) }
  }),
  ScriptTail: entered(WorkerEntrypoint, ['tail'], async (ctx, env) => {
    let { settleScript } = await import('../script-spend.ts')
    let { call } = (ctx as { props: { call: string } }).props
    return {
      tail: (events: ScriptTrace[]) => settleScript(env, call, events),
    }
  }),
})
