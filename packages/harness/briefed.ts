// A wake that carries a brief (@yaks/wake `wake.brief`), each time it fires:
// its call is made where it has one, then a fresh session is started on the
// brief, given the call's outcome. The occurrence of the firing is that
// session, so its transcript is the run's record, and a replay of the same
// firing finds both and starts nothing twice. How the session ends is marked on
// it by @yaks/session (occurred.ts); one that could not start is marked here.
import type { Handlers } from '@yaks/effects'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Runner } from '@yaks/tools'
import { effectsIn } from '@yaks/vocab'
import { occurrenceOf, type Wake } from '@yaks/wake'
import { conclude, run } from '@yaks/wake/run'

/** What a host starts a wake's session with. */
export type Briefing = {
  /** the runner the wake's call is made through */
  runner: () => Runner
  /** the model a session on `work` asks: `using{provider, model}` */
  using: (work: string) => Promise<Comp>
}

/** The `wake_brief` handler: none where the vocabulary declares no wakes. */
export let briefed = (g: Graph, { runner, using }: Briefing): Handlers => {
  if (!effectsIn(g.vocab.docs).some((e) => e.name == 'wake_brief')) return {}
  let start = async (row: Bundle, wake: Wake, at: string) => {
    let kept = Object.fromEntries(
      ['withholds', 'heard'].filter((c) => row[c]).map((c) => [c, row[c]]),
    ) as Omit<Bundle, 'entity'>
    let { by } = (row.created ?? {}) as { by?: string }
    let ran = await run(g, row, at, {
      runner,
      with: {
        session: { operator: false },
        native: {},
        doc: { title: `Scheduled work: ${at}` },
        ...kept.withholds ? { withholds: kept.withholds } : {},
      },
      ...by ? { by } : {},
    })
    if (!ran) return
    let input = derivedEid(`wake brief ${ran.occurrence}`)
    if ((await g.get([input], ['entry']))[0]?.entry) return
    let outcome = row.call
      ? `\nCall outcome${ran.error ? ' (failed)' : ''}:\n${ran.text}`
      : ''
    await g.apply([{
      entity: { eid: input },
      entry: { session: ran.occurrence },
      content: {
        body: `${wake.brief}\n\nScheduled occurrence: ${at}${outcome}`,
      },
      ...kept.heard ? { heard: kept.heard } : {},
      using: await using(wake.target ?? row.entity.eid),
    }], { trusted: true })
  }
  return {
    wake_brief: async (event, _tx, _write, attempt) => {
      let [row] = await g.get([event.entity.eid])
      let wake = row?.wake as Wake | undefined
      let at = (row?.fired as { at?: string } | undefined)?.at
      if (!wake?.brief || !at) return
      try {
        await start(row, wake, at)
      } catch (error) {
        if (attempt?.last()) {
          let why = error instanceof Error ? error.message : String(error)
          await conclude(
            g,
            occurrenceOf(row.entity.eid, at),
            `The session could not start: ${why}`,
          )
        }
        throw error
      }
    },
  }
}
