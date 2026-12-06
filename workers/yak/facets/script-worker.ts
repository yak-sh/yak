import { AsyncLocalStorage } from 'node:async_hooks'
import { mint } from '@yaks/graph'
import {
  exports as loopback,
  RpcTarget,
  WorkerEntrypoint,
} from 'cloudflare:workers'
import type { Deferred } from '@yaks/workerd'
import type { Caller } from '@yaks/egress'
import { type Env, hasScriptBrowser } from '../env.ts'
import type { ScriptAttempt } from '../outlast.ts'
import { homeOf } from '../outlast-home.ts'
import { entered, shelved } from './object-runtime.ts'

// What a script's Worker is lent (code-runtime.ts `Lend`), the same for a
// script run in the request and a REPL's cell run in its object: egress for
// its caller, the tail that settles its bill, and yak-browser's browser.
export let lending = (env: Env): import('../code-runtime.ts').Lend => {
  let services = loopback as {
    ScriptOutbound(
      opts: { props: { caller?: Caller; attempt?: ScriptAttempt } },
    ): import('../code-runtime.ts').Outbound
    ScriptTail(
      opts: { props: { call: string } },
    ): import('../code-runtime.ts').Tail
    ScriptBrowser(
      opts: { props: { scope: string } },
    ): import('../code-runtime.ts').Outbound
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

type Bridge = Parameters<
  Parameters<typeof import('../code-runtime.ts').evaluator>[1]
>[0]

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
  }()
}

// Agent entrypoints share the same isolated code evaluator, loaded with the
// first of them.
export let agentEnv = async () => {
  let [{ evaluator }, { reserveScript, browseScript }] = await Promise.all([
    import('../code-runtime.ts'),
    import('../script-spend.ts'),
  ])
  return (env: Env): Env => ({
    ...shelved(env),
    ...(env.LOADER
      ? {
        CODE_MODE: evaluator(
          env.LOADER,
          bridging,
          {
            lend: lending(env),
            permit: (bill) => reserveScript(env, bill),
            browse: (bill, work) => browseScript(env, bill, work),
            ...env.REPLS
              ? {
                repls: (repl: string) =>
                  env.REPLS!.get(env.REPLS!.idFromName(repl)),
              }
              : {},
          },
        ),
      }
      : {}),
  })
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
      tail: (events: import('../script-spend.ts').ScriptTrace[]) =>
        settleScript(env, call, events),
    }
  }),
})
