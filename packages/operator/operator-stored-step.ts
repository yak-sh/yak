// A person's stored step (@yaks/workflow `authored`) in the Operator's store:
// whose it is, and what it may read and write as them.
import { after } from '@yaks/fp'
import type { Actor, Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Level, writes } from '@yaks/member'
import type { Acting } from '@yaks/workflow'
import { seenBy } from './operator-access.ts'

/** Whom a step's writer writes for: the person their session works for, or that
 * of the session it helps, else the writer. An Operator's turn signs as its
 * space, which is nobody with a seat. */
export let writesFor = (
  { by, via }: Actor,
  tx: ReadTx,
): Eid | undefined | Promise<Eid | undefined> => {
  let up = (
    at: unknown,
    seen: string[],
  ): Eid | undefined | Promise<Eid | undefined> =>
    typeof at != 'string' || seen.includes(at) ? by : after(
      tx.get([at], ['works_for', 'operator_session', 'spawned']),
      ([row]) => {
        let held = (row?.works_for ?? row?.operator_session) as Comp | undefined
        return held
          ? held.person as Eid ?? undefined
          : up((row?.spawned as Comp | undefined)?.parent, [...seen, at])
      },
    )
  return up(via, [])
}

// What a person's step may put here: their work and words. The rest of this
// store says whose authority a turn or a call runs with (`works_for`, `call`),
// so a step that wrote it would act past its author.
let PUTS = new Set([
  'entity',
  'doc',
  'content',
  'task',
  'filed',
  'completed',
  'cancelled',
  'comment',
  'entry',
  'heard',
  'made',
  'workflow_case',
  'occurrence',
])
// What the step runner keeps of its own runs.
let KEPT = ['entity', 'workflow_case', 'occurrence']

let named = (b: Bundle) => Object.keys(b).filter((k) => k[0] != '$')

/** `person` at their seat's `role` now, or null where they do not write in the
 * space. A step adds rows, and changes only tasks. */
export let stepAs = (
  store: Parameters<typeof seenBy>[0],
  person: Eid,
  role: Level | null,
): Acting | null => {
  if (!writes(role)) return null
  let g = seenBy(store, { person, member: true, owner: role == 'owner' })
  return {
    heard: true,
    read: (query) => g.read(query),
    write: async (bundles) => {
      let other = bundles.flatMap((b) => [
        ...named(b).filter((k) => !PUTS.has(k)),
        ...b.$delete ? ['$delete'] : [],
      ])
      if (other.length) {
        throw new Refused(`A person's step can't write ${other[0]} here.`)
      }
      let own = bundles.filter((b) => named(b).some((k) => !KEPT.includes(k)))
      let old = await store.g.get([...new Set(own.map((b) => b.entity.eid))], [
        'task',
      ])
      if (old.some((b) => !b.task)) {
        throw new Refused("A person's step changes only tasks here.")
      }
      let talks = [
        ...new Set(bundles.flatMap((b) => {
          let entry = b.entry as Comp | undefined
          return entry ? [String(entry.session)] : []
        })),
      ]
      let theirs = (await store.g.get(talks, ['owner'])).filter((b) =>
        (b.owner as Comp | undefined)?.person == person
      )
      if (theirs.length != talks.length) {
        throw new Refused("A person's step writes only in their conversations.")
      }
      await g.apply(bundles.map((b) => ({ ...b, $actor: { by: person } })))
    },
  }
}
