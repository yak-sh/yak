// What a script's Worker is lent, and its way back to its caller's tools, over
// the Workers runtime's own classes, which the host's entry hands in.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Caller } from '@yaks/egress'
import { mint } from '@yaks/graph'
import type { Evaluate, Result } from './mod.ts'
import type { Lend, Outbound, ScriptAttempt, Tail } from './worker-loader.ts'

/** The host's own entrypoints a script's Worker calls, as the runtime's
 * loopback `exports` hands them. */
export type ScriptServices = {
  ScriptOutbound(
    opts: { props: { caller?: Caller; attempt?: ScriptAttempt } },
  ): Outbound
  ScriptTail(opts: { props: { call: string } }): Tail
  ScriptBrowser(
    opts: { props: { scope: string; attempt?: ScriptAttempt } },
  ): Outbound
}

/** The same capabilities for a script run in a request and in a REPL cell:
 * scoped egress, a tail to settle the bill, and a browser where `browses`. */
export let lending = (services: ScriptServices, browses: boolean): Lend => ({
  outbound: (caller, attempt) =>
    services.ScriptOutbound({
      props: { ...caller ? { caller } : {}, ...attempt ? { attempt } : {} },
    }),
  tail: (call) => services.ScriptTail({ props: { call } }),
  ...browses
    ? {
      browser: (attempt) =>
        services.ScriptBrowser({
          props: { scope: mint(), ...attempt ? { attempt } : {} },
        }),
    }
    : {},
})

type Bridge = Parameters<Evaluate>[1]

/** The bridge as a script's Worker calls it. */
export type ScriptBridge = {
  call(set: string, name: string, args: string): Promise<Result>
  until(): Promise<string>
  read(id: string): Promise<unknown>
  file(app: string, args: string): Promise<Result>
  mount(app: string, paths: string[]): ReturnType<NonNullable<Bridge['mount']>>
}

/** A script's way back to its caller's tools, as the script's Worker calls
 * it over RPC on `Target`, the runtime's `RpcTarget`. workerd runs such a call
 * with no AsyncLocalStorage of the request that made the target, so each call
 * runs in the request's context, taken when the target is made. Without it a
 * nested call's waits were on no tally (@yaks/workerd/hops), so an Operator
 * turn could not say where a script's nested reads spent their time (bug
 * bdf40021), and the request's read memo and directory writes were not the
 * call's. */
export let bridging =
  (Target: abstract new () => object) => (bridge: Bridge): ScriptBridge => {
    let snapshot = AsyncLocalStorage.snapshot()
    let within = <T>(run: () => T): T => snapshot(run) as T
    return new class extends Target {
      call(set: string, name: string, args: string) {
        return within(() => bridge.call(set, name, args))
      }
      until() {
        return within(() => bridge.until?.() ?? new Promise<string>(() => {}))
      }
      read(id: string) {
        return within(() => bridge.read(id))
      }
      file(app: string, args: string) {
        return within(() => bridge.file!(app, args))
      }
      mount(app: string, paths: string[]) {
        return within(() => bridge.mount!(app, paths))
      }
    }()
  }
