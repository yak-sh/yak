// One REPL's object (its rows are ./repl-rows.ts): each of its cells runs here
// as its facet, the `Cell` Durable Object class the cell's Dynamic Worker
// exports, so every cell's storage is the REPL's one database. Nothing can
// load new code into a running isolate, so a cell aborts the facet and starts
// it again with its own class; the facet's database carries over. What the
// next cell declares again (./repl.ts `Carried`) is kept here, as
// the facet's storage cannot be read from outside it. Its alarm, an hour after
// the last cell, drops the facet and everything it kept.
import { type Clock, system } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import { HOSTED_LIMITS } from './mod.ts'
import { type Carried, cells } from './repl.ts'
import { STOPPED, timedOut } from './source.ts'
import {
  canceled,
  type Hosting,
  type Lend,
  type Loader,
  overran,
  REPL_BROWSER,
  REPL_CANCELED,
  REPL_REFUSED,
  type Running,
  type ScriptBill,
  workerCode,
} from './worker-loader.ts'
import { LASTS } from './repl-rows.ts'

type Facet = { run(bridge: unknown): Promise<string> }
export type ReplState = {
  storage: {
    kv: {
      get(key: string): unknown
      put(key: string, value: unknown): void
    }
    setAlarm(at: number): Promise<void>
    deleteAll(): Promise<void>
  }
  facets: {
    get(name: string, start: () => { class: unknown }): Facet
    abort(name: string, reason: unknown): void
    delete(name: string): void
  }
}

let CELL = 'cell'
let CARRIED = 'carried'

let refused = (code: string, message: string, started: boolean) =>
  REPL_REFUSED + JSON.stringify({ code, message, started })

type Browsing<Bill extends ScriptBill> = Pick<Hosting<Bill>, 'browse'> & {
  browser?: () => Promise<string>
}

export class Repl<Bill extends ScriptBill = ScriptBill> {
  #queue: Promise<unknown> = Promise.resolve()
  #ctx: ReplState
  #loader: Loader
  #lend: Lend
  #clock: Clock
  #browsing: Browsing<Bill>
  #stopped = Promise.withResolvers<string>()

  constructor(
    ctx: ReplState,
    loader: Loader,
    lend: Lend,
    clock: Clock = system,
    browsing: Browsing<Bill> = {},
  ) {
    this.#ctx = ctx
    this.#loader = loader
    this.#lend = lend
    this.#clock = clock
    this.#browsing = browsing
  }

  /** Run one script that is no cell: it holds this object's thread while it
   * computes instead of its caller's, and nothing of it is kept. */
  async once(
    modules: Record<string, string>,
    bridge: unknown,
    running: Omit<Running<Bill>, 'repl' | 'apart'>,
  ): Promise<string> {
    using call = this.#loader.load(workerCode(modules, this.#lend, running))
      .getEntrypoint().run(bridge)
    // Orphan cleanup, not the execution deadline: a live caller delivers
    // that deadline through the bridge, then lets the Worker answer.
    // Leaving disposes the call, which ends the script.
    let cancel = this.#clock.after(
      HOSTED_LIMITS.wallMs + 3000,
      () => this.#end('timeout', timedOut(HOSTED_LIMITS.wallMs)),
    )
    try {
      return await Promise.race([call, this.#stopped.promise])
    } catch (error) {
      // Most often the caller was reset and nobody hears this, which is no
      // failure of the script's object. A caller still there reports it.
      if (canceled(error)) return refused(REPL_CANCELED, error.message, true)
      throw error
    } finally {
      cancel()
    }
  }

  /** End the script `once` runs: its caller has stopped listening. */
  stop(): Promise<void> {
    this.#end('stopped', STOPPED)
    return Promise.resolve()
  }

  // Answered as a cell's refusal is, since a thrown error loses its code.
  #end(code: string, message: string) {
    this.#stopped.resolve(refused(code, message, true))
  }

  /** Run a cell once the cells asked before it have ended. */
  run(
    modules: Record<string, string>,
    bridge: unknown,
    running: Omit<Running<Bill>, 'repl'>,
  ): Promise<string> {
    let turn = this.#queue.then(() => this.#cell(modules, bridge, running))
    this.#queue = turn.catch(() => {})
    return turn
  }

  async #cell(
    modules: Record<string, string>,
    bridge: unknown,
    running: Omit<Running<Bill>, 'repl'>,
  ) {
    let { storage, facets } = this.#ctx
    let { browser, browse } = this.#browsing
    let implicit = false, started = false
    try {
      let text = await cells({
        read: () => storage.kv.get(CARRIED) as Carried | undefined,
        write: (carried) => storage.kv.put(CARRIED, carried),
      }, async (loaded) => {
        let browses = 'puppeteer.js' in loaded
        implicit = browses && !('puppeteer.js' in modules)
        if (browses && !this.#lend.browser) {
          throw new CallError('unavailable', 'no browser is bound here')
        }
        let run = async () => {
          let worker = this.#loader.load(
            workerCode(loaded, this.#lend, running),
          )
          facets.abort(CELL, new Error('the next cell starts'))
          let facet = facets.get(CELL, () => ({
            class: worker.getDurableObjectClass('Cell'),
          }))
          try {
            started = true
            return await facet.run(bridge)
          } catch (error) {
            // The cell used up its own limits: its script's failure, not ours.
            throw overran(error)
              ? new CallError('script', error.message)
              : error
          } finally {
            await storage.setAlarm(this.#clock.now() + LASTS)
          }
        }
        // Explicit browser cells are already held by the outer evaluator.
        // Restored browser code is only known here, before lending the binding.
        return implicit && running.bill && browse
          ? await browse(running.bill, run)
          : await run()
      }, browser)(modules)
      return implicit ? REPL_BROWSER + text : text
    } catch (error) {
      // An error thrown to the caller loses its code, so a refusal is answered.
      // `started` says whether a facet ran to settle the CPU hold.
      if (error instanceof CallError) {
        return refused(error.code, error.message, started)
      }
      if (canceled(error)) return refused(REPL_CANCELED, error.message, started)
      throw error
    }
  }

  /** The REPL has ended: its facet's database and what it carried go. */
  async alarm(): Promise<void> {
    this.#ctx.facets.delete(CELL)
    await this.#ctx.storage.deleteAll()
  }
}
