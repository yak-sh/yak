// What documents a persona is built from, read out of the graph: the
// `contains` and `reads` edges leaving it, resolved to the documents at their
// far ends, in the order they were authored in. {@link voice} renders what
// this function collects, and neither knows how the other does its job.
//
// Two relations, borrowed rather than invented. `contains` is @yaks/task's and
// `reads` is @yaks/kernel's, and both already mean what is needed here: this
// persona contains that document, this persona reads that one. A relation the
// composed vocabulary does not declare contributes nothing rather than
// throwing — a graph with no @yaks/task in it has no `contains`, so a persona
// there includes no documents, which is a fair reading of that graph and not a
// misconfiguration this package is entitled to refuse.
//
// It reads the EDGE entities rather than walking them (@yaks/edge `walk`
// returns the far ends, and a far end no longer carries the edge's `ord`) —
// the one property the authored order depends on.
//
// An included persona is folded in: its instruction text is included like any
// other document, and the documents it links to are added to the ones this
// persona links to, which is how a base persona reaches every persona built on
// top of it without anybody copying its text. A persona reached by `reads` is
// only listed: the edge records where it is, not that its text belongs here.
// A registered tool it contains is offered to whoever wears it rather than
// said, and an included persona's tools are offered with its own. A topic it
// contains (@yaks/topic) is a line of its glossary: its title and its cover,
// with the topics it `requires` listed under it, each drawn once. A saved
// query it contains (@yaks/project's `board{query}`) is not said either: its
// rows are, when they are delivered (reference at authoring, resolve at
// delivery), and an included persona's queries are run with its own.
//
// A persona may be worn on a base (`persona.base`): the base's text and
// documents come first, and this persona's follow them, as {@link fold} says
// them. An edge stays within one store, and a base is often kept in another
// (a platform's, under each space's own), so the base is named by its eid and
// read from where the wearer says it is kept: reference at authoring, resolve
// at delivery.
// This walks level by level rather than recursing, so an embedded store
// answers the whole read synchronously and a remote one needs exactly one
// chain of calls (@yaks/edge's `reach` walks the same way).
//
// A persona that works for a project (`persona.home`) and is not the one its
// home contains, which every agent there hears, runs that project: it carries
// the open goals (@yaks/goal) of its home and of every project filed under it,
// and those that hold everywhere. They are read whenever it is worn, so a goal
// set, archived or deleted is in or out of what it says from the next read on,
// with nobody editing the persona.
//
// Two sets of what personas say combine the same way: {@link fold} says
// several as one, the way a sub-project's agents hear every common persona
// above them, and {@link beside} leaves out what another file already says.

import { and, eq, every, type Input, list, present } from '@yaks/query'
import { after, each, groupBy, isPromise } from '@yaks/fp'
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { EDGE, linkable } from '@yaks/edge'
import { DOC } from '@yaks/doc'
import type { Vocab } from '@yaks/vocab'
import { PERSONA } from './comp.ts'
import type { Topic, Worn } from './voice.ts'

/** The relation whose far end is included in full. */
export let CONTAINS = 'contains'

/** The relation whose far end is only listed by id. */
export let READS = 'reads'

/** A registered tool (@yaks/tools): contained, it is offered, not said. */
export let TOOL = 'tool'

/** A saved query (@yaks/project): contained, its rows are delivered, not its
 * text. */
export let QUERY = 'board'

/** A topic (@yaks/topic): contained, it is a line of the glossary, its title
 * and its cover, not a document said in full. */
export let TOPIC = 'topic'

/** The relation from a topic to one to understand first (@yaks/task's word):
 * its far end is listed under it in the glossary. */
export let REQUIRES = 'requires'

/** A standing purpose (@yaks/goal): a persona running its project carries
 * it, one line apiece. */
export let GOAL = 'goal'

// How deep personas may be nested. A base under a base under a base is a graph
// somebody drew by hand; deeper than this means a cycle, and a cycle is what
// the `seen` set already stops.
let DEPTH = 8

/** What composing a persona reads: queries, and entities by eid. A graph
 * answers only what its reader may see, and a storage everything it holds. A
 * page hands it a reader over what the page holds (@yaks/inspect's
 * `useReading`), so the page composes with this very code. */
export type Reads = Pick<Graph, 'read' | 'get'>

let value = (eids: Eid[]): Input => eids.length == 1 ? eids[0] : list(...eids)

let eidOf = (b: Bundle): Eid => b.entity.eid

// A document put forward for a decision (@yaks/kernel's `proposed`) is a
// suggestion until somebody decides it, and one declined stays a suggestion:
// linking it to a persona files it where it belongs, but the persona does not
// say it.
let undecided = (b: Bundle): boolean => {
  if (!b.proposed) return false
  let decided = b.decided as { verdict?: unknown } | undefined
  return !decided || decided.verdict == 'declined'
}

let far = (b: Bundle): Eid => {
  let to = (b[EDGE] as { to?: unknown } | undefined)?.to
  return typeof to == 'string' ? to : ''
}

let ordOf = (b: Bundle): number =>
  Number((b[EDGE] as { ord?: unknown })?.ord ?? Number.MAX_SAFE_INTEGER)

/**
 * The order links are read in, the order an agent is given what they lead
 * to: an edge's own `ord` where its author set one, then the entity it points
 * at, so two unordered siblings never swap places between reads. A sort's
 * comparator, for anything drawing them in that order.
 */
/// let to = (to: string, ord?: number) => ({ entity: { eid: to }, edge: { from: 'p', to, ...ord == null ? {} : { ord } } })
/// [to('b'), to('a'), to('c', 1)].sort(served).map((b) => b.entity.eid) -> ['c', 'a', 'b']
export let served = (a: Bundle, b: Bundle): number =>
  ordOf(a) - ordOf(b) || far(a).localeCompare(far(b))

// The links of one relation out of a whole level, in the order they are
// served.
let links = (storage: Reads, from: Eid[], tag: string | undefined) =>
  !tag || !from.length ? [] : after(
    storage.read(and(eq(`${EDGE}.from`, value(from)), present(tag))),
    (found) => found.filter(far).sort(served).map(far),
  )

// Two reads at once, a promise only when either is one.
let both = <A, B>(
  a: A | Promise<A>,
  b: B | Promise<B>,
): [A, B] | Promise<[A, B]> =>
  isPromise(a) || isPromise(b) ? Promise.all([a, b]) : [a, b]

let str = (b: Bundle | undefined, comp: string, prop: string): string => {
  let v = (b?.[comp] as Record<string, unknown> | undefined)?.[prop]
  return typeof v == 'string' ? v : ''
}

let numbered = (a: Bundle, b: Bundle): number =>
  Number(a.entity.num ?? Infinity) - Number(b.entity.num ?? Infinity) ||
  eidOf(a).localeCompare(eidOf(b))

// A project and every one filed under it, at any depth, out of the projects
// that are filed under another. Read from the projects rather than by a walk
// of `filed.project`: only a project is filed under, and a walk also passes
// every task filed along the way, thousands to a handful of projects.
let beneath = (home: Eid, filed: Bundle[]): Set<Eid> => {
  let subs = groupBy(filed, (b) => str(b, 'filed', 'project'))
  let out = new Set([home])
  for (let at of out) for (let b of subs.get(at) ?? []) out.add(eidOf(b))
  return out
}

// The open goals of the projects `persona` runs: its home and every project
// filed under it, unless its home contains it as the persona every agent
// there hears. A goal put away (`archived`) or proposed and not approved is
// not open; one with no scope holds everywhere.
let goalsOf = (
  storage: Reads,
  vocab: Vocab,
  persona: Bundle,
): Bundle[] | Promise<Bundle[]> => {
  let home = str(persona, PERSONA, 'home')
  let tag = linkable(vocab)[CONTAINS]
  if (!home || !vocab.comp(GOAL) || !vocab.comp('project')) return []
  // Asked of the home, not of the pair, so every persona working for one
  // project asks the same question.
  let common = links(storage, [home], tag)
  let filed = vocab.comp('filed')
    ? storage.read(and(present('project'), present('filed'), every()))
    : []
  return after(both(common, filed), ([held, subs]) => {
    if (held.includes(eidOf(persona))) return []
    let runs = beneath(home, subs)
    for (let b of subs) {
      if (b.archived && eidOf(b) != home) runs.delete(eidOf(b))
    }
    return after(
      storage.read(and(present(GOAL), every())),
      (goals) =>
        goals.filter((b) => {
          let scope = str(b, GOAL, 'scope')
          return (!scope || runs.has(scope)) && !b.archived && !undecided(b)
        }).sort(numbered),
    )
  })
}

// The glossary of some topics: each with the topics it requires under it, a
// level at a time. A topic is drawn once, where it is first met, so a ring of
// topics ends and one required twice is listed once; a topic the persona
// contains itself stays at the top.
let glossary = (
  storage: Reads,
  tag: string | undefined,
  tops: Bundle[],
): Topic[] | Promise<Topic[]> => {
  let roots: Topic[] = tops.map((b) => ({ b, needs: [] }))
  let seen = new Set(tops.map(eidOf))
  let level = roots
  return after(
    each(Array.from({ length: DEPTH }), null, () => {
      if (!tag || !level.length) return null
      let at = new Map(level.map((t) => [eidOf(t.b), t]))
      return after(
        storage.read(
          and(eq(`${EDGE}.from`, value([...at.keys()])), present(tag)),
        ),
        (edges) => {
          let sorted = edges.filter(far).sort(served)
          return after(
            storage.get([...new Set(sorted.map(far))]),
            (rows) => {
              let by = new Map(rows.map((b) => [eidOf(b), b]))
              let next: Topic[] = []
              for (let e of sorted) {
                let b = by.get(far(e))
                let from = at.get(str(e, EDGE, 'from'))
                if (!b?.[TOPIC] || !from || seen.has(far(e)) || undecided(b)) {
                  continue
                }
                seen.add(far(e))
                let t: Topic = { b, needs: [] }
                from.needs.push(t)
                next.push(t)
              }
              level = next
              return null
            },
          )
        },
      )
    }),
    () => roots,
  )
}

// The topics of `topics` not yet in `seen`, each with what it requires that
// is not, and `seen` now holding them.
let fresh = (topics: Topic[], seen: Set<Eid>): Topic[] =>
  topics.flatMap((t) => {
    if (seen.has(eidOf(t.b))) return []
    seen.add(eidOf(t.b))
    return [{ b: t.b, needs: fresh(t.needs, seen) }]
  })

/** Every topic of a glossary, those a topic requires after it. */
export let listed = (topics: Topic[] = []): Bundle[] =>
  topics.flatMap((t) => [t.b, ...listed(t.needs)])

/** What some topics open into, by topic: the documents and topics each
 * `contains`, then the topics it `requires`, in the order they are served, and
 * the same for every topic below them. Read when one is opened, never to
 * compose a persona, whose glossary says only covers. */
export let holdings = async (
  storage: Reads,
  vocab: Vocab,
  topics: Bundle[],
): Promise<Map<Eid, Bundle[]>> => {
  let tags = linkable(vocab)
  let out = new Map<Eid, Bundle[]>()
  let level = topics.map(eidOf)
  for (let i = 0; i < DEPTH && level.length; i++) {
    let found = await Promise.all(
      [CONTAINS, REQUIRES].map((name) =>
        tags[name]
          ? storage.read(
            and(eq(`${EDGE}.from`, value(level)), present(tags[name])),
          )
          : []
      ),
    )
    let edges = found.flatMap((rows) => rows.filter(far).sort(served))
    let ends = [...new Set(edges.map(far))]
    let rows = ends.length ? await storage.get(ends) : []
    let by = new Map(
      rows.filter((b) => (b[TOPIC] || b[DOC] || b.content) && !undecided(b))
        .map((b) => [eidOf(b), b]),
    )
    for (let id of level) out.set(id, [])
    for (let e of edges) {
      let b = by.get(far(e))
      let held = out.get(str(e, EDGE, 'from'))
      if (b && held && !held.includes(b)) held.push(b)
    }
    level = ends.filter((id) => by.get(id)?.[TOPIC] && !out.has(id))
  }
  return out
}

/**
 * The documents one persona is built from, read out of a storage. Returns
 * `undefined` when the eid does not exist, or is not a persona — what to do
 * about that is the caller's decision, since a tool call refuses while a
 * report might not.
 *
 * ```ts ignore
 * let worn = await wear(storage, vocab)('N-1')
 * if (worn) console.log(voice(vocab)(worn))
 * ```
 *
 * A persona worn on a base (`persona.base`) is said base first, the base read
 * from `bases` (by default the same storage): a platform's persona, say, under
 * each space's own.
 *
 * Synchronous in, synchronous out: over an embedded database this returns a
 * value directly, and over a storage that returns promises it returns a
 * promise.
 */
export let wear = (
  storage: Reads,
  vocab: Vocab,
  bases: Reads = storage,
): (eid: Eid) => Worn | undefined | Promise<Worn | undefined> => {
  let layers = wearLayers(storage, vocab, bases)
  return (eid) =>
    after(layers(eid), ([base, ...more]) => base && fold(base, ...more))
}

/** The same persona in base-first order, preserving the boundary between
 * layers for consumers that send them at different cache lifetimes. */
export let wearLayers = (
  storage: Reads,
  vocab: Vocab,
  bases: Reads = storage,
): (eid: Eid) => Worn[] | Promise<Worn[]> => {
  let alone = gathered(storage, vocab)
  let below = gathered(bases, vocab)
  let on = (
    worn: Worn | undefined,
    seen: Set<Eid>,
  ): Worn[] | Promise<Worn[]> => {
    if (!worn) return []
    let base = (worn.persona[PERSONA] as { base?: unknown } | undefined)?.base
    if (typeof base != 'string' || seen.has(base) || seen.size >= DEPTH) {
      return [worn]
    }
    return after(
      below(base),
      (under) =>
        after(on(under, new Set([...seen, base])), (stack) => [...stack, worn]),
    )
  }
  return (eid: Eid) => after(alone(eid), (worn) => on(worn, new Set([eid])))
}

// One persona and what its edges reach, its base left aside.
let gathered = (
  storage: Reads,
  vocab: Vocab,
): (eid: Eid) => Worn | undefined | Promise<Worn | undefined> => {
  let tags = linkable(vocab)
  // A level's links, both relations read at once.
  let linked = (level: Eid[]) =>
    both(
      links(storage, level, tags[CONTAINS]),
      links(storage, level, tags[READS]),
    )
  // The persona and its own links are read together: a remote storage
  // answers both in one round trip's time.
  return (eid) =>
    after(both(storage.get([eid]), linked([eid])), ([found, first]) => {
      let persona = found[0]
      if (!persona?.[PERSONA]) return undefined
      let goals = goalsOf(storage, vocab, persona)
      let contained = new Map<Eid, Bundle>()
      let names = new Map<Eid, Bundle>()
      let tools = new Map<Eid, Bundle>()
      let queries = new Map<Eid, Bundle>()
      let topics = new Map<Eid, Bundle>()
      let seen = new Set<Eid>([eid])
      let level = [eid]
      return after(
        each(Array.from({ length: DEPTH }, (_, i) => i), null, (_, i) => {
          if (!level.length) return null
          return after(i ? linked(level) : first, ([held, said]) =>
            after(
              storage.get([...new Set([...held, ...said])]),
              (docs) => {
                let by = new Map(docs.map((b) => [b.entity.eid, b]))
                let next: Eid[] = []
                for (let id of held) {
                  let b = by.get(id)
                  // A topic first: a project is its own topic and keeps a
                  // board, and containing it lists it rather than delivering
                  // its rows.
                  if (b?.[TOPIC] && !b[PERSONA]) {
                    if (!undecided(b)) topics.set(id, b)
                    continue
                  }
                  if (b?.[TOOL]) {
                    tools.set(id, b)
                    continue
                  }
                  if (b?.[QUERY]) {
                    queries.set(id, b)
                    continue
                  }
                  // `seen` holds the persona itself, so a cycle of
                  // personas never includes the text it started from
                  // twice.
                  if (
                    !b || !(b[DOC] || b.content) || seen.has(id) ||
                    undecided(b)
                  ) {
                    continue
                  }
                  seen.add(id)
                  contained.set(id, b)
                  // An included persona's text is included like any other
                  // document; the documents it links to are read on the
                  // next level.
                  if (b[PERSONA]) {
                    next.push(id)
                  }
                }
                for (let id of said) {
                  let b = by.get(id)
                  if (
                    b && (b[DOC] || b.content) && !names.has(id) &&
                    !undecided(b)
                  ) {
                    names.set(id, b)
                  }
                }
                level = next
                return null
              },
            ))
        }),
        () =>
          after(
            both(
              goals,
              glossary(storage, tags[REQUIRES], [...topics.values()]),
            ),
            ([goals, topics]) => {
              // Inclusion wins: a document listed in one place and included in
              // another is included once, and never appears twice. The persona
              // itself is neither — its text is what the document opens with.
              // A goal's line says more than a Read's, so a goal is not read.
              for (
                let id of [
                  ...contained.keys(),
                  ...goals.map(eidOf),
                  ...listed(topics).map(eidOf),
                ]
              ) {
                names.delete(id)
              }
              names.delete(eid)
              return {
                persona,
                contains: [...contained.values()],
                names: [...names.values()],
                topics,
                tools: [...tools.values()],
                queries: [...queries.values()],
                goals,
              }
            },
          ),
      )
    })
}

/**
 * Several personas said as one: the first leads, and each after it is
 * included the way a persona it contained would be — its text as a document,
 * then the documents it includes, its tools offered with the rest — with
 * nothing said twice. How a sub-project's agents hear the common persona of
 * every project above theirs.
 */
export let fold = (head: Worn, ...more: Worn[]): Worn => {
  let lead = eidOf(head.persona)
  let contained = new Map(head.contains.map((b) => [eidOf(b), b]))
  let names = new Map(head.names.map((b) => [eidOf(b), b]))
  let tools = new Map(head.tools.map((b) => [eidOf(b), b]))
  let queries = new Map(head.queries.map((b) => [eidOf(b), b]))
  let goals = new Map(head.goals.map((b) => [eidOf(b), b]))
  let met = new Set<Eid>()
  let topics = [head, ...more].flatMap((w) => fresh(w.topics ?? [], met))
  for (let w of more) {
    for (let b of [w.persona, ...w.contains]) {
      if (eidOf(b) != lead && !contained.has(eidOf(b))) {
        contained.set(eidOf(b), b)
      }
    }
    for (let b of w.names) if (!names.has(eidOf(b))) names.set(eidOf(b), b)
    for (let b of w.tools) if (!tools.has(eidOf(b))) tools.set(eidOf(b), b)
    for (let b of w.queries) {
      if (!queries.has(eidOf(b))) queries.set(eidOf(b), b)
    }
    for (let b of w.goals) if (!goals.has(eidOf(b))) goals.set(eidOf(b), b)
  }
  for (let id of [lead, ...contained.keys(), ...goals.keys(), ...met]) {
    names.delete(id)
  }
  return {
    persona: head.persona,
    contains: [...contained.values()],
    names: [...names.values()],
    topics,
    tools: [...tools.values()],
    queries: [...queries.values()],
    goals: [...goals.values()].sort(numbered),
  }
}

/**
 * What `w` says that `said` does not: a document `said` includes is dropped in
 * both forms, and one it only names loses only its name, since including it in
 * full still earns its place. `w` keeps its own lead and its tools, which are
 * offered, not said, its queries, whose rows are delivered, and the topics
 * and goals `said` does not carry. How a file read beside another avoids saying
 * anything twice.
 */
export let beside = (w: Worn, said: Worn): Worn => {
  let included = new Set([said.persona, ...said.contains].map(eidOf))
  let named = new Set([...included, ...said.names.map(eidOf)])
  let aimed = new Set(said.goals.map(eidOf))
  let met = new Set(listed(said.topics).map(eidOf))
  for (let id of met) named.add(id)
  return {
    persona: w.persona,
    contains: w.contains.filter((b) => !included.has(eidOf(b))),
    names: w.names.filter((b) => !named.has(eidOf(b))),
    topics: fresh(w.topics ?? [], met),
    tools: w.tools,
    queries: w.queries,
    goals: w.goals.filter((b) => !aimed.has(eidOf(b))),
  }
}

/** The names of the tools a session wearing `w` is offered: nothing where it
 * contains none, which leaves its runner's own set. */
export let offer = (w: Worn | undefined): string[] | undefined => {
  let names = (w?.tools ?? []).flatMap((b) => {
    let name = (b[TOOL] as { name?: unknown }).name
    return typeof name == 'string' && name ? [name] : []
  })
  return names.length ? names : undefined
}
