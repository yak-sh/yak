// Opening a transcript: the session, the instruction files it is shown and its
// first input, in one write. What runs it is whoever works the graph's effects.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { promptEntry, type Snapshot } from '@yaks/context'
import { lineage } from '@yaks/project'
import { CONTENT, ENTRY } from './native.ts'
import { actorOf, humanCaller } from './who.ts'

/** What a new session opens with: where it lives, the instruction files
 * found there, each snapshotted into the transcript ahead of the first
 * message, the persona it wears and the topic it is opened on (@yaks/topic's
 * `session.topic`). */
export type Beginning = {
  home?: Comp
  files?: Snapshot[]
  persona?: Eid
  topic?: Eid
}

// What attributes a write made here: the transcript it is about, and who
// wrote it where the caller said. The terminal says who is at its keyboard,
// the config's `person` (./backend_worker.ts); where nobody says, the
// instrument is recorded and the actor is left unset rather than guessed; a
// model turn attributes itself (./react.ts).
export let through = (session: Eid, by?: Eid) => ({
  ...by ? { by } : {},
  via: session,
})

/** A new transcript, as one write: the session and its instruction files,
 * then the `lines` it begins with (entries of it, in order, such as what was
 * said before in a conversation it carries on), followed by a message that
 * asks for a turn when one was given. An empty session holds its model choice
 * until that first message arrives. The session and the message are whoever
 * began it; the instruction files are the harness's own, put in front of the
 * model, and never that person's words. */
export let begin = async (
  g: Graph,
  prompt: string | undefined,
  o: Beginning & {
    using: Comp
    eid?: Eid
    by?: Eid
    via?: Eid
    project?: Eid
    work?: Eid
    title?: string
    /** whose work it does (`works_for`), where its host keeps people's
     * conversations apart: said here, since the write owes its first run */
    person?: Eid
    lines?: Bundle[]
  },
): Promise<Eid> => {
  let operator = await humanCaller(g, { by: o.by, via: o.via })
  // A session wearing no persona works as the session that started it does
  // (./who.ts `actorOf`), so what it writes still names an actor.
  let actor = !o.persona && o.via ? await actorOf(g, o.via) : undefined
  let project = o.project ??
    (o.work
      ? (await lineage(g, o.work)).find((b) => b.project)?.entity.eid
      : undefined)
  let session = o.eid ?? crypto.randomUUID() as Eid
  let files = (o.files ?? []).map((f, i) => ({
    ...promptEntry(session, i + 1, f.body, f.source, 'shared', f.revision),
    $actor: through(session),
  }))
  let context = [
    ...files,
    ...(o.lines ?? []).map((b) => ({ ...b, $actor: through(session, o.by) })),
    ...prompt
      ? [{
        entity: { eid: crypto.randomUUID() as Eid },
        [ENTRY]: { session },
        [CONTENT]: { body: prompt },
        using: o.using,
        $actor: through(session, o.by),
      }]
      : [],
  ]
  await g.apply([
    {
      entity: { eid: session },
      session: {
        id: session.slice(0, 8),
        operator,
        ...o.persona ? { persona: o.persona } : {},
        ...actor ? { actor } : {},
        ...o.topic ? { topic: o.topic } : {},
      },
      native: {},
      ...o.home ? { home: o.home } : {},
      ...project ? { filed: { project } } : {},
      ...o.title ? { doc: { title: o.title } } : {},
      ...o.person ? { works_for: { person: o.person } } : {},
      ...prompt ? {} : { using: o.using },
      $actor: through(session, o.by),
    },
    ...context,
  ])
  return session
}
