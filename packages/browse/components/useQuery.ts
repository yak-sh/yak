// The reactive query hook — the door a component uses to ask "which entities
// match this query", in place of `Object.values(cache.value).filter` (T-17036,
// the 16ms frame budget). It parses the query once, holds a NARROW result
// signal for the component's life (releasing it on unmount), and reads it — so
// the component re-renders only when its RESULT changes, never on an unrelated
// patch. The query is the query.ts filter grammar boards and graph_query speak
// (`.task.status=open`, `.deliver.to=S-31`, …); references resolve to eids at
// parse.
//
// The signal's backing is the store-agnostic seam (live.ts queryEids): today an
// in-memory index, tomorrow an IDB indexed cursor — the call site never
// changes (T-17046).
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  type Backlink,
  ent,
  findEid,
  linksVia,
  loaded,
  problem,
  queryEids,
  querySubscription,
  type SubscriptionRead,
  useHold,
} from '../live.ts'
import { cutOf, parse, stringify, WALK_LIMIT } from '@yaks/query'
import { parseQuery, type Pred, resolveRefs } from '../query.ts'
import { type Ent, vocab } from '../types.ts'

import { useDerived } from './read.ts'

// A query that does not parse fails where it was asked, never in the render
// around it: the hook reports it once and answers a failed read, so the view
// that asked paints its own failure and the rest of the page paints whole. A
// refused `.chat.actor=` in the chat once blanked every entity page, and a
// board's saved query is typed by a person.
let resolve = (query: string): Pred[] | Error => {
  try {
    return resolveRefs(parseQuery(query), findEid)
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

let usePreds = (query: string) => {
  let preds = useMemo(() => resolve(query), [query])
  useLayoutEffect(() => {
    if (!(preds instanceof Error)) return
    console.error(`query ${JSON.stringify(query)}:`, preds)
    problem.value = `query could not be read: ${preds.message}`
  }, [preds])
  return preds
}

let refused = (query: string, error: Error): QueryResult => ({
  eids: [],
  subscription: {
    sub: '',
    state: { status: 'failed', reason: error.message, reference: query },
  },
  ready: true,
  loaded,
})

export type QueryResult = {
  eids: string[]
  subscription?: SubscriptionRead
  ready: boolean
  loaded: typeof loaded
}

// Windowed/server-owned callers opt into the authored line: re-serializing
// bound predicates can decline valid grammar (edge riders, time comparisons,
// reverse hops) into a local cache scan. Legacy local callers keep that path.
// The result and addressed read state of one direct query. Most callers need
// only eids; query-driven UI also consumes a refusal so it never paints a
// local partial set as the server's answer.
export let useQueryResult = (
  query: string,
  enabled = true,
  direct = false,
): QueryResult => {
  // A disabled read asks nothing, so its line is never read: one built from
  // what is not there yet (an empty id list) must not fail the view.
  let preds = usePreds(enabled ? query : '')
  let source = direct ? query : undefined
  useHold(enabled && !(preds instanceof Error) && { query: preds, source })
  return useDerived(() => {
    if (preds instanceof Error) return refused(query, preds)
    let subscription = enabled ? querySubscription(preds, source) : undefined
    return {
      eids: enabled ? queryEids(preds).value : [],
      subscription,
      ready: !subscription || subscription.state.status == 'ready',
      loaded,
    }
  }, [query, preds, source, enabled])
}

// A window the reader grows by scrolling, a page at a time: a board's list, a
// board's column. `line` asks for the first rows of `base`, and growing the
// window asks the server a new line, whose answer takes a round trip. Until it
// lands, the rows the smaller window answered stay, so the next page appends
// under the reader instead of the list emptying and repainting from the top.
// A different base starts from nothing: its rows are another list's.
export let usePage = (
  base: string,
  line: string,
  enabled = true,
): QueryResult => {
  let page = useQueryResult(line, enabled, true)
  let shown = useRef<{ base: string; eids: string[] } | undefined>(undefined)
  if (page.ready) shown.current = { base, eids: page.eids }
  let kept = shown.current?.base == base ? shown.current.eids : undefined
  return page.ready || !kept ? page : { ...page, eids: kept }
}

/** What to say above a list whose query walks further than a walk goes, or
 * nothing: the rows past the limit are missing from it, and from its counts. */
export let useCut = (query: string): string => {
  let line = useMemo(() => {
    try {
      let asks = cutOf(parse(query))
      return asks ? stringify(asks) : ''
    } catch {
      return '' // the list itself says why its query cannot be read
    }
  }, [query])
  return useQueryResult(line, !!line, true).eids.length
    ? `Some results are missing: this query reached its limit of ${
      WALK_LIMIT.toLocaleString('en-US')
    } linked items.`
    : ''
}

// The matching eids, as a live array. Prefer this when the caller only needs
// ids (membership, a count); `useQuery` assembles the Ents.
export let useQueryEids = (query: string, direct = false): string[] =>
  useQueryResult(query, true, direct).eids

// The matching entities, assembled. Each rides its own `row` signal, so the
// list re-renders on membership change and each row on its own edits.
export let useQuery = (query: string, direct = false): Ent[] => {
  let eids = useQueryEids(query, direct)
  return useDerived(() => eids.map(ent), [eids])
}

// The open card's reverse lists (T-21489), held for the view's life. Each is an
// EID-KEYED server sub — "comments aimed at X", "entities referencing X" — so
// the set is complete even when the cache is partial (a referrer outside the
// working set still counts, T-18094), opened on mount and torn down with the
// last unmount: cards accumulate no subs as they open and close. The plain
// live.ts backlinks door reads locally from the rows a mounted view holds;
// it never opens an unowned server subscription.
export let useCommentsOn = (target: string): Ent[] =>
  useQuery(
    vocab.prop('comment', 'target') ? `.comment.target=${target}` : '',
  )
    .slice()
    .sort((a, b) => a.num - b.num)

// The commits landed for an entity — the structured rows that sit in the
// same rail as its comments (M-31946 §7). `commit` is @yaks/git's, so a graph
// without that plugin has none to ask for: the query would name a component
// its vocabulary lacks. The vocabulary is loaded before this module runs
// (types.ts), so the choice is made once.
export let useCommitsOn = (target: string): Ent[] =>
  useQuery(vocab.prop('commit', 'target') ? `.commit.target=${target}` : '')
    .slice()
    .sort((a, b) => a.num - b.num)

// `via` — WHICH column points here — reads off each referrer's own row signal
// (linksVia), so a retarget wakes the face without a membership change.
let backlinkComps = () =>
  [...new Set(vocab.refProps().map(([comp]) => comp))]
    .map((comp) => `&?${comp}`).join('')

/** How many referrers a view holds: the newest. A project, a person or a long
 * session is referenced tens of thousands of times, and every referrer comes
 * with each of its reference components, so the whole set is a read that runs
 * for seconds and a page no one can scroll. The rest is the inspector's
 * `.refs=<id>`. */
export let BACKLINKS = 200

/** What points at `target`, by which property, and whether there may be more
 * than the window holds. */
export let useBacklinks = (
  target: string,
): { links: Backlink[]; more: boolean } => {
  let from = useQueryEids(
    `.refs=${target}${backlinkComps()}&.limit=${BACKLINKS}`,
  )
  return {
    links: useDerived(() => from.flatMap((eid) => linksVia(eid, target)), [
      from,
      target,
    ]),
    more: from.length >= BACKLINKS,
  }
}

// EID-keyed lookups belong to the mounted view, never an unheld render read.
export let useBoardsOver = (target: string): string[] =>
  useQueryEids(vocab.prop('board', 'query') ? `.board.query~=${target}` : '')

export let useChatFor = (
  actor: string | undefined,
  target: string,
): Ent | undefined => {
  let [eid] = useQueryResult(
    actor && vocab.prop('chat', 'actor') && vocab.prop('chat', 'target')
      ? `.chat.actor=${actor}&.chat.target=${target}`
      : '',
    !!actor && !!vocab.prop('chat', 'actor') && !!vocab.prop('chat', 'target'),
  ).eids
  return useDerived(() => eid ? ent(eid) : undefined, [eid])
}

// The comments a session's transcript cites: those the session, or one of its
// entries, holds an edge to. A comment delivered to a graph-native session is
// cited, not said, so this is how its thread hears a comment on whatever the
// session works on. Edges are entities, so this is an ordinary row query.
let citedLine = (session: string) =>
  vocab.prop('comment', 'target') && vocab.prop('edge', 'to') &&
    vocab.prop('entry', 'session')
    ? `.comment&(.edges_to.edge.from=${session}|.edges_to.edge.from.entry.session=${session})`
    : ''

export let useCitedComments = (session: string): Ent[] =>
  useQuery(citedLine(session), true).slice().sort((a, b) => a.num - b.num)
