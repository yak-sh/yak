// A person's one conversation on a host of their own: a session of that host's,
// wearing the persona its config names, filed where that persona is at home.
// Its page (./page-door.ts) keeps their words as an arrival, `takeIn` gives
// them to the session, and `heeding` tells the page each step the session
// takes, whichever process took it.
import type { Attempt } from '@yaks/effects'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Host } from '@yaks/host'
import { line } from '@yaks/query'
import { begin } from '@yaks/session/begin'
import { carriedOn } from '@yaks/session/conversation-task'
import { defaultUsing, usingFor } from '@yaks/session/default'
import { take } from '@yaks/session/intake'
import { conversed } from './operator-acting.ts'
import { askedOf } from './operator-arrival.ts'
import { CHANNELED } from './channel-move.ts'
import { ESCALATIONS } from './operator-escalation-move.ts'
import { MEMORY_OWNERS } from './operator-memory.ts'
import { HUNG_OWNERS, OWNERS } from './operator-owner.ts'
import { HUNG_REPAIR } from './operator-owner-move.ts'
import type { Request } from './operator-receive.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import { ORACLES } from './oracle-move.ts'
import type { OperatorFrames } from './operator-host.ts'
import { intakeFailure } from './operator-intake.ts'
import { rootAt, SPACED } from './operator-root.ts'
import { replyContext } from './operator-source.ts'
import { graphedOver, type OperatorStore } from './operator-store.ts'
import { workingRow } from './operator-working.ts'
import type { PageOptions } from './page-options.ts'

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** What stands for the person's space on a host that has no directory. */
export let boxSpace = (person: string): string =>
  derivedEid(`operator-space|${person}`)

/** The host's graph as the Operator's readers take it. It never kept the rows
 * an older Operator store did, so the passes that move them are marked done:
 * one would read every transcript line the host holds. Its rows are its
 * person's, and one naming no owner is in their sight. */
export let boxStore = (host: Host, space: string): OperatorStore => {
  let marks = new Map([
    [SPACED, space],
    [CHANNELED, '1'],
    ...[
      ESCALATIONS,
      OWNERS,
      HUNG_OWNERS,
      HUNG_REPAIR,
      MEMORY_OWNERS,
      ORACLES,
      SUMMARIES,
    ].map((key): [string, string] => [key, 'done']),
  ])
  return {
    ...graphedOver(host),
    marks: {
      get: (key: string) => marks.get(key),
      set: (key: string, value: string) => void marks.set(key, value),
    },
  } as OperatorStore
}

// The persona the config names, and the project it works for.
let wearing = async (
  g: Graph,
  said?: string,
): Promise<{ persona?: string; project?: string }> => {
  if (!said) return {}
  let persona = (await g.address([said], 'persona')).get(said) ?? said
  let [row] = await g.get([persona], ['persona'])
  if (!row?.persona) throw new Error(`The page names no persona: ${said}`)
  let project = part(row, 'persona')?.home as string | undefined
  return { persona, ...project ? { project } : {} }
}

// What is said before words about something: the update or task they answer,
// as yaks.app's Operator is told it.
let aboutWords = async (g: Graph, request: Request, item: string) => {
  if (!request.about) return ''
  let { framings } = await import('./operator-framings.ts')
  let [about] = await g.get([request.about])
  // No chat bot and no site's address reach this page.
  let by = framings({ chat: { platforms: {} }, rebuilding: '' } as never)
  return by[request.channel]?.(request, item, about) ?? ''
}

/** Gives the words that arrived as `item` to their person's conversation,
 * begun where it has not been. Given again, they write nothing. */
export let takeIn = async (
  host: Host,
  options: PageOptions,
  item: string,
  attempt?: Attempt,
): Promise<void> => {
  let g = host.graph
  let [row] = await g.get([item])
  let asked = askedOf(row)
  if (!asked?.person || asked.session) return
  let person = String(asked.person), channel = String(asked.channel)
  let space = boxSpace(host.config.person ?? person)
  let store = boxStore(host, space)
  try {
    let session = await rootAt(store, space, person)
    let worn = await wearing(g, options.persona)
    let usual = () => worn.project ? usingFor(g, worn.project) : defaultUsing(g)
    if (!await conversed(store, session)) {
      await begin(g, undefined, {
        ...worn,
        eid: session,
        by: person,
        person,
        title: options.title,
        using: await usual(),
      })
    }
    // Later words inherit the transcript's model, so its first name one: asked
    // of the transcript, since a start cut off here left a session with none.
    let [chosen] = await g.read(
      line`.entry.session=${session}&.using&.limit=1&.fields=entity.eid`,
    )
    let framing = replyContext(row) +
      await aboutWords(g, asked as unknown as Request, item)
    let words = {
      session,
      item,
      body: String(part(row, 'doc')?.body ?? ''),
      by: person,
      channel: { name: channel, ...framing ? { framing } : {} },
      ...chosen ? {} : { using: await usual() },
    }
    await take(g, words, [
      {
        entity: { eid: session },
        ...workingRow({ person, channel, conversation: true }),
      },
      { entity: { eid: item }, operator_arrival: { session } },
      ...await carriedOn(g, words),
    ], { trusted: true })
  } catch (error) {
    await g.apply(
      intakeFailure(row, { channel, space }, attempt, error),
      { trusted: true },
    )
  }
}

/** Tells `frames` each step of the conversations its pages watch, and the
 * words of a reply as they are stored, from this host's commits and every
 * other's (`host.feed`). Answers what stops the feed. */
export let heeding = (
  host: Pick<Host, 'graph' | 'feed'>,
  frames: Pick<OperatorFrames, 'talks' | 'tell' | 'typing'>,
): (() => void) | undefined => {
  // Replies being written: the session and words so far of each line, and
  // the session of the ask each line comes from, which ends them.
  let lines = new Map<string, { session: string; text: string }>()
  let asks = new Map<string, string>()
  let hear = (bundles: Bundle[]) => {
    if (!frames.talks.watching?.()) {
      lines.clear()
      asks.clear()
      return
    }
    let moved = new Set<string>()
    for (let b of bundles) {
      let { eid } = b.entity
      let session = part(b, 'entry')?.session as string | undefined
      let source = part(b, 'output')?.source as string | undefined
      if (session && b.stream_item && source) {
        lines.set(eid, { session, text: '' })
        asks.set(source, session)
      }
      let line = lines.get(eid)
      let body = part(b, 'content')?.body
      if (line && typeof body == 'string' && body.startsWith(line.text)) {
        let more = body.slice(line.text.length)
        line.text = body
        if (more) void frames.typing(line.session, more)
      } else if (session) moved.add(session)
      let ended = b.attempt !== undefined && asks.get(eid)
      if (ended) moved.add(ended)
    }
    for (let session of moved) {
      void frames.tell(session)
    }
  }
  host.graph.use({
    name: 'operator-page-steps',
    hooks: { effect: (bundles) => (hear(bundles), bundles) },
  })
  return host.feed?.((news) => hear(news.applied.flat()))
}
