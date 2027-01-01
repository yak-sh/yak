// Cloudflare isolates each script. The host lends only the scoped tool
// bridge, egress, and to a script that launches one, Cloudflare's browser.
// A REPL's cell runs the Worker as a facet of its REPL object.
import { ENDED, type Evaluate, HOSTED_LIMITS } from './mod.ts'
import type { Caller } from '@yaks/egress'
import { mint } from '@yaks/graph'
import {
  jittered,
  moved,
  retried,
  untouched,
} from '@yaks/durable-object/resets'
import { CallError } from '@yaks/tools/errors'

export type ScriptBill = { call: string }
/** A billed run's hold on its space's budget. Its tail settles it. */
export type ScriptHold = {
  /** give it back: the run was never sent */
  release(): Promise<boolean>
  /** end it unmeasured: the run was cut off, and one still queued in its REPL
   * has no tail to settle it. A tail that does arrive is still charged. */
  estimate(): Promise<boolean>
  /** the run is over and no longer counts as running. What it held waits for
   * its tail, which can arrive well after the result does. */
  stopped(): Promise<boolean>
}
export type ScriptTrace = { readonly cpuTime: number }
/** Where a script's attempt is recorded: the outlasting object's key, or, with
 * `space`, the call in that space's Operator store (./script-runs.ts). */
export type ScriptAttempt = { object: string; id: string; space?: string }

export type Outbound = { fetch(req: Request): Promise<Response> }
/** How a script is run: for whom, billed to whom, and in which REPL. */
export type Running<Bill extends ScriptBill = ScriptBill> = {
  caller?: Caller
  bill?: Bill
  isolated?: boolean
  /** load it from an object of its own, where the host has them: a Worker
   * computes on the thread of whatever loaded it, which stands still
   * meanwhile (T-12894) */
  apart?: boolean
  repl?: string
  attempt?: ScriptAttempt
}
export type CodeEvaluate<Bill extends ScriptBill = ScriptBill> = (
  ...args: [...Parameters<Evaluate>, options?: Running<Bill>]
) => ReturnType<Evaluate>
export type Tail = { tail(events: ScriptTrace[]): Promise<void> }

/** The Worker a script runs as. */
export type Code = {
  compatibilityDate: string
  compatibilityFlags: string[]
  mainModule: string
  modules: Record<string, string>
  env: { BROWSER?: Outbound }
  globalOutbound: Outbound | null
  limits: { cpuMs: number; subRequests: number }
  tails?: Tail[]
}

export type Loader = {
  load(code: Code): {
    getEntrypoint(): {
      run(bridge: unknown): PromiseLike<string> & Disposable
    }
    getDurableObjectClass(name: string): unknown
  }
}

/** What a script's Worker is lent: egress for its caller, the tail that
 * settles its bill, and the browser it may launch. */
export type Lend = {
  outbound?: (caller?: Caller, attempt?: ScriptAttempt) => Outbound
  tail?: (call: string) => Tail
  browser?: (attempt?: ScriptAttempt) => Outbound
}

/** A script's Worker, as `lend` lends it for this run. */
export let workerCode = (
  modules: Record<string, string>,
  lend: Lend,
  { caller, bill, isolated, attempt }: Running = {},
): Code => ({
  compatibilityDate: '2026-11-01',
  compatibilityFlags: ['nodejs_compat'],
  mainModule: 'script.js',
  modules,
  env: 'puppeteer.js' in modules && lend.browser
    ? { BROWSER: lend.browser(attempt) }
    : {},
  globalOutbound: isolated ? null : lend.outbound?.(caller, attempt) ?? null,
  limits: { cpuMs: HOSTED_LIMITS.cpuMs, subRequests: 128 },
  ...bill && lend.tail ? { tails: [lend.tail(bill.call)] } : {},
})

// Only the trusted REPL host can add either prefix to a script's JSON. A
// refusal says whether the script had `started`, and so whether it is charged.
export let REPL_BROWSER = 'browser:'
export let REPL_REFUSED = 'refused:'
/** The refusal's code for a run whose call was {@link canceled}. */
export let REPL_CANCELED = 'canceled'

/** A REPL's object, which runs each of its cells, or `once` one script that
 * runs apart from its caller and keeps nothing. */
export type Repls<Bill extends ScriptBill = ScriptBill> = (repl: string) => {
  once(
    modules: Record<string, string>,
    bridge: unknown,
    running: Omit<Running<Bill>, 'repl' | 'apart'>,
  ): PromiseLike<string> & Disposable
  /** End the script `once` runs. Disposing the call to `once` tells its object
   * nothing, so the script would go on making requests (T-12900). */
  stop(): PromiseLike<void>
  run(
    modules: Record<string, string>,
    bridge: unknown,
    running: Omit<Running<Bill>, 'repl'>,
  ): PromiseLike<string> & Disposable
}

type Bridge = Parameters<Evaluate>[1]
/** What of the bridge a script's Worker is handed: all but `prepare`, which
 * times the host's own work before the script runs. */
type Lent = Omit<Bridge, 'prepare'>

export type Hosting<Bill extends ScriptBill = ScriptBill> = {
  lend?: Lend
  /** hold a billed run's most CPU on its space's budget */
  permit?: (bill: Bill) => Promise<ScriptHold>
  /** hold and charge a billed run's browser time, when it may launch one */
  browse?: <T>(bill: Bill, work: () => Promise<T>) => Promise<T>
  repls?: Repls<Bill>
  /** how a resend of a run the runtime never started waits out its pause
   * (@yaks/durable-object/resets `jittered` by default) */
  pause?: (ms: number) => Promise<void>
  /** Report an unexpected loader or reservation failure to the host. */
  report?: (error: unknown, tags: { where: string }) => void
}

/** The runtime killed the script for using up its own CPU or memory. The kill
 * can carry the `overloaded` flag of a call that never ran, but the script did
 * run, so it is never sent again. */
export let overran = (error: unknown): error is Error =>
  error instanceof Error &&
  /\bexceeded (its )?(CPU time|memory) limit/i.test(error.message)

/** The runtime canceled the other side of a call, as it does when the object
 * that lent a script its bridge is reset while the script runs. */
export let canceled = (error: unknown): error is Error =>
  error instanceof Error &&
  /execution context responding to this call was canceled/i.test(error.message)

/** What a run hears when the runtime moved the object it ran in while it
 * ran, as each deploy does to every object: the work is the caller's to run
 * again, as only the caller can tell what it already changed. yaks.app
 * deploys many times a day, so the caller hears this is routine and not a
 * fault to report (an Operator filed one as `platform_bug`). */
export let CUT: string =
  'a yaks.app update restarted the script while it ran. ' +
  'Updates are routine, so this is not a fault to report. Tool calls ' +
  'and requests it made before then may have taken effect: check what ' +
  'changed, then run what is left in another code_mode call'
let KEPT = '; the REPL keeps what its earlier cells kept'

export let evaluator = <Bill extends ScriptBill>(
  loader: Loader,
  target: (bridge: Bridge) => Lent,
  { lend = {}, permit, browse, repls, pause = jittered(), report }: Hosting<
    Bill
  > = {},
): CodeEvaluate<Bill> =>
async (modules, bridge, signal, running = {}) => {
  let { bill, repl } = running
  let hold: ScriptHold | undefined
  let sent = false, cut = false
  try {
    signal.throwIfAborted()
    let browses = 'puppeteer.js' in modules
    if (browses && !lend.browser) {
      throw new CallError('unavailable', 'no browser is bound here')
    }
    if (repl && !repls) {
      throw new CallError('unavailable', 'no REPL is bound here')
    }
    // The hold is the host's work, so it is timed as `script_prepare` and not
    // as the script's own command (bug bdf40021).
    hold = bill && permit ? await bridge.prepare(() => permit(bill)) : undefined
    signal.throwIfAborted()
    let started = (own?: ReturnType<Repls<Bill>>) => {
      let { repl: _, apart: __, ...rest } = running
      return repl
        ? repls!(repl).run(modules, target(bridge), rest)
        : own
        ? own.once(modules, target(bridge), rest)
        : loader.load(workerCode(modules, lend, running)).getEntrypoint()
          .run(target(bridge))
    }
    let run = async () => {
      // Loader and entrypoint handles aren't disposable; the RPC call is.
      let own = running.apart && !repl ? repls?.(mint()) : undefined
      using call = started(own)
      sent = true
      let abort = () => {
        call[Symbol.dispose]()
        // An object moved meanwhile has already ended its script.
        own?.stop().then(undefined, (error) => {
          if (!moved(error)) report?.(error, { where: 'stop script' })
        })
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        return await call
      } finally {
        signal.removeEventListener('abort', abort)
      }
    }
    // A run the runtime says it never started is sent again; one it cut
    // off after it started may have changed state, so its caller hears so.
    let fresh = (error: unknown) => untouched(error) && !overran(error)
    let send = () => retried(run, true, fresh, pause)
    let text = browses && bill && browse
      ? await browse(bill, send)
      : await send()
    if ((repl || running.apart) && text.startsWith(REPL_REFUSED)) {
      let { code, message, started } = JSON.parse(
        text.slice(REPL_REFUSED.length),
      )
      sent = !!started
      // Its object leaves this to a caller still here, which reports it below.
      if (code == REPL_CANCELED) throw new Error(message)
      throw new CallError(code, message)
    }
    if (repl && text.startsWith(REPL_BROWSER)) {
      bridge.browses?.()
      return text.slice(REPL_BROWSER.length)
    }
    return text
  } catch (error) {
    cut = moved(error)
    if (signal.aborted) throw new CallError('expired', ENDED)
    if (error instanceof CallError) throw error
    if (cut) {
      throw new CallError('unavailable', CUT + (repl ? KEPT : ''))
    }
    let message = error instanceof Error ? error.message : String(error)
    if (
      /CPU time|memory limit|exceeded.*limit|subrequest|syntaxerror|syntax error|no such module/i
        .test(message)
    ) throw new CallError('script', message.slice(0, 1024))
    report?.(error, { where: 'code mode evaluator' })
    throw error
  } finally {
    if (hold) {
      let end = !sent ? hold.release : cut ? hold.estimate : hold.stopped
      await end().catch((error) =>
        report?.(error, { where: 'release script reservation' })
      )
    }
  }
}
