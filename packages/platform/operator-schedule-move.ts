// The Operator's scheduled inputs kept before they carried system
// attribution. Move them in alarm batches, keeping their text and order.
import { workingFrom, WORKS } from './operator-working.ts'
import { spaceOf } from './operator-root.ts'
import { type Bundle, type Comp, token } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { type Store } from './operator-root.ts'

let MARK = 'operator:scheduled-inputs'
let BATCH = 50
let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** Mark a batch of older scheduled inputs as the system's words. */
export let scheduleBackfill = async (
  store: Store & { waiting?: () => number },
): Promise<boolean> => {
  let { g, marks } = store
  let after = marks?.get(MARK)
  if (!marks || after == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`.entry&(.channel.name=wake,subscription|.operator_channel.channel=wake,subscription)${
      sub(after ? line`&.entity.eid>${after}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=entry.session,created.by,updated.by,system`,
  )
  let sessions = [
    ...new Set(rows.map((b) => String(comp(b, 'entry')!.session))),
  ]
  let scope = new Map(
    (await g.get(sessions, WORKS)).map((b) => [
      b.entity.eid,
      workingFrom(b)?.person,
    ]),
  )
  let space = await spaceOf(store)
  let patches = rows.flatMap((b) => {
    let person = scope.get(String(comp(b, 'entry')!.session))
    let patch: Bundle = { entity: b.entity }
    if (!b.system) patch.system = {}
    if (person && space && comp(b, 'created')?.by == person) {
      patch.created = { by: space }
      patch.$was = { created: { by: token(person) } }
      if (comp(b, 'updated')?.by == person) {
        patch.updated = { by: space }
        patch.$was.updated = { by: token(person) }
      }
    }
    return b.system && !patch.created ? [] : [patch]
  })
  if (patches.length) await g.apply(patches, { trusted: true, stamp: false })
  marks.set(MARK, rows.length < BATCH ? 'done' : rows.at(-1)!.entity.eid)
  return rows.length == BATCH
}
