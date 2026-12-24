// What a transcript is opened as, read from its own row or its starters'.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Built, line } from '@yaks/query'

// How far up its starters what a transcript is opened as is looked for: a
// fork of a helper of a conversation is three.
let STARTERS = 16

/** What a transcript is opened as: the persona it wears and the topic it is
 * opened on, with the project it is filed under and the directory it works
 * in where this graph keeps those. */
export type Opened = {
  persona?: Eid
  topic?: Eid
  project?: Eid
  cwd?: string
}

/** What a transcript is opened as: its own `session{persona, topic}`, else
 * those of the session that started it, since a fork or a helper works as the
 * one that started it does. */
export let openedAs = async (g: Graph, session: Eid): Promise<Opened> => {
  // Only what this graph declares: one made without personas, topics or
  // projects opens its transcripts as nothing.
  let fields = [
    ['session', 'persona'],
    ['session', 'topic'],
    ['spawned', 'parent'],
    ['filed', 'project'],
    ['home', 'cwd'],
  ].filter(([comp, prop]) => g.vocab.prop(comp, prop)).map((f) => f.join('.'))
  if (!fields.length) return {}
  let asked = (id: Eid): Built => line`.entity.eid=${id}&.fields=${fields}`
  let at: Eid | undefined = session
  for (let i = 0; at && i < STARTERS; i++) {
    let [row]: Bundle[] = await g.read(asked(at))
    let s = row?.session as Comp | undefined
    if (s?.persona || s?.topic) {
      let project = (row.filed as Comp | undefined)?.project
      let cwd = (row.home as Comp | undefined)?.cwd
      return {
        ...s.persona ? { persona: String(s.persona) } : {},
        ...s.topic ? { topic: String(s.topic) } : {},
        ...project ? { project: String(project) } : {},
        ...cwd ? { cwd: String(cwd) } : {},
      }
    }
    let parent: unknown = (row?.spawned as Comp | undefined)?.parent
    at = parent ? String(parent) : undefined
  }
  return {}
}

/** The persona a transcript wears ({@link openedAs}). */
export let personaOf = async (
  g: Graph,
  session: Eid,
): Promise<Eid | undefined> => (await openedAs(g, session)).persona
