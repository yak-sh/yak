// The words outside agents said to an Operator through the connector before
// they were their own (M-31958, operator-runtime.ts `chats`): each was stamped as the
// person the agent asked for, so recall (@yaks/memory/earlier) quoted an
// agent's brief as the person's earlier words. Each becomes the words of an
// agent writing for that person (@yaks/platform/instrument `agentEid`), with
// the task its conversation was begun under and the comments carrying it on.
// Which agent it was is not kept, so it is the unnamed one: "an agent".
//
// In bounded alarm batches beside the store's other passes, never in boot,
// walking the connector's words in eid order from where it stopped. A stamp
// is corrected only where it still names the conversation's person, so a
// second run writes nothing, and `stamp: false` keeps each row's place in
// what it was ordered by.
import { workingFrom, WORKS } from './operator-working.ts'
import { line, sub } from '@yaks/query'
import { type Bundle, type Comp, type Graph, token } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { agentEid, UNNAMED } from '@yaks/platform/instrument'
import { conversationTask } from './task-rows.ts'

/** Where the file says the words outside agents said through the connector
 * are their own: the pass's cursor while it goes on, `done` once it has. */
export let SPEAKERS = 'operator:speakers'

/** How many words one batch reads. */
export let BATCH = 50

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The row's stamps that name `person`, as the agent's.
let restamped = (row: Bundle, person: string, agent: string): Bundle[] => {
  let out: Bundle = { entity: { eid: row.entity.eid }, $was: {} }
  for (let name of ['created', 'updated']) {
    let stamp = comp(row, name)
    if (stamp?.by != person) continue
    out[name] = { by: agent }
    out.$was![name] = { by: token(person) }
  }
  return Object.keys(out.$was!).length ? [out] : []
}

/** One batch of the pass. Answers whether another alarm has work; the cursor
 * advances only after the batch's writes land. A store kept nowhere was made
 * in memory by code that stamps them right, and owes no pass. */
export let speakerBackfill = async (
  store: {
    g: Graph
    marks?: Pick<Meta, 'get' | 'set'>
    waiting?: () => number
  },
): Promise<boolean> => {
  let { g, marks } = store
  let at = marks?.get(SPEAKERS)
  if (!marks || at == 'done') return false
  if (store.waiting?.()) return true
  let said = await g.read(
    line`.channel.name=connector&.intake&?created&?updated${
      sub(at ? line`&.entity.eid>${at}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=entity.eid,entry.session,content.body,created.by,updated.by`,
  )
  let sessions = [
    ...new Set(said.map((b) => String(comp(b, 'entry')?.session ?? ''))),
  ].filter(Boolean)
  let held = new Map(
    (await g.get(sessions, WORKS)).map((b) => [
      b.entity.eid,
      workingFrom(b)?.person ?? '',
    ]),
  )
  let writes: Bundle[] = []
  for (let session of sessions) {
    let person = held.get(session)
    let words = said.filter((b) =>
      comp(b, 'entry')?.session == session && comp(b, 'created')?.by == person
    )
    if (!person || !words.length) continue
    let agent = agentEid(person, UNNAMED)
    let task = conversationTask(session)
    let bodies = new Set(words.map((b) => String(comp(b, 'content')?.body)))
    let [begun, comments] = await Promise.all([
      g.get([task], ['task', 'created', 'updated']),
      g.read(
        line`.comment.target=${task}&.created.by=${person}&.fields=entity.eid,doc.body,created.by,updated.by`,
      ),
    ])
    writes.push(
      ...words.flatMap((b) => restamped(b, person, agent)),
      ...begun.filter((b) => b.task).flatMap((b) =>
        restamped(b, person, agent)
      ),
      ...comments
        .filter((c) => bodies.has(String(comp(c, 'doc')?.body)))
        .flatMap((c) => restamped(c, person, agent)),
    )
  }
  if (writes.length) await g.apply(writes, { trusted: true, stamp: false })
  let last = said.at(-1)?.entity.eid
  marks.set(SPEAKERS, said.length < BATCH || !last ? 'done' : last)
  return said.length == BATCH
}
