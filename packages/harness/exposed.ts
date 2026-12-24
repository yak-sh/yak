// Which sessions outside words started, and so work in a sandbox
// (./isolated.ts) and never a checkout of the host's.
import type { Comp, Eid, Graph } from '@yaks/graph'

/** Whether outside words started `session`: it fixes a tracker bug
 * (`fixer{bug}`) or helps a project's operator (`helping{project}`), is a
 * small model on trial (`bakeoff{task}`), which gets the same limited tools,
 * or it descends from one of these. A lander (`lands{from}`) is the host's own
 * session. A lineage too deep to follow is held exposed. */
export let exposed = async (g: Graph, session: Eid): Promise<boolean> => {
  let names = ['fixer', 'helping', 'bakeoff', 'lands', 'spawned']
    .filter((n) => g.vocab.comp(n))
  let at: Eid | undefined = session
  for (let depth = 0; at && depth < 32; depth++) {
    let [row] = await g.get([at], names)
    if (row?.lands) return false
    if (row?.fixer || row?.helping || row?.bakeoff) return true
    at = (row?.spawned as Comp | undefined)?.parent as Eid | undefined
  }
  return !!at
}
