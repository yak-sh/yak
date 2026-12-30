// Who hears a letter that arrived: one answer, asked when the letter is read
// and never stored, so a letter cannot stay with a session that has gone.
//
// 1. A reply to a letter a working session wrote is that session's while it
//    can hear. An operator's letters are its project's, not its own.
// 2. The session holding the operator lock (./operating.ts) of the letter's
//    project, or of the nearest project that one is filed under.
// 3. The session holding the lock of the project wearing `catchall`.
// 4. Nobody: the letter waits, and the next session to take the lock hears it.
//
// A letter at an address no project has, answering nothing of ours, is
// nobody's, and so is a sign-in code: whoever asked for one looks for it.
//
// No other session is considered, standing or not. What a project's helper
// takes (`routine`, ./routine.ts) is marked before anyone asks.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { and, eq, fields, list, present } from '@yaks/query'
import { SESSION } from './comp.ts'
import { above, arrived, ended, projects, type Routes } from './listen.ts'
import { holders, OPERATING, operatorLock } from './operating.ts'

type G = Pick<Graph, 'vocab' | 'read' | 'get'>

/** On a project: its operator hears the letters nobody else is there for. */
export let CATCHALL = 'catchall'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let ref = (b: Bundle | undefined, name: string, prop: string): string => {
  let id = comp(b, name)[prop]
  return typeof id == 'string' ? id : ''
}
let unique = (ids: string[]): Eid[] => [...new Set(ids.filter(Boolean))]
let byId = (rows: Bundle[]) => new Map(rows.map((b) => [b.entity.eid, b]))

let reading = async (g: G, ids: string[], names: string[]) => {
  let keys = unique(ids)
  let known = names.filter((n) => g.vocab.comp(n))
  return byId(keys.length && known.length ? await g.get(keys, known) : [])
}

// A verified reply from whoever the earlier letter was sent to. A guessed
// Message-ID alone is not enough to reach an operator.
let answers = (letter: Bundle, prior: Bundle | undefined): boolean => {
  let { verified, public: open, automatic, from } = comp(letter, 'mail')
  if (!prior?.deliver || verified != true || open || automatic) return false
  let to = ref(prior, 'mail', 'to')
  let by = ref(letter, 'created', 'by')
  return !!to && from == to || !!by && ref(prior, 'deliver', 'to') == by
}

// The operator who hears each of these projects' letters.
let operating = async (g: G, asked: string[], now: number) => {
  let tree = await projects(g)
  let lines = new Map(asked.map((p) => [p, above(tree, p)]))
  let spare = g.vocab.comp(CATCHALL)
    ? (await g.read(and(present(CATCHALL), fields('entity.eid'))))
      .map((b) => b.entity.eid)
    : []
  let locks = await holders(g, unique([...lines.values(), spare].flat()), now)
  return new Map(
    [...lines].map(([p, line]) => [
      p,
      [...line, ...spare].map((x) => locks.get(x)).find(Boolean),
    ]),
  )
}

/**
 * Which session hears each of these letters. One nobody is there to hear, or
 * that reached none of our addresses and answers nothing, is left out.
 *
 * ```ts
 * import { hearers } from '@yaks/session/letters'
 *
 * // (await hearers(graph, [letter])).get(letter) // the session, or undefined
 * ```
 */
export let hearers = async (
  g: G,
  letters: Eid[],
  now: number = Date.now(),
): Promise<Map<Eid, Eid>> => {
  let out = new Map<Eid, Eid>()
  let rows = await reading(g, letters, ['mail', 'created'])
  if (!rows.size) return out
  let priors = await reading(
    g,
    [...rows.values()].map((b) => ref(b, 'mail', 'reply_to')),
    ['mail', 'created', 'deliver'],
  )
  let vias = unique([...priors.values()].map((b) => ref(b, 'created', 'via')))
  let writers = byId(
    vias.length
      ? await g.read(and(
        eq('entity.eid', list(...vias)),
        present(SESSION),
        fields(
          ...['ended', 'operator', 'task', 'persona']
            .filter((p) => g.vocab.prop(SESSION, p))
            .map((p) => `${SESSION}.${p}`),
        ),
      ))
      : [],
  )
  let over = await ended(g, [...writers.values()])
  // What says which project a letter is for, nearest first.
  let clues = new Map<Eid, string[]>()
  for (let [eid, letter] of rows) {
    let prior = priors.get(ref(letter, 'mail', 'reply_to'))
    let writer = writers.get(ref(prior, 'created', 'via'))
    if (
      writer && comp(writer, SESSION).operator != true &&
      !over.has(writer.entity.eid)
    ) {
      out.set(eid, writer.entity.eid)
      continue
    }
    if (comp(letter, 'mail').sign_in == true) continue
    let found = [
      ref(letter, 'mail', 'target'),
      ...answers(letter, prior)
        ? [
          ref(prior, 'mail', 'target'),
          ref(writer, SESSION, 'task'),
          ref(writer, SESSION, 'persona'),
          ref(prior, 'created', 'by'),
        ]
        : [],
    ].filter(Boolean)
    if (found.length) clues.set(eid, found)
  }
  if (!clues.size) return out
  let places = await reading(g, [...clues.values()].flat(), [
    'project',
    'filed',
    'persona',
  ])
  let project = (id: string) => {
    let b = places.get(id)
    return b?.project
      ? id
      : ref(b, 'filed', 'project') || ref(b, 'persona', 'home')
  }
  let filed = new Map(
    [...clues].flatMap(([eid, ids]) => {
      let p = ids.map(project).find(Boolean)
      return p ? [[eid, p] as const] : []
    }),
  )
  let locks = await operating(g, [...new Set(filed.values())], now)
  for (let [eid, p] of filed) {
    let session = locks.get(p)
    if (session) out.set(eid, session)
  }
  return out
}

/** The letters `session` has yet to hear, whole: replies to its own among
 * `replies`, and while it holds an operator lock every unsaid letter
 * {@link hearers} gives it. */
export let lettersFor = async (
  g: G,
  session: Eid,
  replies: Routes,
  now: number = Date.now(),
): Promise<Bundle[]> => {
  if (!g.vocab.comp('mail')) return []
  let holds = g.vocab.comp(OPERATING)
    ? (await g.read(and(
      eq(`${OPERATING}.session`, session),
      fields(`${OPERATING}.session`, `${OPERATING}.until`),
    ))).some((b) => operatorLock(b, now))
    : false
  let ids = holds
    ? [
      ...replies.items,
      ...await g.read(
        and(...arrived(g.vocab).clauses, fields('mail.target')),
      ),
    ].map((b) => b.entity.eid)
    : replies.items.filter((b) =>
      replies.creators.get(ref(b, 'mail', 'reply_to')) == session
    ).map((b) => b.entity.eid)
  let heard = await hearers(g, unique(ids), now)
  let mine = [...heard].filter(([, s]) => s == session).map(([eid]) => eid)
  return mine.length ? await g.get(mine) : []
}
