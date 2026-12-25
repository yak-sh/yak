// The effect that embeds a store's owed texts, for a host that keeps no service
// (./service.ts) standing. One run at a time asks the model for a batch and
// gives the vectors back, until nothing is owed. A model that does not answer,
// or whose budget is spent, puts the run off and spends none of its tries, so
// no owed text is left with nobody coming for it.
import type { Handlers } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import { type Embedder, Refused, Withheld } from './embedder.ts'
import { drained, failed, type Outage, Overdue, type Ride } from './outage.ts'
import type { Queue } from './queue.ts'
import { DEADLINE, RETRY } from './sleeper.ts'
import { embedAll } from './sweep.ts'

/** What the host lends it. */
export type Lent = {
  queue?: Queue
  /** the embedder, or null where none is lent */
  model?: () => Embedder | null
  /** where a failure goes, with what varies across one outage */
  report?: (error: unknown, context: Record<string, unknown>) => void
  log?: (line: string, ...detail: unknown[]) => void
  clock?: Clock
}

/** None where no queue is lent: a service or a `sleeper` drains it there. */
export let effects = (_host: unknown, lent: Lent = {}): Handlers => {
  let { queue, model: lend, clock = system } = lent
  if (!queue || !lend) return {}
  let log = lent.log ?? ((line, ...detail) => console.warn(line, ...detail))
  let ride = async (met: Outage | null, how: Ride) => {
    let { outage, report, log: line } = how(met, clock.now())
    if (outage != met) await queue.ride(outage)
    if (line) log('embedding', line)
    if (report) {
      lent.report?.(report, report instanceof Overdue ? report.context : {})
    }
  }
  return {
    embed_texts: async (_event, _tx, _write, attempt) => {
      let model = lend()
      if (!model) return
      let later = async (ms: number, reason?: string) => {
        if (!attempt?.defer) throw new Error('embed_texts waits only pooled')
        await attempt.defer(ms, reason)
      }
      let end = clock.now() + DEADLINE
      for (;;) {
        let { todo, more, outage } = await queue.owed(model.model)
        let got: Awaited<ReturnType<typeof embedAll>>
        try {
          got = await embedAll(model, todo.map((t) => t.text))
        } catch (error) {
          await ride(outage, failed(error))
          let until = error instanceof Withheld ? error.until : undefined
          return await later(
            until == null ? RETRY : Math.max(1, until - clock.now()),
          )
        }
        if (todo.length) {
          await queue.keep(
            model.model,
            todo.map(({ text: _, ...t }, i) => {
              let vec = got[i]
              if (!(vec instanceof Refused)) return { ...t, vec }
              log('embed refused', t.entity, vec.message)
              return { ...t, vec: null }
            }),
          )
        }
        if (outage) await ride(outage, drained)
        if (!more) return
        if (clock.now() >= end) return await later(1)
      }
    },
  }
}
