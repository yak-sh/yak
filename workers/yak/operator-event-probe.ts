// What a space's Operator holds, read and written in its Builder's store as the
// platform's admin does (operator-graph.ts `GRAPH`).
import type { Bundle, Comp } from '@yaks/graph'
import { rootOf } from '@yaks/operator/operator-root'
import { notification } from '@yaks/operator/operator-updates'
import { type Telling } from '@yaks/platform/directory-types'
import { SPACE } from './build-door.ts'
import { GRAPH, type Graphed } from '@yaks/operator/operator-graph'

type At = {
  builder: (space: string) => { fetch: (req: Request) => Promise<Response> }
}

export let graphed = async (
  k: At,
  space: string,
  asked: Graphed,
): Promise<Bundle[]> => {
  let r = await k.builder(space).fetch(
    new Request(`https://builder${GRAPH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space,
      },
      body: JSON.stringify(asked),
    }),
  )
  if (!r.ok) throw new Error(await r.text())
  return await r.json()
}

/** An Update an Operator posted. */
export let posted = (k: At, space: string, telling: Telling) =>
  graphed(k, space, { bundles: [notification(telling, space)], by: space })

/** A person's conversation with the space's Operator, begun. */
export let begun = (k: At, space: string, person: string) =>
  graphed(k, space, {
    by: space,
    bundles: [{
      entity: { eid: rootOf(space, person) },
      session: {},
      works_for: { person },
      main_conversation: {},
    }],
  })

/** What the Operator was told of the space's events: the lines that wait in
 * conversations (in `person`'s alone, when named), the words of those that
 * start a turn, and every Update. */
export let events = async (k: At, space: string, person?: string) => {
  let [lines, asks, updates] = await Promise.all([
    graphed(k, space, { q: '.entry&.channel.name=event&.notice&*' }),
    graphed(k, space, { q: '.operator_event&*' }),
    graphed(k, space, { q: '.notification&*' }),
  ])
  let root = person && rootOf(space, person)
  return {
    lines: lines.filter((b) => !root || (b.entry as Comp).session == root)
      .map((b) => String((b.content as Comp).body)),
    asks: asks.filter((b) =>
      !person || (b.operator_event as Comp).person == person
    ).map((b) => String((b.doc as Comp).body)),
    updates,
  }
}
