// Every entity of an Operator store kept before its owners were (T-155781)
// given the owner it makes (@yaks/operator/operator-owner), in bounded alarm batches
// beside the store's other passes, never in boot. An entity written since is
// the rule's. The pass walks the store in eid order from where it stopped;
// until it is done, the store is read by the paths an owner is named on
// (operator-access.ts `owned`), never by owners it has yet to write.
//
// Attachments and answers became their message's and request's owner's after
// stores had finished that pass, so they are walked by a second one with its
// own mark (`HUNG_OWNERS`): beginning the first again would put every read
// back on the paths. Until it reaches one, members read it as they did: a
// clause hiding it would join two more tables for every table a read names,
// past what workerd's SQLite takes (@yaks/sql `cursors`).
import { joined, line, sub } from '@yaks/query'
import type { Meta } from '@yaks/sqlite'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import {
  HUNG,
  HUNG_OWNERS,
  MADE,
  OWNED,
  OWNERS,
  reckon,
} from '@yaks/operator/operator-owner'

// What can name an owner, on an entity or by what it hangs on.
let BEARING = [
  ...OWNED.map(([name]) => name),
  'spawned',
  'entry',
  ...MADE,
].map((c) => line`.${c}`)
let BEARS = joined(BEARING, '|')

let HANGS = joined(HUNG.map(([name]) => line`.${name}`), '|')

// Revisit what older code wrote after the first hung pass: attachments, and
// comments, which had no owner before they took their target's.
export let HUNG_REPAIR = 'operator:hung-owners/3'

/** How many entities one batch reads. */
export let BATCH = 200

type Kept = {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}

let ref = (b: Bundle | undefined, name: string, prop: string) =>
  (b?.[name] as Comp | undefined)?.[prop] as string | undefined

// Writes these fifty at a time, and answers whether all of them landed: the
// store's write window may close between two.
let landed = async ({ g, waiting }: Kept, owed: Bundle[]) => {
  for (let i = 0; i < owed.length; i += 50) {
    if (waiting?.()) return false
    await g.apply(owed.slice(i, i + 50), { trusted: true, stamp: false })
  }
  return true
}

// The attachment pass kept a file only its conversation listed as linked from
// that conversation (`contains`), naming no message. It names the conversation
// where exactly one holds it; any other stays as it is, nobody's to read.
let messages = async (g: Graph, eids: string[]): Promise<Bundle[]> => {
  let links: Bundle[] = []
  for (let i = 0; i < eids.length; i += 50) {
    let bare = (await g.read(
      line`.entity.eid=${
        eids.slice(i, i + 50)
      }&.attachment&!attachment.message&!entry&.fields=entity.eid`,
    )).map((b) => b.entity.eid)
    if (!bare.length) continue
    links.push(
      ...await g.read(
        line`.contains&.edge.to=${bare}&(.edge.from.works_for|.edge.from.operator_session)&.fields=edge.from,edge.to`,
      ),
    )
  }
  let by = Map.groupBy(links, (b) => ref(b, 'edge', 'to')!)
  return [...by].flatMap(([eid, held]) => {
    let from = new Set(held.map((b) => ref(b, 'edge', 'from')!))
    return from.size == 1
      ? [{ entity: { eid }, attachment: { message: [...from][0] } }]
      : []
  })
}

// One batch of the second pass. A file the attachment pass adds meanwhile is
// given its owner by the rule.
let hungBackfill = async (
  store: Kept,
  mark = HUNG_OWNERS,
): Promise<boolean> => {
  let { g } = store, marks = store.marks!
  let at = marks.get(mark)
  if (at == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`(${sub(HANGS)})${
      sub(at ? line`&.entity.eid>${at}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=entity.eid`,
  )
  let eids = rows.map((r) => r.entity.eid)
  // Naming a message writes its owner in the same commit (`owning`).
  if (!await landed(store, await messages(g, eids))) return true
  if (!await landed(store, await reckon((e, c) => g.get(e, c), eids))) {
    return true
  }
  let more = eids.length == BATCH
  marks.set(mark, more ? eids.at(-1)! : 'done')
  return more
}

// Until an old artifact receives an owner, it is hidden. Select by what's
// missing rather than a completion mark, so rows written on a rollback are
// picked up again. The rule computes the audience in the write transaction.
// It reads before it asks whether the store may write (`landed`), so one owing
// nothing is done even while it may not.
let artifactBackfill = async (store: Kept): Promise<boolean> => {
  let rows = await store.g.read(
    line`.artifact&!owner&.limit=${BATCH}&.fields=entity.eid`,
  )
  let owed = rows.map(({ entity }) => ({ entity, owner: {} }))
  return !await landed(store, owed) || rows.length == BATCH
}

/** One batch of the passes: the next entities that may have an owner, each
 * given the one it makes, then the attachments and answers. Answers whether
 * another alarm has work; a cursor advances only after its batch's writes
 * land, and a batch done again writes nothing. A store kept nowhere was made
 * in memory with the rule, and owes no pass. */
export let ownerBackfill = async (store: Kept): Promise<boolean> => {
  let { g, marks } = store
  if (!marks) return false
  let at = marks.get(OWNERS)
  if (at == 'done') {
    return await hungBackfill(store) ||
      await hungBackfill(store, HUNG_REPAIR) ||
      await artifactBackfill(store)
  }
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`(${sub(BEARS)})${
      sub(at ? line`&.entity.eid>${at}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=entity.eid`,
  )
  let eids = rows.map((r) => r.entity.eid)
  if (!await landed(store, await reckon((e, c) => g.get(e, c), eids))) {
    return true
  }
  marks.set(OWNERS, eids.length < BATCH ? 'done' : eids.at(-1)!)
  return eids.length == BATCH || marks.get(HUNG_OWNERS) != 'done' ||
    marks.get(HUNG_REPAIR) != 'done' ||
    await artifactBackfill(store)
}
