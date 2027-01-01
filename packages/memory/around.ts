// Reading around a memory, the way `grep -C` reads around a line. A memory is a
// mark on where somebody said something, and the words alone are rarely enough
// to understand it: what came just before them in the conversation, what the
// comment was on, who replied, which session it was and what that session was
// working on. These four tools answer those, one each, so a model building
// beliefs from memories walks out from one only as far as it needs.
//
// They are ordinary reads over the graph. What they know of other packages'
// components (a transcript entry's `entry{session, seq}`, a comment's
// `comment{target}`, a `worked` edge, a `claim`) they learn from the rows a
// query answers and the names a query speaks, never by importing the package
// that declares them; where a graph does not declare one, the tool answers
// without it or says it cannot.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { words } from './recall.ts'
import { argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'

/** How many entries either side of one `memory_around` reads when not told. */
export let CONTEXT = 3

let str = (v: unknown): string => v == null ? '' : String(v)

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  (b?.[name] ?? undefined) as Comp | undefined

let count = (v: unknown): number => {
  let n = Number(v ?? CONTEXT)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : CONTEXT
}

// Entities as they stand, whole, in the order asked and each once; one deleted
// or never there is left out.
let wholes = async (graph: Graph, eids: string[]): Promise<Bundle[]> => {
  let want = [...new Set(eids.filter(Boolean))]
  if (!want.length) return []
  let found = new Map(
    (await graph.get(want)).filter((b) => !b.tombstone)
      .map((b) => [b.entity.eid, b]),
  )
  return want.flatMap((eid) => found.has(eid) ? [found.get(eid)!] : [])
}

// The one entity a call names, whole, or a refusal saying there is none.
let named = async (graph: Graph, call: Bundle): Promise<Bundle> => {
  let id = str(argsOf(call).id)
  let [b] = await wholes(graph, [id])
  if (!b) {
    throw new Refused(
      `nothing is ${id}: pass the id of a transcript entry or a memory; search finds one by its words`,
    )
  }
  return b
}

// Oldest first: by when each was made, then by number, then by eid, so two
// written in the same millisecond still come back in one order.
let oldest = (a: Bundle, b: Bundle): number =>
  str(comp(a, 'created')?.at).localeCompare(str(comp(b, 'created')?.at)) ||
  Number(a.entity.num ?? 0) - Number(b.entity.num ?? 0) ||
  a.entity.eid.localeCompare(b.entity.eid)

/** How much of a tool call, a result or a notice one line keeps. */
export let GIST = 160

let gist = (text: string): string => {
  let one = text.replace(/\s+/g, ' ').trim()
  return one.length > GIST ? `${one.slice(0, GIST - 1)}…` : one
}

/** When something was said, to the minute. */
let minute = (at: string): string =>
  at ? `${at.slice(0, 10)} ${at.slice(11, 16)} UTC` : ''

/**
 * Transcript entries as the conversation they hold, in order: each line's id
 * and who said it, then what a person or the model said, whole; a tool call,
 * its result, a thought or a notice as one line each. The model speaks as its
 * session.
 *
 * ```text
 * #8be8b1e458 · Jeff · 2026-11-19 22:23 UTC
 * those sound good
 *
 * #50ed968894 · call session_spawn {"task":"T-148412"}
 * #3136b23733 · result S-2636 spawned
 * ```
 */
export let conversation = async (
  graph: Graph,
  entries: Bundle[],
): Promise<string> => {
  let named = await wholes(graph, [
    ...new Set(entries.flatMap((b) => [
      str(comp(b, 'created')?.by),
      str(comp(b, 'entry')?.session),
      str(comp(b, 'call')?.to),
    ])),
  ])
  let names = new Map(named.map((b) => [b.entity.eid, b]))
  let who = (eid: string) => {
    let b = names.get(eid)
    return b ? str(comp(b, 'doc')?.title) || human(graph.vocab)(b) : ''
  }
  let tool = (c: Comp) =>
    str(c.name) || str(comp(names.get(str(c.to)), 'tool')?.name) || 'tool'
  let id = human(graph.vocab)
  let body = (b: Bundle) => words(b).trim()
  let one = (b: Bundle): string => {
    let head = (what: string) => `${id(b)} · ${what}`
    let c = comp(b, 'call')
    if (c) return head(`call ${tool(c)} ${gist(JSON.stringify(c.args ?? {}))}`)
    if (b.result) return head(`result ${gist(body(b))}`)
    if (b.reasoning) return head(`thought ${gist(body(b))}`)
    if (b.notice || b.system || b.delivery) {
      return head(`notice ${gist(body(b))}`)
    }
    let speaker = b.output
      ? who(str(comp(b, 'entry')?.session))
      : who(str(comp(b, 'created')?.by))
    let when = minute(str(comp(b, 'created')?.at))
    return [head([speaker, when].filter(Boolean).join(' · ')), body(b)]
      .join('\n')
  }
  return entries.filter((b) => body(b) || b.call).map(one).join('\n\n')
}

/** The reads, as the tools ./vocab.json declares them. */
export let around: Runs = {
  // The conversation either side of an entry in its transcript, counted by
  // position: `.entry.seq` orders a transcript and may skip numbers. A request
  // to a model (`ask`) is no line of it: what a request used and cost is its
  // own read. A received item can name the entry that took it in.
  memory_around: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let e = await named(graph, call)
    let at = comp(e, 'entry')
    if (!at?.session && graph.vocab.prop('intake', 'item')) {
      // The original item and its transcript entry have different ids.
      // Follow the recorded link through the same graph the caller can read.
      let entries = await graph.read(
        line`.intake.item=${e.entity.eid}&.entry&!ask&*&.limit=2`,
      )
      if (entries.length > 1) {
        throw new Refused(
          `${
            str(args.id)
          } was taken into more than one transcript entry: pass the id of one`,
        )
      }
      if (entries.length) {
        e = entries[0]
        at = comp(e, 'entry')
      }
    }
    if (!at?.session) {
      let next = e.session
        ? 'it is a session, so pass the id of one entry in it'
        : 'pass the id of one'
      throw new Refused(
        `${
          str(args.id)
        } is no transcript entry: ${next}; search finds one by its words`,
      )
    }
    let side = async (op: '<' | '>', n: number) =>
      n
        ? await graph.read(
          op == '<'
            ? line`.entry.session=${str(at.session)}&.entry.seq<${
              Number(at.seq)
            }&!ask&*&.order=-entry.seq&.limit=${n}`
            : line`.entry.session=${str(at.session)}&.entry.seq>${
              Number(at.seq)
            }&!ask&*&.order=entry.seq&.limit=${n}`,
        )
        : []
    let ahead = await side('<', count(args.before))
    let behind = await side('>', count(args.after))
    return [{
      entity: { eid: '$said' },
      content: {
        body: await conversation(graph, [...ahead.reverse(), e, ...behind]),
      },
      output: { source: call.entity.eid },
    }]
  },

  // Every target the entity's components name, whichever component names it:
  // a comment's, and any other package's aimed thing (a letter, a knock).
  memory_target: async (call, graph): Promise<Bundle[]> => {
    let e = await named(graph, call)
    let aims = Object.keys(e).flatMap((c) =>
      graph.vocab.prop(c, 'target')?.category == 'ref'
        ? [str(comp(e, c)?.target)]
        : []
    )
    let found = await wholes(graph, aims)
    if (!found.length) {
      throw new Refused(`${str(argsOf(call).id)} is aimed at nothing`)
    }
    return found
  },

  // Up past every comment the entity replies to, to what they are all about;
  // then down through every comment below that, a level at a time.
  memory_thread: async (call, graph): Promise<Bundle[]> => {
    let root = await named(graph, call)
    let seen = new Set([root.entity.eid])
    for (;;) {
      let t = str(comp(root, 'comment')?.target)
      let [up] = seen.has(t) ? [] : await wholes(graph, [t])
      if (!up) break
      seen.add(t)
      root = up
    }
    let below: Bundle[] = []
    let known = new Set([root.entity.eid])
    for (let level = [root.entity.eid]; level.length;) {
      let found = (await graph.read(line`.comment.target=${level}&*`))
        .filter((b) => !known.has(b.entity.eid))
      for (let b of found) known.add(b.entity.eid)
      below.push(...found)
      level = found.map((b) => b.entity.eid)
    }
    return [root, ...below.sort(oldest)]
  },

  // The session: a transcript entry's own, or the one anything else was
  // written through. Then what it worked on (`worked` edges from it) and what
  // it holds a claim on now, where the graph declares either.
  memory_session: async (call, graph): Promise<Bundle[]> => {
    let e = await named(graph, call)
    let s = str(comp(e, 'entry')?.session) || str(comp(e, 'created')?.via)
    let [session] = await wholes(graph, [s])
    // Written through something else (a process, a client): no session.
    if (!comp(session, 'session')) {
      throw new Refused(
        `${str(argsOf(call).id)} was written through no session`,
      )
    }
    let has = (c: string) => !!graph.vocab.comp(c)
    let worked = has('edge') && has('worked')
      ? (await graph.read(line`.edge.from=${s}&.worked&?edge`))
        .map((b) => str(comp(b, 'edge')?.to))
      : []
    let claimed = has('claim')
      ? (await graph.read(line`.claim.session=${s}`)).map((b) => b.entity.eid)
      : []
    return [session, ...await wholes(graph, [...worked, ...claimed])]
  },
}
