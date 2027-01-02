// What anybody may ask of the wakes: the `@yaks/wake/tools` entry point, the
// implementation behind the `tool: true` declarations in ./vocab.json.
// `wake_new` writes one wake: once, at an instant, after a delay, or on a
// cadence, with words for whom it wakes, a tool call to make, or a brief for a
// fresh session. `subscription_set` writes one that watches a query, or the
// query a reading tool declares. What follows a firing is the host's: its
// effects read the row.
//
// A host says whose wakes a caller sees and sets, which conversation one
// wakes, which tools one may call and how a watched query is read, all as
// {@link Options}. With none of them, a wake is its caller's, aimed at the
// session that asked, over the tools and the graph the host composed.

import { addressed, type Bundle, type Eid, type Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import type { NamedTool } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import { short } from '@yaks/id'
import { conjoin, line, whole } from '@yaks/query'
import { toolEid } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { watched } from '@yaks/tools/watch'
import { OCCURRENCE, WAKE, WATCH, type Watch } from './comp.ts'
import { recur, when } from './every.ts'
import { theirs } from './held.ts'
import { bounded, look, UNSUBSCRIBABLE, type Watching } from './watch.ts'

/** A tool a wake may call or watch: `watch` says the query it answers for a
 * call's arguments, where it answers one. */
export type Held = {
  name: string
  readOnly?: boolean
  watch?: (args: Record<string, unknown>) => Watch
}

/** What a host hands these tools. */
export type Options = {
  /** the clock a delay counts from */
  now?: () => number
  /** the one person whose wakes these are: each is set for them, and no other
   * is listed or cancelled. Without it a wake is set for its caller where
   * that is a person, and any wake in the graph may be cancelled. */
  person?: Eid
  /** what a wake wakes when its caller names nothing, given the session that
   * asked; that session itself by default */
  target?: (session: Eid) => Eid | Promise<Eid>
  /** a tool a wake may call or watch, by name; the host's own by default */
  tool?: (name: string) => Held | undefined
  /** how a watched query is read; over this graph by default */
  watching?: Watching
  /** Validate a row filter for delivery to the person’s linked machine. */
  carry?: (query: string) => Promise<void>
  /** the one subscription `subscription_cancel` may end, in a turn its firing
   * started */
  only?: Eid
}

/** What of a host the defaults read: the tools it composed. */
export type Lending = {
  readonly registry?: { list: () => NamedTool[] }
}

let said = (v: unknown): string => v == null ? '' : String(v).trim()

let personOf = async (
  g: Pick<Graph, 'get' | 'vocab'>,
  by?: string,
): Promise<string | undefined> =>
  by && g.vocab.comp('person') && (await g.get([by], ['person']))[0]?.person
    ? by
    : undefined

// A composed tool as a wake holds it: one that declares its query is watched
// over the graph it reads.
let holding = (t: NamedTool): Held => ({
  name: t.name,
  readOnly: t.readOnly,
  ...t.watch && {
    watch: (args) => {
      let found = watched(t.watch!, args)
      if ('refused' in found) {
        throw refuse(
          'arguments',
          `A subscription to ${t.name} watches the query it answers, which ${found.refused} plays no part in: leave ${found.refused} out`,
        )
      }
      return { query: found.query, local: true }
    },
  },
})

// When a wake is first due: an instant or a delay it is given, else nothing,
// and its cadence says (./plugin.ts `starting`).
let firstOf = (at: string, every: string, now: number) => {
  if (!every && !at) {
    throw refuse(
      'arguments',
      'a wake needs a time: at for once, every to recur',
    )
  }
  if (every && recur(every, now, now) == null) {
    throw refuse(
      'arguments',
      `${every} is no cadence: a duration (30m, 1d), five cron fields ` +
        '(0 9 * * 1-5 America/Detroit) or @daily',
    )
  }
  if (!at) return {}
  let first = when(at, now)
  if (first == null) {
    throw refuse(
      'arguments',
      `${at} is no instant: write it as 2026-01-02T09:00Z, or a delay as 10m`,
    )
  }
  if (first <= now) throw refuse('arguments', `${at} has already passed`)
  return { at: new Date(first).toISOString() }
}

let titled = (title: unknown) =>
  said(title) ? { doc: { title: said(title) } } : {}

// What a call carries that the work it leaves behind keeps: what its asker
// withholds (@yaks/model), and that someone else's words may have asked for
// it (@yaks/session `heard`).
const KEPT = ['withholds', 'heard']
let keptOf = (call: Bundle) =>
  Object.fromEntries(KEPT.filter((c) => call[c]).map((c) => [c, call[c]]))

let objectOf = (v: unknown, tool: string): Record<string, unknown> => {
  if (v == null) return {}
  if (!tool) {
    throw refuse('arguments', 'Give the tool these arguments belong to.')
  }
  if (typeof v != 'object' || Array.isArray(v)) {
    throw refuse('arguments', `Give ${tool}'s args as an object.`)
  }
  return v as Record<string, unknown>
}

/** The implementations of the tools ./vocab.json declares. */
export let runs = (host: Lending = {}, o: Options = {}): Runs => {
  let clock = () => (o.now ?? Date.now)()
  let tool = (name: string): Held => {
    let found = o.tool
      ? o.tool(name)
      : host.registry?.list().filter((t) => t.name == name).map(holding)[0]
    if (!found) throw refuse('missing', `You hold no tool ${name}.`)
    return found
  }

  // Whom a wake is for and what it wakes, for a call.
  let aimed = async (call: Bundle, graph: Graph, target: string) => {
    let { by, via } = who(call) ?? {}
    let person = o.person ?? await personOf(graph, by)
    let to = target || via && await (o.target?.(via) ?? via)
    if (!to) {
      throw refuse('arguments', 'Give the target: what the wake is about.')
    }
    return { target: to, ...person ? { for: person } : {} }
  }

  // The wakes a caller lists: their person's, or those set for or aimed at
  // whoever is asking.
  let mine = async (call: Bundle, graph: Graph, ...parts: string[]) => {
    let { by, via } = who(call) ?? {}
    let asking = [by, via].filter((id): id is string => !!id)
    if (!o.person && !asking.length) return []
    return await graph.read(whole(conjoin(
      o.person
        ? line`.wake.for=${o.person}`
        : line`(.wake.for=${asking}|.wake.target=${asking})`,
      ...parts,
      '*',
    )))
  }

  let named = async (graph: Graph, id: string) =>
    o.person
      ? await theirs(graph, o.person, id)
      : id
      ? (await graph.get(await addressed(graph, [id])))[0]
      : undefined

  // The latest runs of each wake, with how they ended and the session that
  // did the work, in the words this graph has.
  let ran = async (graph: Graph, wake: Eid) =>
    graph.vocab.comp(OCCURRENCE)
      ? await graph.read(whole(conjoin(
        line`.occurrence.wake=${wake}`,
        ...['completed', 'failed', 'session']
          .filter((c) => graph.vocab.comp(c)).map((c) => `?${c}`),
        '.order=-occurrence.at',
        '.limit=10',
      )))
      : []

  // What a subscription watches: a query as given, or the one a reading tool
  // declares for its arguments.
  let watchFor = (args: Record<string, unknown>): Watch => {
    let name = said(args.tool), query = said(args.query)
    if (!name) {
      if (!query) throw refuse('arguments', 'Give the tool or query to watch.')
      objectOf(args.args, name)
      return { query, ...args.mine === true ? { local: true } : {} }
    }
    if (query || args.mine != null) {
      throw refuse(
        'arguments',
        'Give a tool or a query, not both: a tool says where its query reads.',
      )
    }
    let found = tool(name)
    if (!found.readOnly || !found.watch) {
      throw refuse('arguments', UNSUBSCRIBABLE(name))
    }
    let given = objectOf(args.args, name)
    return { ...found.watch(given), tool: name, args: given }
  }

  return {
    wake_new: async (call, graph): Promise<Bundle[]> => {
      let args = argsOf(call)
      let every = said(args.every), note = said(args.note)
      let untilDone = said(args.until_done)
      let name = said(args.tool), brief = said(args.brief)
      if (!note && !name && !brief) {
        throw refuse(
          'arguments',
          'Give note, tool or brief for what to do when it fires.',
        )
      }
      let input = objectOf(args.args, name)
      let first = firstOf(said(args.at), every, clock())
      if (name) tool(name)
      // The graph mints its id, and with a cadence alone gives it its first
      // instant (./plugin.ts `starting`).
      return [
        ...name ? [{ entity: { eid: toolEid(name) }, tool: { name } }] : [],
        {
          entity: { eid: '$wake' },
          ...titled(args.title),
          [WAKE]: {
            ...await aimed(call, graph, said(args.target)),
            ...every ? { every } : {},
            ...untilDone ? { until_done: untilDone } : {},
            ...first,
            ...note ? { note } : {},
            ...brief ? { brief } : {},
          },
          ...name ? { call: { to: toolEid(name), args: input } } : {},
          ...keptOf(call),
        },
      ]
    },

    wake_list: async (call, graph) => {
      let rows = (await mine(call, graph, '.wake.at', '.order=wake.at'))
        .filter((b) => !b[WATCH])
      let runs = await Promise.all(rows.map((b) => ran(graph, b.entity.eid)))
      return [...rows, ...runs.flat()]
    },

    wake_cancel: async (call, graph) => {
      let id = said(argsOf(call).wake)
      let row = await named(graph, id)
      if (!row?.[WAKE]) {
        throw refuse('missing', `there is no wake ${id} to cancel`)
      }
      return [{ entity: row.entity, $delete: true }]
    },

    subscription_set: async (call, graph) => {
      let args = argsOf(call)
      let note = said(args.say), record = args.record_only === true
      let carry = args.carry === true
      if (carry) {
        if (!o.carry || !o.person) {
          throw refuse(
            'access',
            'Only a space owner can deliver rows to their linked machine.',
          )
        }
        if (
          !said(args.query) || note || record || args.target != null ||
          args.tool != null
        ) {
          throw refuse(
            'arguments',
            'For machine delivery give a query, without tool, say, record_only or target.',
          )
        }
        await o.carry(said(args.query))
        return [{
          entity: { eid: '$subscription' },
          ...titled(args.title),
          [WAKE]: { for: o.person },
          [WATCH]: { ...watchFor(args), local: true, carry: true },
        }]
      }
      if (!note && !record) {
        throw refuse('arguments', 'Say what to do when it changes.')
      }
      let watch = {
        ...watchFor(args),
        ...record ? { record_only: true } : {},
      }
      let wake = {
        ...await aimed(call, graph, said(args.target)),
        ...note ? { note } : {},
      }
      let entity = { eid: '$subscription' }
      // What it answers now is what a change is measured from, and a query
      // that cannot be read is refused here rather than at every look.
      let read = o.watching ??
        ((_: Bundle, w: Watch) => graph.read(whole(w.query)))
      let { seen } = await look(
        {},
        await read({ entity, [WAKE]: wake }, bounded(watch)),
      )
      return [{
        entity,
        ...titled(args.title),
        [WAKE]: wake,
        [WATCH]: { ...watch, seen },
        ...keptOf(call),
      }]
    },

    // The digests a look compares with are its own to read: a listing of many
    // rows' would be long and say nothing.
    subscription_list: async (call, graph) =>
      (await mine(call, graph, '.watch', '.order=entity.eid')).map((b) => {
        let { seen: _, ...watch } = b[WATCH] as Watch
        return { ...b, [WATCH]: watch }
      }),

    subscription_cancel: async (call, graph) => {
      let id = said(argsOf(call).subscription)
      let row = await named(graph, id)
      if (!row?.[WATCH]) {
        throw refuse('missing', `There is no subscription ${id} to cancel.`)
      }
      if (o.only && row.entity.eid != o.only) {
        throw refuse(
          'access',
          `This turn can cancel only subscription ${
            short(o.only)
          }, whose firing started it. Ask the person to cancel ${id} in their chat.`,
        )
      }
      return [{ entity: row.entity, $delete: true }]
    },
  }
}
