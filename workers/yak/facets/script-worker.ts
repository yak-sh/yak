import {
  exports as loopback,
  RpcTarget,
  WorkerEntrypoint,
} from 'cloudflare:workers'
import type { Deferred } from '@yaks/workerd'
import type { Caller } from '@yaks/egress'
import { lazy } from '@yaks/fp'
import { type Env, hasScriptBrowser } from '../env.ts'
import {
  bridging,
  lending as lent,
  type ScriptServices,
} from '@yaks/code-mode/script-worker'
import type {
  Lend,
  ScriptAttempt,
  ScriptTrace,
} from '@yaks/code-mode/worker-loader'
import { caught } from '@yaks/workerd/defects'
import { readable } from '@yaks/workerd/fetch'
import { homeOf } from '@yaks/connector/outlast-home'
import type { ScriptBill } from '../script-spend.ts'
import { entered, shelved } from './object-runtime.ts'

/** What a script's Worker is lent here (@yaks/code-mode/script-worker). */
export let lending = (env: Env): Lend =>
  lent(loopback as ScriptServices, hasScriptBrowser(env))

// Loading the evaluator happens on the first script call in this environment.
let evaluating = (env: Env, loader: NonNullable<Env['LOADER']>) =>
  lazy(async () => {
    let [{ evaluator }, { reserveScript, browseScript }] = await Promise.all([
      import('@yaks/code-mode/worker-loader'),
      import('../script-spend.ts'),
    ])
    let repls = env.REPLS
    return evaluator<ScriptBill>(loader, bridging(RpcTarget), {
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
  let kept = shelved(env)
  if (!env.LOADER) return kept
  let evaluate = evaluating(env, env.LOADER)
  return {
    ...kept,
    CODE_MODE: async (...args) => (await evaluate())(...args),
  }
}

// Record that a script's attempt is about to do what may change state: in its
// space's store for an Operator's, else in the object that outlasts it. It
// throws where another attempt has taken the call up.
let recorded = async (env: Env, attempt: ScriptAttempt, what: string) => {
  if (!attempt.space) {
    let objects = env.OUTLAST!
    return await objects.get(objects.idFromName(homeOf(attempt.object)))
      .effect(attempt.id)
  }
  let [{ builderOf }, { graphOver }, { changing, marking }] = await Promise.all(
    [
      import('../build-door.ts'),
      import('@yaks/operator/operator-graph'),
      import('@yaks/code-mode/script-runs'),
    ],
  )
  marking(attempt.object, what)
  await changing(
    { store: graphOver(builderOf(env, attempt.space)), by: attempt.space },
    attempt.object,
    attempt.id,
    env.CLOCK?.now() ?? Date.now(),
  )
}

export let scriptClasses = (): Record<string, Deferred> => ({
  ScriptOutbound: entered(WorkerEntrypoint, ['fetch'], async (ctx, env) => {
    let { scriptOutbound } = await import('../outbound.ts')
    let { caller, attempt } =
      (ctx as { props: { caller?: Caller; attempt?: ScriptAttempt } }).props
    return {
      fetch: async (req: Request) => {
        // A read changes nothing in an Operator's own record; the object that
        // outlasts a script records every request.
        if (attempt && !(attempt.space && readable(req))) {
          await recorded(env, attempt, `fetch ${req.method}`)
        }
        return scriptOutbound(req, env, caller)
      },
    }
  }),
  ScriptBrowser: entered(WorkerEntrypoint, ['fetch'], async (ctx, env) => {
    let { scriptBrowserDoor } = await import('../script-browser.ts')
    let { scope, attempt } =
      (ctx as { props: { scope: string; attempt?: ScriptAttempt } }).props
    let door = scriptBrowserDoor(env, scope)
    let marked: Promise<void> | undefined
    return {
      fetch: async (req: Request) => {
        if (attempt) await (marked ??= recorded(env, attempt, 'browser'))
        return await door(req)
      },
    }
  }),
  ScriptTail: entered(WorkerEntrypoint, ['tail'], async (ctx, env) => {
    let { settleScript } = await import('../script-spend.ts')
    let { call } = (ctx as { props: { call: string } }).props
    return {
      tail: (events: ScriptTrace[]) => settleScript(env, call, events),
    }
  }),
})
