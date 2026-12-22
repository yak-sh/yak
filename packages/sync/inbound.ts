// What the server pushes, applied to the local graph. An incoming frame goes
// through the same `apply()` a local write goes through — trusted, because the
// server is where the stamped properties and the numbers were written — and
// marked as an echo so the outbound hook does not send it straight back.
//
// `gone` is the part no client could work out for itself: an entity that left a
// subscription's set, whether it was deleted or merely stopped matching. The
// frame does not distinguish the two, so this module removes the entity's
// components rather than tombstoning it: an entity with no components matches
// no query — which is what leaving the set means — and it can come back whole
// when it matches again, where a tombstone could never be lifted. A deletion
// still tombstones, because a deletion arrives as a `tombstone` component in
// the frame's bundles.
//
// `relay` is the other half no client could work out: a peer's `sync: peers`
// values, somebody's cursor, which the server forwards without keeping. They
// land in the local graph like anything else the server sends, so a query
// finds them beside the entity they belong to.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { after, same } from '@yaks/fp'
import { comps, dead } from '@yaks/graph/bundle'
import { transient } from '@yaks/graph/read'
import { replicate } from './mark.ts'
import type { Mine } from './saying.ts'
import type { Frame } from './socket.ts'
import { type Coverage, covers } from './coverage.ts'
import { outbound, pageOnly, stored, syncOf } from './tier.ts'

// A patch that removes an entity's server-owned components, leaving its local
// state alone. The entity is then invisible to every query, which is what "no
// longer in the set" looks like locally.
let bare = (graph: Graph, b: Bundle): Bundle[] => {
  // Already tombstoned, or the page's own: nothing of a server's to remove.
  if (dead(b) || pageOnly(graph.vocab, b)) return []
  let out: Bundle = { entity: { eid: b.entity.eid } }
  for (let [name] of comps(b)) {
    if (outbound(graph.vocab, name)) out[name] = null
  }
  return comps(out).length ? [out] : []
}

// What a frame says, but for the entities this page keeps to itself: a
// page-only row is never changed by a server.
let theirs = (graph: Graph, bundles: Bundle[]) =>
  after(graph.get(bundles.map((b) => b.entity.eid)), (held) => {
    let page = new Set(
      held.filter((b) => pageOnly(graph.vocab, b)).map((b) => b.entity.eid),
    )
    return page.size ? bundles.filter((b) => !page.has(b.entity.eid)) : bundles
  })

// A saved peer snapshot can lag this node's own paced relay. It initializes
// a reader, but cannot move a writer back behind what it is already saying.
let incoming = (graph: Graph, bundles: Bundle[], mine: Mine) =>
  bundles.map((b) => {
    let out = { ...b }
    for (let [name] of comps(b)) {
      if (syncOf(graph.vocab, name) == 'peers' && mine(b.entity.eid, name)) {
        delete out[name]
      }
    }
    return out
  })

/**
 * Take these entities out of the local graph: their server-owned components are
 * dropped, their identity stays. This is what a subscription's `gone` list
 * means.
 */
export let strip = (
  graph: Graph,
  eids: Eid[],
): Bundle[] | Promise<Bundle[]> =>
  after(graph.get(eids), (held) => {
    let out = held.flatMap((b) => bare(graph, b))
    return out.length ? replicate(graph, out) : []
  })

/**
 * One frame from the server, applied: the bundles it carries go in whole and
 * trusted, and the entities it lists as gone have their components removed. A
 * frame with `coverage` is a {@link snapshot} within it, so what the answer
 * covers and no longer carries is cleared. Riders need a Replica to own them.
 * A refused subscription changes nothing in the graph — it is reported, not
 * applied. `mine` is what this node is saying itself, as {@link hear} takes it.
 */
export let land = (
  graph: Graph,
  frame: Frame,
  mine: Mine = none,
): Bundle[] | Promise<Bundle[]> => {
  if (frame.refused) return []
  if (frame.peerCoverage || frame.peers || frame.peerGone) {
    throw new Error('rider delivery requires a working-set replica')
  }
  const live = transient(graph)
  let bundles = frame.bundles ?? [], coverage = frame.coverage
  let gone = frame.gone ?? []
  live.forget([...gone, ...frame.transientReset ?? []])
  return after(
    !bundles.length
      ? []
      : coverage
      ? snapshot(graph, bundles, { coverage, mine })
      : after(
        theirs(graph, incoming(graph, bundles, mine)),
        (rows) => replicate(graph, rows),
      ),
    (applied) => {
      for (const update of frame.transient ?? []) live.receive(update)
      return after(
        gone.length ? strip(graph, gone) : [],
        (out) =>
          after(
            hear(graph, frame, mine),
            (heard) => [...applied, ...out, ...heard],
          ),
      )
    },
  )
}

// Saying nothing: a graph whose sync is not relaying anything of its own.
let none: Mine = () => false

/**
 * The relayed values a frame carries, applied: each peer's `sync: peers`
 * components, and nothing else, as the patches they were sent as. A reset
 * frame is the whole set as it now stands, relay included, so a peer value
 * this copy still holds for one of its members and the frame does not repeat
 * went away while this connection was not listening, and is cleared. What
 * this node is saying itself (`mine`) is the exception: a connection is never
 * told its own values, so the frame leaving them out says nothing about them.
 */
export let hear = (
  graph: Graph,
  frame: Frame,
  mine: Mine = none,
): Bundle[] | Promise<Bundle[]> => {
  let peer = (name: string) => syncOf(graph.vocab, name) == 'peers'
  let said: Bundle[] = []
  let seen = new Map<Eid, Set<string>>()
  for (let b of frame.bundles ?? []) {
    for (let [name, patch] of comps(b)) {
      if (peer(name) && stored(graph.vocab, name) && patch != null) {
        let names = seen.get(b.entity.eid) ?? new Set<string>()
        names.add(name)
        seen.set(b.entity.eid, names)
      }
    }
  }
  for (let b of frame.relay ?? []) {
    let out: Bundle = { entity: { eid: b.entity.eid } }
    for (let [name, patch] of comps(b)) {
      if (!peer(name)) continue
      out[name] = patch
      let names = seen.get(b.entity.eid) ?? new Set<string>()
      names.add(name)
      seen.set(b.entity.eid, names)
    }
    if (comps(out).length) said.push(out)
  }
  let landed = () =>
    said.length
      ? after(theirs(graph, said), (rows) => replicate(graph, rows))
      : []
  if (!frame.reset || !frame.bundles?.length) return landed()
  return after(graph.get(frame.bundles.map((b) => b.entity.eid)), (held) => {
    for (let b of held) {
      if (pageOnly(graph.vocab, b)) continue
      let eid = b.entity.eid
      let out: Bundle = { entity: { eid } }
      for (let [name] of comps(b)) {
        if (!peer(name) || mine(eid, name)) continue
        if (seen.get(eid)?.has(name)) continue
        out[name] = null
      }
      if (comps(out).length) said.push(out)
    }
    return landed()
  })
}

/** Whether a patch would change the row held: an entity field, component or
 * property it sets that does not already read so, or one it clears that is
 * there. A whole answer heard again after a reconnect is mostly rows that did
 * not move, and applying those would redo every reader's work for nothing. */
export let changes = (held: Bundle | undefined, patch: Bundle): boolean => {
  if (!held || dead(held) || dead(patch)) return true
  for (let [key, value] of Object.entries(patch.entity)) {
    if (!same((held.entity as Record<string, unknown>)[key], value)) return true
  }
  for (let [name, comp] of comps(patch)) {
    let was = held[name] as Comp | null | undefined
    if (comp == null ? was != null : was == null) return true
    for (let [prop, value] of Object.entries(comp ?? {})) {
      if (value == null ? was![prop] != null : !same(was![prop], value)) {
        return true
      }
    }
  }
  return false
}

/** Replace the components the server stores with a query's whole rows,
 * including the properties it reports as absent. A raw feed carries patches
 * instead, and must use land(). Local components and unsaved peer components
 * never ride a stored row, so a snapshot never removes them. Saved peer values
 * initialize readers while this node's own live writes remain ahead of them.
 * A row that already reads as its snapshot says is left alone, and is not in
 * what this returns: landing a whole answer again costs a comparison per row,
 * and only what moved is applied. */
export let snapshot = (
  graph: Graph,
  bundles: Bundle[],
  opts: {
    coverage?: Record<Eid, Coverage>
    /** Peer values this node is writing itself, ahead of its saved snapshot. */
    mine?: Mine
    /** Lets another owner of a property keep it when this snapshot omits it. */
    preserve?: (eid: Eid, name: string, prop?: string) => boolean
  } = {},
): Bundle[] | Promise<Bundle[]> =>
  after(
    graph.get(bundles.map((b) => b.entity.eid)),
    (held) => {
      let previous = new Map(held.map((b) => [b.entity.eid, b]))
      let mine = opts.mine ?? none
      let patches = incoming(graph, bundles, mine).filter((b) =>
        !pageOnly(graph.vocab, previous.get(b.entity.eid))
      ).map((b) => {
        if (dead(b)) return b
        let out: Bundle = { entity: b.entity }
        let scope = opts.coverage?.[b.entity.eid] ?? true
        let keep = (name: string, prop?: string) =>
          opts.preserve?.(b.entity.eid, name, prop) ?? false
        for (let [name, comp] of comps(previous.get(b.entity.eid) ?? out)) {
          if (!stored(graph.vocab, name)) continue
          if (
            syncOf(graph.vocab, name) == 'peers' && mine(b.entity.eid, name)
          ) continue
          if (!covers(scope, name)) continue
          if (
            b[name] == null && (scope === true || scope[name] === true) &&
            !keep(name)
          ) {
            out[name] = null
          } else {
            let cut = Object.fromEntries(
              Object.keys(comp ?? {}).filter((key) =>
                covers(scope, name, key) && !keep(name, key)
              ).map((key) => [key, null]),
            )
            if (Object.keys(cut).length) out[name] = cut
          }
        }
        for (let [name, comp] of comps(b)) {
          if (!stored(graph.vocab, name) || !covers(scope, name)) continue
          out[name] = comp == null ? null : {
            ...(out[name] as Comp ?? {}),
            ...Object.fromEntries(
              Object.entries(comp).filter(([key]) => covers(scope, name, key)),
            ),
          }
        }
        return out
      }).filter((patch) => changes(previous.get(patch.entity.eid), patch))
      return patches.length ? replicate(graph, patches) : []
    },
  )
