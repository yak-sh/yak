// What a run landed, said in its report from the commits `land` recorded
// through it, so a reader need not take the agent's word for it. A landing is
// on main; whether it is live is a separate check, and the line says so.
import { line } from '@yaks/query'
import type { Comp, Eid, Graph } from '@yaks/graph'

// How many commits are named; the rest are only counted.
let NAMED = 5

/** A line naming the commits `session` landed, or saying it landed none;
 * empty where the graph records no landings. */
export let landedLine = async (g: Graph, session: Eid): Promise<string> => {
  if (!g.vocab.comp('commit') || !g.vocab.prop('created', 'via')) return ''
  let rows = await g.read(
    line`.commit&.created.via=${session}&.order=created.at&.fields=commit.message`,
  )
  if (!rows.length) return 'This run landed no commit.'
  let names = rows.slice(0, NAMED).map((b) => {
    let message = String((b.commit as Comp | undefined)?.message ?? '')
    return `${b.entity.eid.slice(0, 10)} ${message.split('\n')[0]}`.trim()
  })
  let more = rows.length > NAMED ? ` and ${rows.length - NAMED} more` : ''
  return `Landed on main (not a check that it is live): ${
    names.join('; ')
  }${more}.`
}
