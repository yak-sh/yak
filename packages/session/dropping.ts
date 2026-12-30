// What leaves a session's next request, and when: the runner's half of a drop.
// A native runner calls `drop` at the two moments a drop costs least (./react.ts);
// a harness that runs its own loop, such as Claude Code, asks for the same at
// its own cold moment through `session_drop` (./tools.ts) and leaves out the
// calls and the summarized stretches it answers (plugins/drop).
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { absent, and, eq, fields, limit, lt, order, present } from '@yaks/query'
import { ASK, CALL, ENTRY, OUTPUT } from './native.ts'
import { answered } from './pruning.ts'
import { kinded, seqOf, sourceOf } from './state.ts'
import { speaking } from './who.ts'

// What a session that drops may leave out is among its own lines of these
// kinds, each with the properties that choose it (./pruning.ts `answered`).
let DROPPED: Record<string, string[]> = {
  [CALL]: [],
  result: ['result.call'],
  tool_progress: ['tool_progress.call'],
  delivery: [],
  attention: ['attention.worker'],
}

// The lines of those kinds among `own`, without what they say: a long
// session's results run to tens of megabytes, more than a Durable Object can
// hold beside its work (bug 39d70e26). Each kind is a read of its own, since a
// row brings no component whose selected properties are all empty.
let droppable = async (g: Graph, own: Parameters<typeof and>[0]) => {
  let lines = new Map<Eid, Bundle>()
  for (let [kind, props] of Object.entries(DROPPED)) {
    if (!g.vocab.comp(kind)) continue
    let found = await g.read(
      and(
        own,
        absent('archived'),
        present(kind),
        fields(`${ENTRY}.seq`, ...props),
      ),
    )
    for (let b of found) {
      lines.set(b.entity.eid, {
        ...lines.get(b.entity.eid),
        ...b,
        [kind]: b[kind] ?? {},
      })
    }
  }
  return [...lines.values()]
}

/** Whether a session drops: `drops` on its own row, else on the persona it
 * wears. Data, so every runner turns it on one way; a host whose personas
 * wear bases kept elsewhere reads those too (./react.ts `Deps.drops`). */
export let dropping = async (g: Graph, session: Eid): Promise<boolean> => {
  if (!g.vocab.comp('drops')) return false
  // The persona alone: a whole session{} computes its status from the
  // transcript, most of a second on the longest.
  let [row] = await g.read(
    and(eq('entity.eid', session), fields('session.persona', 'drops')),
  )
  if (row?.drops) return true
  let persona = (row?.session as Comp | undefined)?.persona
  let [worn] = persona == null ? [] : await g.get([String(persona)], ['drops'])
  return !!worn?.drops
}

/** Leave out of a session's next request what it said it no longer needs
 * (`droppable{}`, ./drop.ts) and, where it drops, what it has replied past:
 * each of its own calls with their answers and each worker's report that came
 * before `before`, the seq of the request its newest reply answered
 * (./pruning.ts `replied`, {@link repliedIn}; none where it projects them
 * instead, ./react.ts `Deps.elideCold`). Each is marked `archived{}`: no model
 * is asked, every row stays where `result_query` and the graph read it, and a
 * fork's inherited lines are its parent's to drop. Answers how many it
 * marked. */
export let drop = async (
  ...asked: Parameters<typeof leaving>
): Promise<number> => {
  let [g, session] = asked
  return await archive(g, session, await leaving(...asked))
}

/** The lines a {@link drop} would leave out now, none of them marked yet: a
 * caller weighs what they free against the cache write leaving them costs. */
export let leaving = async (
  g: Graph,
  session: Eid,
  before: number | undefined,
  drops: (session: Eid) => boolean | Promise<boolean> = (s) => dropping(g, s),
): Promise<Eid[]> => {
  if (!g.vocab.comp('archived')) return []
  let own = eq(`${ENTRY}.session`, session)
  let marked = g.vocab.comp('droppable')
    ? await g.read(
      and(
        own,
        present('droppable'),
        absent('archived'),
        fields('entity.eid'),
      ),
    )
    : []
  let past = before != null && await drops(session)
    ? answered(await droppable(g, own), before)
    : []
  return [...new Set([...marked, ...past].map((b) => b.entity.eid))]
}

/** Mark the lines {@link leaving} named `archived{}`, as the session's own
 * act. Answers how many. */
export let archive = async (
  g: Graph,
  session: Eid,
  gone: Eid[],
): Promise<number> => {
  if (gone.length) {
    let $actor = await speaking(g, { entity: { eid: session } })
    await g.apply(
      gone.map((eid) => ({
        entity: { eid },
        archived: {},
        $actor,
      })),
      { trusted: true },
    )
  }
  return gone.length
}

/** The seq of the request a session's newest reply answered, read from the
 * graph rather than a transcript in hand: ./pruning.ts `replied`, for a door
 * that holds no transcript. Two reads of one row each, however long the
 * session. */
export let repliedIn = async (
  g: Graph,
  session: Eid,
): Promise<number | undefined> => {
  let own = eq(`${ENTRY}.session`, session)
  let [reply] = await g.read(and(
    own,
    present(OUTPUT),
    // An output of no other kind, as ./state.ts `kindOf` reads one, that is
    // no notice: a reply.
    ...[...kinded(), 'notice'].filter((n) => g.vocab.comp(n)).map((n) =>
      absent(n)
    ),
    order(`-${ENTRY}.seq`),
    limit(1),
  ))
  if (!reply) return undefined
  let source = sourceOf(reply)
  let [ask] = source && source != session
    ? await g.get([source], [ENTRY])
    : await g.read(and(
      own,
      present(ASK),
      lt(`${ENTRY}.seq`, seqOf(reply)),
      order(`-${ENTRY}.seq`),
      limit(1),
    ))
  return ask && seqOf(ask)
}

// The harness's own id of each call among `bs` (`call.id`).
let harnessIds = (bs: Bundle[]): string[] =>
  bs.flatMap((b) => {
    let id = (b.call as Comp | undefined)?.id
    return id == null ? [] : [String(id)]
  })

/** What a harness holding the conversation itself leaves out of it, by its
 * own ids for calls (`call.id`): each of the session's archived calls, which
 * leaves with its result, and each `summarize` call whose summary stands in
 * for lines now archived, whose stretch leaves with them while the call
 * stays (./summarize.ts). */
export let archivedOf = async (
  g: Graph,
  session: Eid,
): Promise<{ calls: string[]; summaries: string[] }> => {
  if (!g.vocab.comp('archived')) return { calls: [], summaries: [] }
  let gone = and(eq(`${ENTRY}.session`, session), present('archived'))
  let calls = await g.read(and(gone, present(CALL), fields('call.id')))
  let summed = g.vocab.comp('summarized')
    ? await g.read(and(gone, present('summarized'), fields('summarized.call')))
    : []
  let by = [
    ...new Set(summed.map((b) => String((b.summarized as Comp).call))),
  ]
  return {
    calls: harnessIds(calls),
    summaries: by.length ? harnessIds(await g.get(by, [CALL])) : [],
  }
}
