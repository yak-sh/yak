// What one committed list of bundles sends to the server. A client graph holds
// three kinds of state at once — what the server owns, what this browser owns,
// and what only this render owns — and being able to write all three in one
// `apply()` is the whole point of running the graph in a page. Each component
// declares which kind it is, using the two core vocabulary keywords (@yaks/vocab
// lifetime.ts):
//
//   sync: "server"  (the default) the server owns it and fans it out
//   sync: "peers"   the server relays it to subscribers without owning it
//   sync: "none"    it stays on this node
//
//   durable: "forever"     (the default) storage — the server's, or the vault
//   durable: "connection"  memory, for as long as this connection lives
//   durable: "5s"          the same, plus a timer
//
// A component that declares neither is sent to the server and kept forever,
// because the common case is data the server owns.
//
// What is sent outward is narrower than what was written locally: only
// components that leave this node, only the properties a client is allowed to
// write (a stamped property is the server's to write), and only the bundles the
// caller actually passed in — the entities a cascade deleted and the
// provenance the stamping phase wrote are the local graph's own conclusions,
// and the server will reach the same ones from the same patch.

import type { Bundle, Comp, Eid } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { parse } from '@yaks/query/core'
import {
  durableOf,
  saveOf,
  type Sync,
  syncOf,
  type Vocab,
  type VocabDoc,
} from '@yaks/vocab'
import { asked, before, ruled } from './mark.ts'

export { durableOf, type Sync, syncOf }

/** The `local{}` mark, declared: an entity wearing it is page-only, whatever
 * else it wears. A page's graph loads it beside its vocabulary
 * (@yaks/client); a server never needs it, since it is never told of one. */
export let localWords: VocabDoc = {
  $defs: {
    local: {
      component: true,
      type: 'object',
      sync: 'none',
      journal: false,
      properties: {},
      description:
        "this entity is the page's own: nothing on it is sent to a server or peers, whatever components it wears, and no server frame changes it",
    },
  },
}

/**
 * Whether a row is page-only: it wears the `local` mark, so every component on
 * it stays on this node, however that component syncs on other entities. A
 * vocabulary's own synced `local` is an ordinary component and marks nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * import { localWords, outward, pageOnly } from '@yaks/sync'
 * let v = loadVocab([localWords, { $defs: {
 *   seen: { component: true, properties: { x: { type: 'number' } } },
 * } }])
 * let spot = { entity: { eid: 's' }, local: {}, seen: { x: 1 } }
 * equal(pageOnly(v, spot), true)
 * equal(outward([{ ...spot, $sent: { before: null } }], v), [])
 * ```
 */
export let pageOnly = (vocab: Vocab, b: Bundle | null | undefined): boolean =>
  b?.local != null && syncOf(vocab, 'local') == 'none'

/** The page-only entities a list of writes names: those it gives the mark, and
 * those that wore it before the write. */
export let pageOnlyIn = (bundles: Bundle[], vocab: Vocab): Set<Eid> =>
  new Set(
    bundles.flatMap((b) =>
      pageOnly(vocab, b) || pageOnly(vocab, before(b)) ? [b.entity.eid] : []
    ),
  )

/**
 * Whether a query asks for page-only rows, `.local`, which this node alone can
 * answer: no server is asked it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { asksPage } from '@yaks/sync'
 * equal(asksPage('.seen&.local'), true)
 * equal(asksPage('.seen&!local'), false)
 * ```
 */
export let asksPage = (query: string): boolean => {
  if (!query.includes('local')) return false
  try {
    return parse(query).clauses.some((c) =>
      c.kind == 'pred' && c.op == '!' && c.path.join('.') == 'local'
    )
  } catch {
    return false // whoever answers the query refuses one it cannot read
  }
}

/** Whether a component's writes leave this node at all — a `sync: none`
 * component is never sent anywhere. */
export let outbound = (vocab: Vocab, comp: string): boolean =>
  syncOf(vocab, comp) != 'none'

/** Whether the server keeps a component, so a row it answers is the whole
 * truth about its saved value. Peer components with a save query also ride
 * stored snapshots; their live values still arrive through the relay. */
export let stored = (vocab: Vocab, comp: string): boolean =>
  syncOf(vocab, comp) == 'server' || saveOf(vocab, comp) != null

/**
 * Where a component's state has to be kept on this node, for the components no
 * server will ever send back: the vault when it is durable forever (it
 * survives a reload), process memory otherwise (it goes with the tab, or with
 * its timer). A component that is sent to the server is neither, because the
 * server is what sends it back.
 */
export let local = (vocab: Vocab, comp: string): 'vault' | 'memory' | null =>
  outbound(vocab, comp)
    ? null
    : durableOf(vocab, comp) == 'forever'
    ? 'vault'
    : 'memory'

// The properties of one patch a client is allowed to write. A stamped property
// is the server's to write (it writes its own `created`), and a computed one
// has no value to send — `writable` is exactly those two excluded.
let writable = (vocab: Vocab, name: string, patch: Comp): Comp => {
  let allowed = new Set(vocab.comp(name)?.writable ?? [])
  return Object.fromEntries(
    Object.entries(patch).filter(([c]) => allowed.has(c)),
  )
}

// A component that holds nothing but the stamps this node's graph wrote: the
// server writes its own, so there is nothing in it for a server to keep.
let stampsOnly = (vocab: Vocab, name: string, held: Comp | null) =>
  !!held && Object.keys(held).length > 0 &&
  !Object.keys(writable(vocab, name, held)).length

/**
 * Whether a row is this node's own: it holds a component that stays here, and
 * nothing a server keeps besides the stamps this graph wrote on it. No server
 * ever answers for such a row, so a watch that waits for the server's answer
 * would never show it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * import { stays } from '@yaks/sync'
 * let open = { type: 'boolean' }
 * let v = loadVocab({ $defs: {
 *   doc: { component: true, properties: { title: { type: 'string' } } },
 *   Panel: { component: true, sync: 'none', properties: { open } },
 * } })
 * equal(stays(v, { entity: { eid: 'm' }, Panel: { open: true } }), true)
 * equal(stays(v, { entity: { eid: 'm' }, Panel: {}, doc: {} }), false)
 * ```
 */
export let stays = (vocab: Vocab, b: Bundle): boolean => {
  if (pageOnly(vocab, b)) return true
  let held = comps(b)
  return held.some(([name]) => !outbound(vocab, name)) &&
    held.every(([name, c]) =>
      !outbound(vocab, name) || stampsOnly(vocab, name, c)
    )
}

// One committed list of bundles, reduced to the components with one given
// `sync` value: the bundles the caller passed in, carrying the properties a
// client is allowed to write. A bundle with nothing left in it is dropped.
let leaving = (
  bundles: Bundle[],
  vocab: Vocab,
  sync: Sync,
  marks: boolean,
): Bundle[] => {
  let page = pageOnlyIn(bundles, vocab)
  return bundles.flatMap((b) => {
    if (!asked(b) || page.has(b.entity.eid)) return []
    let out: Bundle = { entity: { eid: b.entity.eid } }
    if (marks && b.$was) out.$was = b.$was
    if (marks && dead(b)) out.$delete = true
    for (let [name, patch] of comps(b)) {
      if (syncOf(vocab, name) != sync) continue
      if (patch == null) {
        out[name] = null // dropping a component needs no properties
        continue
      }
      let keep = writable(vocab, name, patch)
      // A patch of nothing but stamped properties has nothing to send.
      if (Object.keys(patch).length && !Object.keys(keep).length) continue
      out[name] = keep
    }
    return comps(out).length || out.$delete ? [out] : []
  })
}

/**
 * One committed list of bundles, reduced to what the server should be told —
 * the `sync: server` components, the ones it owns and stores. A write that is
 * entirely local returns an empty list and nothing is posted at all.
 *
 * The `$was` precondition is sent with it, so the check the local graph just
 * made is made again against the server's copy; the identity is sent as the
 * `eid` alone, because `num` belongs to whoever is storing it.
 */
export let outward = (bundles: Bundle[], vocab: Vocab): Bundle[] =>
  leaving(bundles, vocab, 'server', true)

/**
 * One committed list of bundles, reduced to what the peers should be told —
 * the `sync: peers` components, which the server relays and saves only when
 * they declare a save query.
 *
 * These are sent over the WebSocket, not to `POST /apply`. Their lifetime is
 * that socket's: `durable: connection` means the server clears them when the
 * connection closes, so the connection the value arrived on has to be the one
 * holding it. A second reason is traffic — a caret or a cursor moves faster
 * than a POST should. The server admits saved values as the socket's vouched
 * writer; the page sends no extra request or provenance claim.
 */
export let relayed = (bundles: Bundle[], vocab: Vocab): Bundle[] =>
  leaving(bundles, vocab, 'peers', false)

// The patches that put these components of one entity back as `was` held
// them: a component it did not hold is dropped, one the write dropped comes
// back whole, and every property a patch named returns to what it was (or is
// cleared).
let undo = (
  eid: string,
  patches: [string, Comp | null][],
  was: Bundle | null,
): Bundle[] => {
  let out: Bundle = { entity: { eid } }
  for (let [name, patch] of patches) {
    let held = was?.[name] as Comp | undefined
    if (!held) out[name] = null
    else if (patch == null) out[name] = held
    else {
      out[name] = Object.fromEntries(
        Object.keys(patch).map((c) => [c, held[c] ?? null]),
      )
    }
  }
  return comps(out).length ? [out] : []
}

/**
 * The inverse of one committed list of bundles, as far as the server's
 * refusal reaches: what to patch back when it refuses. What the caller sent is
 * restored from the copy {@link before} took of it; its local and relayed
 * values were not in the refused request, so they stay as they are. What the
 * write's rules added is restored whole, since the write they followed from
 * never happened.
 *
 * A DELETE gets no inverse here: a write that deletes is never applied
 * optimistically — it waits for the server (sync.ts), so there is never a
 * tombstone to lift.
 */
export let inverse = (bundles: Bundle[], vocab: Vocab): Bundle[] => {
  let page = pageOnlyIn(bundles, vocab)
  return bundles.flatMap((b) => {
    let was = before(b)
    let wrote = asked(b) ? outward([b], vocab)[0] : b
    if (was === undefined || !wrote || dead(b) || page.has(b.entity.eid)) {
      return []
    }
    return undo(b.entity.eid, comps(wrote), was)
  })
}

/**
 * What the write's rules guessed about the components the server keeps, put
 * back: the server ran the same rules over the whole graph, and its answer
 * replaces the guess, so the guess is undone just before the answer lands. A
 * rule's `sync: none` components are the page's own, and stay.
 */
export let guessed = (bundles: Bundle[], vocab: Vocab): Bundle[] => {
  let page = pageOnlyIn(bundles, vocab)
  return bundles.flatMap((b) => {
    let was = before(b)
    if (!ruled(b) || was === undefined || page.has(b.entity.eid)) return []
    let kept = comps(b).filter(([name]) => stored(vocab, name))
    return undo(b.entity.eid, kept, was)
  })
}
