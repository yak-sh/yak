// The persona a transcript wears and the topic it is opened on, said afresh
// for each ask (agent.ts `wear`): read through @yaks/persona and @yaks/topic
// alone, so a host that runs no machine (the yaks.app Worker) loads nothing
// of the instruction files beside it.
import type { Bundle, Comp, Eid, Graph, NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Arguments, Refused } from '@yaks/graph/errors'
import { human, short } from '@yaks/id'
import {
  beside,
  fold,
  holdings,
  listed,
  offer,
  PART,
  type Reads,
  voice,
  wear,
  wearing,
  wearLayers,
} from '@yaks/persona'
import { compile, gather } from '@yaks/topic'
import { type Opened, openedAs } from '@yaks/session/opened'

/** How a transcript's persona is worn: where its bases (`persona.base`) are
 * kept when this graph does not keep them, whether the tree of the topic it
 * is opened on follows the persona's text, and whether the tools the persona
 * contains are all the transcript is offered. */
export type Wear = { bases?: Reads; topic?: boolean; tools?: boolean }

// The persona as its session opened wearing it (@yaks/persona `wearing`): one
// that is the common persona of the session's work or checkout is heard with
// each common persona above it, and any other on its base.
let worn = async (g: Graph, as: Opened, bases?: Reads) => {
  if (!as.persona) return
  let common = as.project || as.cwd
    ? await wearing(g, as.cwd ?? '', { work: as.project })
    : undefined
  return common?.persona.entity.eid == as.persona
    ? common
    : await wear(g.storage, g.vocab, bases)(as.persona)
}

/** What a transcript wears, as text: its persona ({@link openedAs}), its
 * bases read from `how.bases` (@yaks/persona `wear`), and where `how.topic`
 * asks, the tree of the topic it is opened on after it (@yaks/topic
 * `compile`). Undefined where it wears no persona and is opened on no topic.
 * Read on each call, so an edit to the persona, a base or the topic reaches a
 * transcript on its next ask. */
export let wornBy = async (
  g: Graph,
  session: Eid,
  how: Wear = {},
): Promise<string | undefined> => {
  let as = await openedAs(g, session)
  let [persona, topic] = await Promise.all([
    worn(g, as, how.bases),
    how.topic && as.topic ? gather(g)(as.topic) : undefined,
  ])
  return [
    persona && voice(g.vocab)(persona).trimEnd(),
    topic && compile(g.vocab)(topic),
  ].filter(Boolean).join(PART) || undefined
}

/** The shared base and what this session wears over it, in prompt order.
 * Only the configured base can start the shared prefix. */
export let wornLayers = async (
  g: Graph,
  session: Eid,
  how: Wear,
  shared: Eid,
): Promise<{ shared?: string; local?: string }> => {
  let { persona } = await openedAs(g, session)
  if (!persona) return {}
  let layers = await wearLayers(g.storage, g.vocab, how.bases)(persona)
  let render = voice(g.vocab)
  let [head, ...tail] = layers
  if (!head) return {}
  if (head.persona.entity.eid != shared) {
    return { local: render(fold(head, ...tail)).trimEnd() }
  }
  let [own, ...more] = tail
  return {
    shared: render(head).trimEnd(),
    local: own ? render(beside(fold(own, ...more), head)).trimEnd() : undefined,
  }
}

/** The names of the tools a transcript is offered by the persona it wears
 * ({@link openedAs}, @yaks/persona `offer`): the registered tools it contains,
 * itself or through a persona it includes or is said with. Undefined where it
 * wears none or its persona contains none, which leaves the runner's own set.
 * Read on each call, so a tool the persona gains reaches a transcript on its
 * next ask. */
export let offeredTo = async (
  g: Graph,
  session: Eid,
  how: Wear = {},
): Promise<string[] | undefined> =>
  offer(await worn(g, await openedAs(g, session), how.bases))

/** Whether a transcript drops (@yaks/session `drops`): it says so itself,
 * or its persona ({@link openedAs}) or a base under it does, each base read
 * where it is kept. */
export let dropsFor = async (
  g: Graph,
  session: Eid,
  how: Wear = {},
): Promise<boolean> => {
  if (!g.vocab.comp('drops')) return false
  let [[row], as] = await Promise.all([
    g.get([session], ['drops']),
    openedAs(g, session),
  ])
  if (row?.drops) return true
  if (!as.persona) return false
  let layers = await wearLayers(g.storage, g.vocab, how.bases)(as.persona)
  return layers.some((l) => !!l.persona.drops)
}

// What a Read is called by: its id as the persona's text draws it, its short
// handle, its eid, or its title, each without a leading `#`.
let callsOf = (g: Graph, b: Bundle): string[] =>
  [
    human(g.vocab)(b),
    short(b.entity.eid),
    b.entity.eid,
    String((b.doc as Comp | undefined)?.title ?? ''),
  ].map((s) => s.trim().toLowerCase().replace(/^#/, '')).filter(Boolean)

// What some topics open into, by topic, read where each topic is kept: the
// transcript's own graph or its bases'.
let under = async (g: Graph, topics: Bundle[], { bases }: Wear) => {
  let stores: Reads[] = bases ? [g.storage, bases] : [g.storage]
  let found = await Promise.all(
    stores.map((s) => holdings(s, g.vocab, topics)),
  )
  let out = new Map<Eid, Bundle[]>()
  for (let [id, held] of found.flatMap((m) => [...m])) {
    out.set(id, [...out.get(id) ?? [], ...held])
  }
  return out
}

/** The Reads a transcript's persona names ({@link openedAs}): the documents
 * it, or a base under it, links by `reads`, the topics of its glossary, and
 * all those topics open into, each once and read where it is kept. */
export let readsOf = async (
  g: Graph,
  session: Eid,
  how: Wear = {},
): Promise<Bundle[]> => {
  let w = await worn(g, await openedAs(g, session), how.bases)
  if (!w) return []
  let topics = listed(w.topics)
  let held = topics.length ? await under(g, topics, how) : new Map()
  let all: Bundle[] = [...w.names, ...topics, ...[...held.values()].flat()]
  return [...new Map(all.map((b) => [b.entity.eid, b])).values()]
}

/** The Read among `names` that `asked` names: by its id or title, or,
 * `loosely`, by its id and more words or the start of its title. */
export let readAt = (
  g: Graph,
  names: Bundle[],
  asked: string,
  loosely = true,
): Bundle | undefined => {
  let said = asked.trim().toLowerCase().replace(/^#/, '')
  let title = (b: Bundle) => callsOf(g, b).at(-1) ?? ''
  return names.find((b) => callsOf(g, b).includes(said)) ??
    (loosely
      ? names.find((b) =>
        callsOf(g, b).some((c) => said.startsWith(c + ' '))
      ) ??
        names.find((b) => said.length > 3 && title(b).startsWith(said))
      : undefined)
}

/** A Read as one text: its id and title as a heading, then its body, and for
 * a topic what it opens into (`held`), a line each by id, title and, for a
 * topic, the first paragraph of its cover. */
export let readText = (g: Graph, b: Bundle, held: Bundle[] = []): string => {
  let doc = (b.doc ?? b.content ?? {}) as Comp
  // A topic's cover is its doc and its contents its content: both are said.
  let contents = b.doc && b.topic
    ? String((b.content as Comp | undefined)?.body ?? '').trim()
    : ''
  return `# ${human(g.vocab)(b)} ${doc.title ?? ''}`.trim() + '\n\n' +
    [String(doc.body ?? ''), contents, below(g, held)].filter(Boolean)
      .join('\n\n')
}

let below = (g: Graph, held: Bundle[]): string =>
  held.length
    ? '## Below\n\nOpen one by its id.\n\n' + held.map((b) => {
      let doc = (b.doc ?? {}) as Comp
      let cover = b.topic
        ? String(doc.body ?? '').trim().split(/\n\s*\n/)[0]
          .replace(/\s+/g, ' ')
        : ''
      return `- ${human(g.vocab)(b)} ${doc.title ?? ''}`.trimEnd() +
        (cover ? `: ${cover}` : '')
    }).join('\n')
    : ''

/**
 * The tool that opens one of the Reads a transcript's persona names (its
 * `reads` documents, @yaks/persona `voice`'s `## Reads`) in full, by the id
 * the text gives it or its title, read where it is kept: the transcript's own
 * graph or `how.bases`. Only the persona's Reads, its topics and what those
 * open into open, so it reaches nothing else of where the bases are kept.
 */
export let readOpen = (how: Wear = {}): NamedTool => ({
  name: 'read_open',
  title: 'Read instructions',
  step: {
    doing: 'Reading the instructions for this…',
    done: 'Read the instructions for this',
    icon: 'read',
  },
  description:
    'Open one of the Reads your instructions list under "## Reads", or a ' +
    'topic under "## Topics", in full, by its id there (or its title). ' +
    'Open one before work it covers.',
  inputSchema: {
    type: 'object',
    properties: {
      read: { type: 'string', description: 'its id from the Reads list' },
    },
    required: ['read'],
    additionalProperties: false,
  },
  readOnly: true,
  run: async (call, g) => {
    let session = who(call)?.via
    if (!session) throw new Arguments('Give a session.')
    let asked = String(argsOf(call).read ?? '').trim()
    let names = await readsOf(g, session, how)
    let found = readAt(g, names, asked)
    if (!found) {
      throw new Refused(
        `no Read called ${asked.toLowerCase() || '(nothing)'}; your Reads are ${
          names.map((b) => human(g.vocab)(b)).join(', ') || 'none'
        }`,
      )
    }
    let held = found.topic
      ? (await under(g, [found], how)).get(found.entity.eid)
      : []
    return [{
      entity: { eid: '$read' },
      content: { body: readText(g, found, held) },
      output: { source: call.entity.eid },
    }]
  },
})
