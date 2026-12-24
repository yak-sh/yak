// A conversation's summaries are asked in a session of their own
// (@yaks/session `compactAsk`), which holds what was said and the summary of
// it. Those kept before that session said whose it is (`works_for{person}`)
// had no owner, and what nobody owns a member reads. Each is given the person
// its conversation works for, in batches, and the owner rule
// (./operator-owner.ts) makes its lines theirs in the same commit. One whose
// conversation cannot be found names nobody, so nobody reads it. Until a
// store's pass is done, a member reads nothing there without an owner
// (./operator-access.ts `sight`), so its object runs the pass as it opens the
// store, and its alarm finishes what is left.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { identityEid } from '@yaks/graph/identity'
import { line, sub } from '@yaks/query'

type Store = {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}

/** Where a store says each of its summaries names whose it is: the pass's
 * cursor while it goes on, `done` once it has. */
export let SUMMARIES = 'operator:summaries'

let BATCH = 50
let COMPACT = identityEid('tool', ['session_compact'])

let ref = (b: Bundle | undefined, comp: string, prop: string) => {
  let v = (b?.[comp] as Comp | undefined)?.[prop]
  return v == null ? undefined : String(v)
}

/** The person `session` works for: its own, else that of the session it is a
 * helper of. */
export let worksFor = async (
  g: Pick<Graph, 'get'>,
  session: string,
): Promise<string | undefined> => {
  let seen = new Set<string>()
  for (let at: string | undefined = session; at && !seen.has(at);) {
    seen.add(at)
    let [row]: Bundle[] = await g.get([at], [
      'works_for',
      'operator_session',
      'spawned',
    ])
    if (row?.works_for) return ref(row, 'works_for', 'person')
    if (row?.operator_session) return ref(row, 'operator_session', 'person')
    at = ref(row, 'spawned', 'parent')
  }
}

// The patch a session with a source owes: none where it is no summary, as a
// run on a person's own machine is not, whose source is the call that asked it.
let owed = async (g: Graph, row: Bundle): Promise<Bundle[]> => {
  let { eid } = row.entity
  let source = ref(row, 'session', 'source')
  let [call] = source ? await g.get([source], ['call']) : []
  if (call?.call) {
    if (ref(call, 'call', 'to') != COMPACT) return []
  } else {
    // With its call gone, a summary is told by how it begins: with a notice.
    let [first] = await g.read(
      line`.entry.session=${eid}&.order=entry.seq&.limit=1&.fields=entity.eid`,
    )
    let [held] = first ? await g.get([first.entity.eid], ['notice']) : []
    if (!held?.notice) return []
  }
  let asked = ref(call, 'call', 'source')
  let [entry] = asked ? await g.get([asked], ['entry']) : []
  let session = ref(entry, 'entry', 'session')
  let person = session && await worksFor(g, session)
  return [{ entity: { eid }, works_for: { person: person || null } }]
}

/** One batch of the pass. Answers whether another alarm has work; the cursor
 * advances only once a batch's writes land. A store kept nowhere was made in
 * memory by code that names them, and owes no pass. */
export let summaryBackfill = async (store: Store): Promise<boolean> => {
  let { g, marks } = store
  if (!marks) return false
  let at = marks.get(SUMMARIES)
  if (at == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`.session.source&!operator_session&!works_for${
      sub(at ? line`&.entity.eid>${at}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=session.source`,
  )
  let moved = (await Promise.all(rows.map((row) => owed(g, row)))).flat()
  // Each brings its lines' owners with it, so each is a commit of its own.
  for (let b of moved) {
    if (store.waiting?.()) return true
    await g.apply([b], { trusted: true, stamp: false })
  }
  let more = rows.length == BATCH
  marks.set(SUMMARIES, more ? rows.at(-1)!.entity.eid : 'done')
  return more
}
