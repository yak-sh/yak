// The audience of content-addressed bytes is the union of their uses. Keep it
// on the artifact: walking backlinks in a read policy repeats that work at
// every graph hop, past the cursor limit of the Operator store.
import { after, each } from '@yaks/fp'
import type { Bundle, Comp, Tx } from '@yaks/graph'
import { dead } from '@yaks/graph/bundle'
import { type Built, line } from '@yaks/query'
import { minted } from '@yaks/graph/identity'

export const MEMBERS = '|members|'
export let readerTag = (person: string) => `|${person}|`

let ref = (row: Bundle | undefined, comp: string, prop: string) => {
  let value = (row?.[comp] as Comp | undefined)?.[prop]
  return typeof value == 'string' ? value : undefined
}

type Reads = Pick<Tx, 'get' | 'read'>

let byFifty = (ids: string[]) =>
  Array.from(
    { length: Math.ceil(ids.length / 50) },
    (_, i) => ids.slice(50 * i, 50 * (i + 1)),
  )

let reading = (tx: Reads, ids: string[], query: (list: string[]) => Built) =>
  each(
    byFifty(ids),
    [] as Bundle[],
    (all, list) => after(tx.read(query(list)), (rows) => [...all, ...rows]),
  )

// Who reads a use. An attachment on a shared message is shared; a bare
// attachment or one whose message is gone doesn't open the bytes. A stored
// owner naming nobody is private even if the underlying message is shared.
let attachmentReaders = (use: Bundle, message?: Bundle): string[] => {
  let person = ref(use, 'owner', 'person')
  if (person) return [person]
  if (use.owner || !message || dead(message)) return []
  return message.owner ? [] : [MEMBERS]
}

// Decisions whose assignment names their owner.
export const ASSIGNED = [
  'approval_ask',
  'escalation',
  // Kept until its store has moved it (./operator-escalation-move.ts).
  'operator_escalation',
]

let decisionReaders = (ask?: Bundle): string[] => {
  if (!ask?.decision || dead(ask)) return []
  let person = ref(ask, 'owner', 'person')
  if (ask.owner) return person ? [person] : []
  if (ASSIGNED.some((c) => ask[c])) {
    let who = ref(ask, 'filed', 'assignee')
    return who && minted(who) ? [who] : []
  }
  return [MEMBERS]
}

let owed = (row: Bundle, audience: string[]): Bundle[] => {
  let people = [...new Set(audience)].sort()
  let person = people.length == 1 && people[0] != MEMBERS ? people[0] : null
  let readers = !person && people.length
    ? people.map((p) => p == MEMBERS ? MEMBERS : readerTag(p)).join('')
    : null
  let held = row.owner as Comp | undefined
  return held && (held.person ?? null) == person &&
      (held.readers ?? null) == readers
    ? []
    : [{ entity: row.entity, owner: { person, readers } }]
}

/** The owner patches these artifacts owe, after attachment and decision
 * owners have been settled. Bytes with no readable use are hidden. */
export let artifactOwners = (tx: Reads, eids: string[]) => {
  if (!eids.length) return []
  return after(tx.get(eids, ['artifact', 'owner']), (rows) => {
    let artifacts = rows.filter((b) => b.artifact && !dead(b))
    let ids = artifacts.map((b) => b.entity.eid)
    return after(
      reading(
        tx,
        ids,
        (list) =>
          line`.attachment.artifact=${list}&.fields=attachment.artifact,attachment.message,owner.person`,
      ),
      (uses) =>
        after(
          reading(tx, ids, (list) =>
            line`.edge.to=${list}&.shows&.fields=edge.from,edge.to`),
          (edges) =>
            after(usedBy(tx, uses, edges), (readers) =>
              artifacts.flatMap((b) =>
                owed(b, readers.get(b.entity.eid) ?? [])
              )),
        ),
    )
  })
}

let usedBy = (tx: Reads, uses: Bundle[], edges: Bundle[]) => {
  let sources = [
    ...new Set([
      ...uses.filter((b) => !b.owner).flatMap((b) =>
        ref(b, 'attachment', 'message') ?? []
      ),
      ...edges.flatMap((b) => ref(b, 'edge', 'from') ?? []),
    ]),
  ]
  return after(
    sources.length
      ? tx.get(sources, ['owner', 'decision', 'filed', ...ASSIGNED])
      : [],
    (rows) => {
      let held = new Map(rows.map((b) => [b.entity.eid, b]))
      let row = (eid?: string) => eid ? held.get(eid) : undefined
      let readers = new Map<string, string[]>()
      let add = (eid: string | undefined, people: string[]) => {
        if (!eid || !people.length) return
        let prior = readers.get(eid)
        if (prior) prior.push(...people)
        else readers.set(eid, people)
      }
      for (let b of uses) {
        add(
          ref(b, 'attachment', 'artifact'),
          attachmentReaders(b, row(ref(b, 'attachment', 'message'))),
        )
      }
      for (let b of edges) {
        add(ref(b, 'edge', 'to'), decisionReaders(row(ref(b, 'edge', 'from'))))
      }
      return readers
    },
  )
}

/** Artifacts these rows are or refer to. Read before and after a use is
 * changed: both sides of a retargeted reference owe a new audience. */
export let artifactsUsed = (tx: Reads, ids: string[]) =>
  after(
    ids.length
      ? tx.get(ids, ['artifact', 'attachment', 'edge', 'shows', 'decision'])
      : [],
    (rows) =>
      after(
        reading(
          tx,
          rows.filter((b) => b.decision).map((b) => b.entity.eid),
          (list) => line`.edge.from=${list}&.shows&.fields=edge.to`,
        ),
        (edges) => [
          ...new Set([
            ...rows.flatMap((b) =>
              [
                ...b.artifact ? [b.entity.eid] : [],
                ref(b, 'attachment', 'artifact'),
                b.shows ? ref(b, 'edge', 'to') : undefined,
              ].filter((id) => id != null)
            ),
            ...edges.flatMap((b) => ref(b, 'edge', 'to') ?? []),
          ]),
        ],
      ),
  )
