// The reads of a run outside an Operator's store, made ahead of it beside the
// store's rows and sent in one trip (@yaks/effects/ahead): once as the run
// starts, and once more when a step holds its transcript's lease. The store
// makes the reads a step is known to begin with, and those the same handler
// asked for the same conversation last time. It keeps those questions in
// memory and never their answers, so an object begun anew is only slower.
import type { Event } from '@yaks/effects'
import {
  type Ahead as Record,
  answering,
  type Asked,
  readAhead,
  recording,
} from '@yaks/effects/ahead'
import { answered } from '@yaks/effects/work'
import type { Comp, Eid, Graph } from '@yaks/graph'
import { type Model, offers } from '@yaks/model'
import { runReads, stepReads } from '@yaks/session'
import type { Vocab } from '@yaks/vocab'
import { decode, stringify } from '@yaks/vocab/wire'

/** Where a store answers reads made ahead. */
export let AHEAD = '/ahead'

type Wanted = {
  /** the run's own entity, which differs each time */
  eid: Eid
  /** what an earlier part of the run asked, to keep for the next */
  keep?: [key: string, asked: Asked]
  /** a run about to start */
  run?: { name: string; event: Event }
  /** a step of the handler `name` that holds this transcript's lease */
  step?: { name: string; session: Eid }
}
type Given = { key: string; ahead: Record }

// How many runs' questions a store remembers, and how many of each.
let RUNS = 256
let ASKED = 400
let remembered = new WeakMap<Graph, Map<string, Asked>>()
let memory = (g: Graph) => {
  let held = remembered.get(g)
  if (!held) remembered.set(g, held = new Map())
  return held
}

// Who holds a lease is asked of what stands, never ahead.
let live = (question: string) => question.includes('"lease"')

// Kept questions name the run's own entity so, and are asked of the next's.
let EVENT = '$EVENT'
let renamed = (asked: Asked, from: string, to: string): Asked =>
  asked.map(([question, times]) => [question.replaceAll(from, to), times])

/** That path, for a host to serve to requests it trusts and to nobody else. */
export let aheadDoor = async (
  g: Graph,
  request: Request,
): Promise<Response> => {
  let { eid, keep, run, step } = await request.json() as Wanted
  let kept = memory(g)
  if (keep) {
    let [key, asked] = keep
    asked = asked.filter(([question]) => !live(question)).slice(0, ASKED)
    kept.delete(key)
    kept.set(key, renamed(asked, eid, EVENT))
    if (kept.size > RUNS) kept.delete(kept.keys().next().value!)
  }
  let made = recording(g)
  let key: string
  if (step) {
    let { name, session } = step
    let model = {} as Model
    await stepReads(made.graph, session, {
      model,
      tools: [],
      requestItems: () => Promise.resolve([]),
      resolveModel: async (_using, row) => {
        await offers(made.graph, row.entity.eid, {})
        return { model, name: '' }
      },
    })
    // A turn ends in a step that finds it settled and asks little, under
    // another handler: kept as one, it would replace what a full step asked.
    key = `step|${name}|${session}`
  } else if (run) {
    let [about] = await runReads(made.graph, run.event)
    let [row] = about ? [] : await g.get([eid], ['created'])
    key = `${run.name}|${about ?? (row?.created as Comp)?.by ?? ''}`
  } else return Response.json(null)
  let asked = renamed(kept.get(key) ?? [], EVENT, eid)
  let given: Given = { key, ahead: await answering(g, asked, made.ahead()) }
  return new Response(stringify(given), {
    headers: { 'content-type': 'application/json' },
  })
}

/** What a host does to have one run's reads made ahead. */
export type Ahead = {
  /** the run's graph, answering what was read ahead */
  over: (g: Graph) => Graph
  /** before the handler runs */
  begin: (name: string, event: Event) => Promise<void>
  /** a step holds its transcript's lease (@yaks/session `Runner.leased`) */
  leased: (session: Eid) => Promise<void>
  /** the next read must see what stands (@yaks/session `Deps.current`) */
  current: () => void
  /** once the handler has run: what it asked is kept for the next */
  end: () => void
}

/** The host's half, for one run. A trip that fails is told to `report`, and the
 * run asks for each read itself. */
export let aheadOver = (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { vocab, keep, report }: {
    vocab: Vocab
    keep: (work: Promise<unknown>) => void
    report: (error: unknown) => void
  },
): Ahead => {
  let own: ReturnType<typeof readAhead<Graph>> | undefined
  let key: string | undefined
  let eid = ''
  let handler = ''
  let post = async (wanted: Omit<Wanted, 'eid'>) =>
    await answered(
      await go(AHEAD, {
        method: 'POST',
        body: JSON.stringify({ eid, ...wanted }),
      }),
    ) as Given | null
  // What this part of the run asked, under the key its questions came by.
  let asked = (): Pick<Wanted, 'keep'> => {
    let asked = own?.asked() ?? []
    return key && asked.length ? { keep: [key, asked] } : {}
  }
  let take = async (wanted: Omit<Wanted, 'eid'>) => {
    try {
      let given = await post({ ...asked(), ...wanted })
      key = given?.key
      own?.take(
        (given?.ahead ?? []).map(([question, answers, more]) => [
          question,
          // Rows of fields are no bundles, so they are taken as they came.
          question.startsWith('["rows"')
            ? answers
            : answers.map((rows) => decode(vocab, rows)),
          more,
        ]),
      )
    } catch (error) {
      own?.drop()
      key = undefined
      report(error)
    }
  }
  return {
    over: (g) => (own = readAhead(g)).graph,
    begin: async (name, event) => {
      eid = event.entity.eid
      handler = name
      await take({ run: { name, event } })
    },
    leased: (session) => take({ step: { name: handler, session } }),
    current: () => own?.drop(),
    end: () => {
      let said = asked()
      if (said.keep) keep(post(said).catch(report))
    },
  }
}
