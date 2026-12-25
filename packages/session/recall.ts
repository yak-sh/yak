// What the configured person said, kept and decided before on the subject of
// their words (@yaks/memory/earlier), for every door that hands those words
// to the agent answering them: the prompt hook (./routes.ts), and a comment
// or letter of theirs the bus owes a session (./bus.ts), or a session is
// started on (./start.ts). What an agent writes is answered the same way by
// @yaks/memory/graph, keyed on what it wrote. The recall gets RECALL ms and
// includes the reads that finish within that time. Failures are reported.

import { line } from '@yaks/query'
import {
  earlierAnswer,
  emptyRecall,
  type Held,
  type RecallAnswer,
  urgent,
} from '@yaks/memory/earlier'
import { type Clock, deadline, system } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import type { Host, Meaning } from '@yaks/host'
import type { Floors } from '@yaks/memory/earlier'
import { words } from './listen.ts'

/** How long words wait for what was said before, before going without it. */
export let RECALL = 700

/** What a host recalls with: its person, and its ranking by meaning. */
export type Recalling = {
  graph: Graph
  config?: { person?: string }
  meaning?: Meaning
  /** how near its meaning's model puts what is recalled, where it is not the
   * model @yaks/memory's floors were measured on */
  floors?: Floors
  clock?: Clock
  report?: Host['report']
  /** the reader its reads go through, which says what it is doing when a
   * recall runs out of its wait */
  reader?: Pick<NonNullable<Host['reader']>, 'doing'>
}

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

/** What sets beside a person's words what they said before. */
export type Beside = <T extends { item: Bundle; line: string }>(
  owed: T[],
) => Promise<T[]>

/** Whose words a recall answers, and for which session's model. */
export type Saying = {
  /** who said them, where not the host's person */
  by?: string
  /** the session whose model is given what is recalled: what it still has in
   * front of it (its own lines since its newest checkpoint) is left out */
  session?: Eid
}

/** A host's recall. */
export type Recall = {
  /** what the host's person (or `by`) said before `before` on the subject of
   * `words`, beyond what `session` already holds */
  said: (words: string, before: string, o?: Saying) => Promise<string>
  /** The same answer with the items actually returned, counted by kind. */
  detailed: (words: string, before: string, o?: Saying) => Promise<RecallAnswer>
  /** these items, with it under the line of each one the person wrote where
   * there is any */
  beside: Beside
}

// What `session`'s model still has in front of it: its own lines since its
// newest checkpoint, or all of them where it has none.
let holding = async (g: Graph, session: Eid): Promise<Held> => {
  let [cut] = g.vocab.comp('checkpoint')
    ? await g.read(
      line`.entry.session=${session}&.checkpoint&.order=-entry.seq&.limit=1&.fields=created.at`,
    )
    : []
  let at = cut && comp(cut, 'created').at
  return at ? { via: session, since: String(at) } : { via: session }
}

// The configured person names one entity for the life of a host, so it is
// addressed once per graph, not on every prompt: addressing it is a read on
// the shared reader, which a busy box can keep queued past the hook's own
// budget (bug 9e449e2a: 0.9 s of a 2 s hook went to it before recall began).
let people = new WeakMap<Graph, Map<string, Promise<Eid>>>()
let addressed = (g: Graph, said: string): Promise<Eid> => {
  let held = people.get(g) ?? new Map<string, Promise<Eid>>()
  people.set(g, held)
  let found = held.get(said)
  if (!found) {
    found = Promise.resolve(g.address([said])).then((at) =>
      at.get(said) ?? said
    )
    held.set(said, found)
    found.catch(() => held.delete(said))
  }
  return found
}

/** A host's recall, each given `wait` ms from when it is asked, its own reads
 * included; a null `wait` waits as long as it takes. */
export let recall = (
  host: Recalling,
  wait: number | null = RECALL,
  request = 'recall',
): Recall => {
  let person = async () => {
    let said = host.config?.person
    return said ? await addressed(host.graph, said) : undefined
  }
  let detailed = async (text: string, before: string, o: Saying = {}) => {
    let clock = host.clock ?? system
    let begun = clock.now()
    let by = o.by
    let report = host.report && ((error: unknown) =>
      host.report!(error, {
        tags: { step: 'recall', door: request },
        during: { kind: 'recall', session: o.session },
      }))
    try {
      // Whose words, and what the session already holds, come out of the
      // same `wait` as the recall itself: the door's caller gave up on the
      // whole answer, not on its last part.
      let ready = await deadline(
        (async () => ({
          by: by ?? await person(),
          held: o.session
            ? await holding(
              wait == null ? host.graph : urgent(host.graph),
              o.session,
            )
            : undefined,
        }))(),
        { wait, clock, failed: report },
        undefined,
        'Recall setup',
      )
      if (!ready) return emptyRecall(!!(by ?? host.config?.person))
      by = ready.by
      return await earlierAnswer(host.graph, {
        person: by,
        words: text,
        before,
        meaning: host.meaning,
        ...host.floors,
        wait: wait == null ? null : Math.max(0, wait - (clock.now() - begun)),
        clock: host.clock,
        failed: report,
        state: host.reader?.doing,
        ...ready.held ? { held: ready.held } : {},
      })
    } catch (error) {
      if (!report) throw error
      await report(error)
      return emptyRecall(!!by)
    }
  }
  let said: Recall['said'] = async (words, before, o) =>
    (await detailed(words, before, o)).text
  let beside: Beside = async (owed) => {
    // A run's report is its agent's words, whoever the run works as.
    let theirs = ({ item }: { item: Bundle }) =>
      comp(item, 'knock').outcome == null ? comp(item, 'created').by : undefined
    if (!host.config?.person || !owed.some(theirs)) return owed
    let by = await person()
    return Promise.all(owed.map(async (o) => {
      if (theirs(o) == null || theirs(o) != by) return o
      let found = await said(
        words(o.item),
        String(comp(o.item, 'created').at),
        { by },
      )
      return found ? { ...o, line: `${o.line}\n\n${found}` } : o
    }))
  }
  return { said, detailed, beside }
}
