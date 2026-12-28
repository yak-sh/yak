// Picking the agents a restart left running back up: the duty a host holds at
// `@yaks/spawn` (@yaks/cli `Host.duties`) for as long as it is up.
//
// An agent outlives whoever launched it, by design, so a fresh server finds
// runs it has no memory of — a pid in a row, a log file with unread lines in
// it — and {@link resume} picks both back up. Following a run is tailing its log
// until it ends, and a second tail over one log imports every line twice, so
// one process follows them, and it keeps the right to for as long as its tails
// run: the duty's lease, which the host renews while the process is up and
// gives back when it closes.
//
// It goes on looking while it holds the duty ({@link takeUp}), every `sweep`
// ms: a process that is leaving can still finish a start it began, after this
// one looked, and one that ends mid-start leaves a session taken that nothing
// launched. Both are this duty's to take up.
//
// A run the start effect launched is handed to it with no watcher, so it looks
// for those every `look` ms.
//
// Between looks it starts queued work on an account about to lose plan use
// (./fill.ts), where the graph keeps a board of what may start.
//
// A one-shot command is handed the pass with a signal that has already
// aborted, and adopts nothing. Its tails would outlive the lease it gives back
// on its way out, and the next process to take the lease would tail the same
// logs beside them. The lines wait in the log, and the process that stays up
// reads them on from where the transcript stands.

import { sleep } from '@yaks/effects'
import {
  detaching,
  type Host,
  type Options,
  reporting,
  revealing,
} from './effects.ts'
import { type Opts, resume, takeUp } from './run.ts'
import type { Runner } from '@yaks/tools'
import { caller } from './call.ts'
import { fill } from './fill.ts'

/** How often the duty looks again for runs nobody reads (ms). */
export let SWEEP = 30_000

/** How often it looks for the runs just handed to it (ms). */
export let LOOK = 500

/**
 * The duty, with providers of your own added — the same `adapters` a server
 * with its own providers hands `spawning` (./effects.ts).
 *
 * ```ts ignore
 * import { adopting } from '@yaks/spawn/service'
 * import { adapters } from '@yaks/spawn'
 *
 * export let service = adopting({ adapters: { ...adapters, mine } })
 * ```
 */
export let adopting =
  (o: Opts & { sweep?: number; look?: number } = {}) =>
  async (
    host: Pick<Host, 'graph' | 'vault' | 'report' | 'defer'> & {
      runner?: Runner
    },
    options: Options = {},
    signal: AbortSignal = AbortSignal.abort(),
  ): Promise<void> => {
    if (signal.aborted || options.starts === false) return
    let report = reporting(o, host)
    let opts: Opts = {
      ...options,
      ...o,
      signal,
      report,
      detach: detaching(o, host),
      reveal: revealing(o, host),
    }
    let at = performance.now()
    await resume(host.graph, opts).then(() => {
      console.info(
        `spawn recovery checked in ${Math.round(performance.now() - at)} ms`,
      )
    }, report)
    let swept = Date.now()
    while (!signal.aborted) {
      await sleep(o.look ?? LOOK, signal)
      if (signal.aborted) return
      if (Date.now() - swept < (o.sweep ?? SWEEP)) {
        await takeUp(host.graph, opts, { handed: true }).catch(report)
        continue
      }
      swept = Date.now()
      await takeUp(host.graph, opts).catch(report)
      if (signal.aborted) return
      await fill(host.graph, (by) => {
        if (!host.runner) throw new Error('this host runs no tools')
        return caller(host.runner, by ? { by } : {})
      }).catch(report)
    }
  }

/** The duty, with the providers this package ships. */
export let service: ReturnType<typeof adopting> = adopting()
