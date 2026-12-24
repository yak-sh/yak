// What leaves a space's Operator when someone removes a row from it
// (operator_remove): the row, and everything that exists only because of it.
// A task takes its comments, the sessions it contains and their lines; a
// conversation its own lines (a fork's, not those it inherits); a wake-up or
// subscription the requests and lines it fired; a request what it told them in
// their Updates; an item the line its words were taken in as; a line the words
// it took in, which would otherwise be drawn again as words arriving.
import { line } from '@yaks/query'
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { OperatorStore } from './operator-store.ts'
import { ASKED, askedOf } from './operator-arrival.ts'

type Store = OperatorStore
type Reader = Pick<Graph, 'get' | 'read'>

/** The eids that go with `ids`, each once, the named ones first. */
export let removal = async (g: Reader, ids: string[]): Promise<string[]> => {
  let gone = new Set<string>()
  let take = async (eid: string): Promise<void> => {
    if (gone.has(eid)) return
    gone.add(eid)
    let [row] = await g.get([eid])
    let links = row?.task ? await g.read(line`.contains .edge.from=${eid}`) : []
    let hung = [
      ...await g.read(line`.comment.target=${eid}`),
      ...await g.read(line`.operator_request.about=${eid}`),
      ...await g.read(line`.operator_request.task=${eid}`),
      ...await g.read(line`.operator_arrival.about=${eid}`),
      ...await g.read(line`.operator_arrival.task=${eid}`),
      ...await g.read(line`.call.source=${eid}`),
      ...await g.read(line`.result.call=${eid}`),
      ...await g.read(line`.output.source=${eid}`),
      ...await g.read(line`.context_output.source=${eid}`),
      ...links,
      ...row?.session ? await g.read(line`.entry.session=${eid}`) : [],
      // A line is no item, but an approval is one its outcome names.
      ...row?.entry && !row.decision
        ? []
        : await g.read(line`.intake.item=${eid}`),
    ].map((b) => b.entity.eid)
    let item = (row?.intake as { item?: string } | undefined)?.item
    let [words] = item ? await g.get([item], ASKED) : []
    let told = row?.operator_request ? [derivedEid('operator-told|' + eid)] : []
    let sessions = links.map((b) => String((b.edge as { to: string }).to))
    let said = askedOf(words) ? [item!] : []
    for (let next of [...hung, ...told, ...sessions, ...said]) await take(next)
  }
  for (let eid of ids) await take(eid)
  let found = await g.get([...gone])
  return found.filter((b): b is Bundle => !!b && !b.tombstone)
    .map((b) => b.entity.eid)
}

/** Removes `ids` and what goes with them; answers the eids removed. */
export let remove = async ({ g }: Store, ids: string[]): Promise<string[]> => {
  let eids = await removal(g, ids)
  if (eids.length) {
    await g.apply(eids.map((eid) => ({ entity: { eid }, $delete: true })), {
      trusted: true,
    })
  }
  return eids
}
