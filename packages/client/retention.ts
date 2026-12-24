// The working set: which entities this client keeps, and which properties of
// them it can be said to have loaded.
//
// Entity data lives only in the in-memory @yaks/ram store. What this file
// keeps beside it is bookkeeping — ids, the order the server delivered them
// in, and which subscription covers which properties — never a second copy of
// the data. Closing a subscription releases its rows to be evicted later;
// only the server saying an entity is absent forgets it outright.
//
// The same bookkeeping is written to IndexedDB under the server's epoch, so
// that a reopened page can show something before the server answers.
import type { Bundle, Comp, Eid, Graph, Reduced } from '@yaks/graph'
import { after } from '@yaks/fp'
import { comps, dead } from '@yaks/graph/bundle'
import { transient } from '@yaks/graph/read'
import type { Store } from '@yaks/ram'
import {
  type Ask,
  changes,
  type Coverage,
  covers,
  delivered,
  ECHO,
  echoed,
  type Frame,
  hear,
  land,
  outbound,
  pageOnly,
  type Replica,
  snapshot,
  stored,
  type SubscribeOpts,
} from '@yaks/sync'
import type { Watches } from './watch.ts'
import type { Saved } from './vault.ts'
import type { WireVault } from './wire-vault.ts'
import { ANSWER_BYTES, answerCache, type SavedAnswer } from './answers.ts'

/** How many rows no subscription still covers are kept, in memory and on
 * disk, by default. */
export const RETENTION_ROWS = 20_000

/** How many rows a client keeps: the bound asked for, or the default, and
 * refused when it is not a whole number of rows. */
export let retentionLimit = (value?: number): number => {
  let limit = value ?? RETENTION_ROWS
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new Error('invalid retention limit')
  }
  return limit
}

// What an aggregate's frame answers: `.count`, `.tally` or `.distinct`, the
// same shape `/query` answers with (@yaks/graph `Reduced`).
let reducedOf = (f: Frame): Reduced | undefined =>
  f.count != null
    ? { count: f.count }
    : f.tally
    ? { tally: f.tally }
    : f.distinct
    ? { distinct: f.distinct }
    : undefined

/** The client's working set: what is kept, what is loaded, and what can be
 * shown from the previous page load under the same server epoch. */
export type Retained = Replica & {
  /** Whether an open subscription covers this property. False means not
   * loaded, not deleted. A subscription restored from disk that the server
   * has not answered yet covers only the properties actually present in
   * memory. */
  loaded: (eid: Eid, component: string, property?: string) => boolean
  /** how many bytes the retained subscription results take once encoded —
   * a budget separate from the row limit */
  answerBytes: () => number
  /** whether that server subscription's result includes this entity, as a
   * member or as one its projection reaches, or this page's accepted write has
   * not reached that subscription yet */
  includes: (id: string, eid: Eid) => boolean
  /** the subscription's current members, in the order the server delivered
   * them, then the entities its projection reaches, read from memory, each cut
   * to what this subscription covers: the answer `graph.read` gives. Nothing
   * is matched locally and no unrelated pending write is added to it. */
  answer: (id: string) => Bundle[]
  /** whether this subscription's result is known at all: the server has
   * answered it, on this connection or an earlier one, or an answer saved on
   * an earlier visit filled it in. An empty result that is known is empty;
   * one that is not is still loading. */
  known: (id: string) => boolean
  /** an aggregate subscription's last answer (`.count`, `.tally`,
   * `.distinct`), in place of members; undefined until the server has given
   * one, and for a subscription that names members */
  reduced: (id: string) => Reduced | undefined
  /** called when entity data changed, including when a row was evicted from
   * memory. Read the current row from the client: an entity missing here was
   * evicted, which is not proof it was deleted from the graph. */
  onRows: (fn: (eids: Eid[]) => void) => () => void
  /** called when a subscription's membership changed, which can happen
   * without any entity's data changing */
  onMembership: (fn: (id: string) => void) => () => void
  /** stop loading from disk and writing to it — called when the client
   * closes */
  close: () => void
  /** mark these entities as recently used, without changing any query's
   * order */
  touch: (eids: Eid[]) => void
  /** check a server epoch, and restore from disk only a bounded set of rows
   * to show until the server answers */
  epoch: (epoch: string) => Promise<void>
  /** wait for the queued disk writes to finish */
  idle: () => Promise<void>
  /** how many entities no subscription covers are held; rows a subscription
   * covers, and rows with a pending write, do not count against the limit */
  size: () => number
}

/** Build the working set around a client's existing graph, store and
 * watches. */
export let retention = (
  graph: Graph,
  store: Store,
  watches: Watches,
  opts: {
    limit?: number
    retainUnownedProps?: boolean
    answerBytes?: number
    vault?: WireVault
    localOnly?: boolean
    report?: (error: unknown) => void
    /** how a disk flush is deferred (default: `setTimeout`) */
    timer?: (fn: () => void, ms: number) => void
  } = {},
): Retained => {
  let limit = retentionLimit(opts.limit)
  let answerLimit = opts.answerBytes ?? ANSWER_BYTES
  let answers = answerCache(answerLimit)
  type Sub = {
    query: Ask
    members: Map<Eid, Coverage>
    peers: Map<Eid, Coverage>
    prime: boolean
    key?: string
    confirmed: boolean
    /** filled from an answer saved on an earlier visit */
    restored?: boolean
    reduced?: Reduced
  }
  let subscriptions = new Map<
    string,
    Sub
  >()
  let rowListeners = new Set<(eids: Eid[]) => void>()
  let changedRows = (eids: Eid[]) => {
    for (let fn of rowListeners) fn(eids)
  }
  let listeners = new Set<(id: string) => void>()
  let notify = (id: string) => {
    for (let fn of listeners) fn(id)
  }
  let owners = new Map<Eid, Set<string>>()
  let pins = new Map<Eid, number>()
  // The rows a pin held back from each subscription's answer. When the pin
  // lets go, the write's answer or its revert is what is shown, and a
  // subscription that heard something else is asked again.
  let heldBack = new Map<Eid, Map<string, Bundle>>()
  let unpinned = (id: string, rows: Bundle[]) =>
    rows.filter((b) => {
      let eid = b.entity.eid
      if (!pins.has(eid)) return true
      let heard = heldBack.get(eid) ?? new Map<string, Bundle>()
      heard.set(id, b)
      heldBack.set(eid, heard)
      return false
    })
  // An HTTP write can be accepted before its socket subscription hears it.
  // Keep only the local matches of that accepted write until each matching
  // subscription answers, so a row does not blink out between transports.
  let accepted = new Map<string, Set<Eid>>()
  let awaiting = new Map<Eid, number>()
  let releaseAccepted = (id: string, eids: Iterable<Eid>) => {
    let held = accepted.get(id)
    if (!held) return
    for (let eid of eids) {
      if (!held.delete(eid)) continue
      let n = awaiting.get(eid)! - 1
      if (n) awaiting.set(eid, n)
      else awaiting.delete(eid)
    }
    if (!held.size) accepted.delete(id)
  }
  let known = new Set<Eid>()
  let inactive = new Set<Eid>() // insertion order = least recently used first
  let invalid = new Set<Eid>() // gone, but a pending write still needs it
  let closed = false
  let current: string | undefined
  let generation = 0
  let frames = 0
  let loading: Set<Eid> | undefined
  let queued = Promise.resolve()
  let report = opts.report ??
    ((error) => console.warn('@yaks/client retention', error))
  let enqueue = (fn: () => Promise<void>) => {
    queued = queued.then(fn).catch(report)
  }
  let held = (eid: Eid) => store.tx((tx) => tx.get([eid]))[0]
  let protectedByOwner = (eid: Eid) => !!owners.get(eid)?.size
  let protectedRow = (eid: Eid) =>
    protectedByOwner(eid) || pins.has(eid) || awaiting.has(eid)
  let payloads = (sub: Sub) =>
    new Set([...sub.members.keys(), ...sub.peers.keys()])
  // A row holds what every subscription loaded of it; an answer shows only
  // what its own delivery covered, for a member and for an entity its
  // projection reaches alike. A cut component is kept by the component it came
  // from, so one that has not changed is the same value in the next answer.
  let cuts = new WeakMap<Comp, Map<string, Comp>>()
  let cutTo = (comp: Comp, props: string[]): Comp => {
    let made = cuts.get(comp)
    if (!made) cuts.set(comp, made = new Map())
    let key = JSON.stringify(props)
    let cut = made.get(key)
    if (!cut) {
      cut = Object.fromEntries(
        props.filter((p) => comp[p] != null).map((p) => [p, comp[p]]),
      )
      made.set(key, cut)
    }
    return cut
  }
  let shown = (sub: Sub, b: Bundle): Bundle => {
    let scopes: Coverage[] = []
    for (let role of [sub.members, sub.peers]) {
      let scope = role.get(b.entity.eid)
      if (scope !== undefined) scopes.push(scope)
    }
    if (scopes.includes(true)) return b
    let out: Bundle = { entity: b.entity }
    for (let [name, comp] of comps(b)) {
      let asked = scopes.flatMap((scope) =>
        scope !== true && Object.hasOwn(scope, name) ? [scope[name]] : []
      )
      if (!comp || !asked.length) continue
      if (asked.includes(true)) {
        out[name] = comp
        continue
      }
      let props = [...new Set(asked.flatMap((p) => p === true ? [] : p))]
      let cut = cutTo(comp, props)
      // Asked for its presence alone, a component is there with nothing in it.
      if (!props.length || Object.keys(cut).length) out[name] = cut
    }
    return out
  }
  let covered = (
    eid: Eid,
    name: string,
    prop?: string,
    except?: Map<Eid, Coverage>,
  ) => {
    for (let id of owners.get(eid) ?? []) {
      let sub = subscriptions.get(id)!
      for (let role of [sub.members, sub.peers]) {
        let scope = role.get(eid)
        if (
          role !== except && scope !== undefined && covers(scope, name, prop)
        ) return true
      }
    }
    return false
  }
  // Disk writes are coalesced: a burst of frames becomes one IndexedDB
  // transaction per tick instead of one per frame, so a busy socket never
  // holds the object store locked against the other tabs. idle() flushes
  // first, so nothing waits on the timer.
  let timer = opts.timer ?? ((fn, ms) => setTimeout(fn, ms))
  let staged = () => ({
    epoch: undefined as string | undefined,
    saved: new Map<Eid, Saved>(),
    gone: new Set<Eid>(),
    answers: false,
  })
  let pending = staged()
  let armed = false
  let flush = () => {
    let { epoch, saved, gone, answers: dirty } = pending
    pending = staged()
    if (!epoch || !opts.vault) return
    let rows = [...saved.values()]
    let eids = [...gone]
    enqueue(async () => {
      if (rows.length) await opts.vault!.save(epoch, rows, limit)
      if (eids.length) await opts.vault!.drop(epoch, eids)
      if (dirty && opts.vault!.saveAnswers && current === epoch) {
        await opts.vault!.saveAnswers(epoch, answers.values(), answerLimit)
      }
    })
  }
  let stage = (epoch: string) => {
    if (pending.epoch !== undefined && pending.epoch !== epoch) flush()
    pending.epoch = epoch
    if (armed) return
    armed = true
    timer(() => {
      armed = false
      flush()
    }, 50)
  }
  let remember = (sub: Sub) => {
    if (!sub.key || !sub.confirmed) return
    answers.put({
      key: sub.key,
      members: [...sub.members],
      peers: [...sub.peers],
    })
    stageAnswers()
  }
  let stageAnswers = () => {
    if (!current || !opts.vault?.saveAnswers) return
    stage(current)
    pending.answers = true
  }
  // A saved answer vouches for each entity as the server delivered it. Once
  // memory unloads part of that delivery, the answer can no longer restore
  // the entity: a reopened watch would show a row without what its query
  // matched on (a `.face` answer with no `face`). It waits for the server.
  let unvouch = (lost: Map<Eid, [string, string?][]>) => {
    let kept = (entries: [Eid, Coverage][]) =>
      entries.filter(([eid, scope]) =>
        !lost.get(eid)?.some(([name, prop]) => covers(scope, name, prop))
      )
    let changed = false
    for (let answer of answers.values()) {
      let members = kept(answer.members)
      let peers = kept(answer.peers)
      if (
        members.length == answer.members.length &&
        peers.length == answer.peers.length
      ) continue
      answers.put({ ...answer, members, peers })
      changed = true
    }
    if (changed) stageAnswers()
  }
  // Memberships restored from disk are there so the page has something to
  // show, not evidence that any property is current. They are intersected with
  // what is in memory; the server's query is never re-run locally, and an
  // evicted property is never reported as loaded.
  let floor = (entries: SavedAnswer['members']) =>
    new Map(entries.flatMap(([eid, scope]) => {
      let row = held(eid)
      return known.has(eid) && row && !dead(row)
        ? [
          [
            eid,
            Object.fromEntries(
              comps(row).filter(([name]) => covers(scope, name)).map((
                [name, comp],
              ) => [
                name,
                Object.keys(comp ?? {}).filter((p) => covers(scope, name, p)),
              ]),
            ),
          ] as [Eid, Coverage],
        ]
        : []
    }))
  let touch = (eids: Eid[]) => {
    for (let eid of eids) if (inactive.delete(eid)) inactive.add(eid)
  }
  let diskDrop = (eids: Eid[]) => {
    if (!current || !opts.vault) return
    stage(current)
    for (let eid of eids) {
      pending.saved.delete(eid)
      pending.gone.add(eid)
    }
  }
  // Eviction from memory only: it writes no tombstone, cascades to nothing,
  // POSTs nothing to the server, and deletes nothing from this browser's own
  // vault. The watches are notified, and they see the row is gone from
  // memory.
  let forget = (eids: Eid[], stale = false) => {
    let changed: Eid[] = []
    let dropped: Eid[] = []
    for (let eid of eids) {
      if (stale && !protectedByOwner(eid)) dropped.push(eid)
      if (protectedRow(eid)) {
        if (stale && !protectedByOwner(eid)) invalid.add(eid)
        continue
      }
      invalid.delete(eid)
      inactive.delete(eid)
      known.delete(eid)
      transient(graph).forget([eid])
      let row = held(eid)
      // A page-only row is no server's copy: it is never unloaded.
      if (!row || dead(row) || pageOnly(graph.vocab, row)) continue
      let patch: Bundle = { entity: row.entity }
      for (let [name] of comps(row)) {
        if (outbound(graph.vocab, name)) patch[name] = null
      }
      store.tx((tx) => {
        tx.patch([patch])
        let rest = tx.get([eid])[0]
        if (rest && !comps(rest).length) tx.evict([eid])
      })
      changed.push(eid)
    }
    if (dropped.length) diskDrop(dropped)
    if (changed.length) {
      changedRows(changed)
      void watches.invalidate(changed)
    }
  }
  let sweep = () => {
    while (inactive.size > limit) forget([inactive.values().next().value!])
  }
  let retain = (eid: Eid) => {
    if (!known.has(eid) || protectedRow(eid)) return
    inactive.delete(eid)
    inactive.add(eid)
  }
  let own = (id: string, eid: Eid) => {
    let set = owners.get(eid) ?? new Set<string>()
    set.add(id)
    owners.set(eid, set)
    inactive.delete(eid)
    invalid.delete(eid)
  }
  let disown = (id: string, eid: Eid) => {
    let set = owners.get(eid)
    set?.delete(id)
    if (!set?.size) owners.delete(eid)
  }
  // Giving up membership of one subscription can unload properties while
  // another subscription still holds the row. This is memory maintenance,
  // never a deletion from the graph and never a write to the server.
  let trim = (eids: Eid[]) => {
    // Some applications render a one-off field beside a standing query that
    // projects only a few properties. Keep that value in the same row rather
    // than in a second cache or under a permanent owner. loaded() still
    // consults open subscriptions only; snapshot() still clears a property a
    // covering subscription omitted; and ordinary row eviction bounds this
    // too.
    if (opts.retainUnownedProps) return
    let lost = new Map<Eid, [string, string?][]>()
    for (let eid of eids) {
      if (!protectedByOwner(eid) || pins.has(eid) || awaiting.has(eid)) {
        continue
      }
      let b = held(eid)
      if (!b || dead(b) || pageOnly(graph.vocab, b)) continue
      let cuts: Bundle = { entity: b.entity }
      let rest: Bundle = { entity: b.entity }
      let gone: [string, string?][] = []
      for (let [name, comp] of comps(b)) {
        // A relayed value is no subscription's field: it rides with the
        // member it belongs to, and leaves when the member does.
        if (!stored(graph.vocab, name)) continue
        if (!covered(eid, name)) {
          cuts[name] = null
          gone.push([name])
          continue
        }
        let props = Object.keys(comp ?? {})
        let kept = props.filter((p) => covered(eid, name, p))
        if (kept.length !== props.length) {
          cuts[name] = null
          rest[name] = Object.fromEntries(kept.map((p) => [p, comp![p]]))
          for (let p of props) if (!kept.includes(p)) gone.push([name, p])
        }
      }
      if (!gone.length) continue
      store.tx((tx) => tx.patch([cuts, rest]))
      lost.set(eid, gone)
    }
    let changed = [...lost.keys()]
    if (changed.length) {
      unvouch(lost)
      save(changed)
      changedRows(changed)
      void watches.invalidate(changed)
    }
  }
  let unsubscribe = (id: string) => {
    releaseAccepted(id, accepted.get(id) ?? [])
    let sub = subscriptions.get(id)
    subscriptions.delete(id)
    let eids = sub ? [...payloads(sub)] : []
    for (let eid of eids) {
      disown(id, eid)
      retain(eid)
    }
    trim(eids)
    sweep()
  }
  let save = (eids: Eid[]) => {
    if (!current || !opts.vault) return
    stage(current)
    for (let eid of eids) {
      let b = held(eid)
      let cached = b && !dead(b) && !pageOnly(graph.vocab, b)
      let wire = cached
        ? Object.fromEntries(
          // What the server keeps: a relayed value lives as long as a
          // connection, so it is never written to disk.
          comps(b!).filter(([name]) => stored(graph.vocab, name)),
        )
        : {}
      if (cached && (Object.keys(wire).length || known.has(eid))) {
        pending.gone.delete(eid)
        pending.saved.set(eid, {
          eid,
          num: b!.entity.num,
          prefix: b!.entity.prefix,
          comps: wire as Saved['comps'],
        })
      } else {
        pending.saved.delete(eid)
        pending.gone.add(eid)
      }
    }
  }
  graph.use({
    name: '@yaks/client/retention',
    // What lands from the server arrives marked as an echo (@yaks/sync), and
    // this cache is what lands it, whether or not a sync plugin is registered.
    requests: [ECHO],
    hooks: {
      effect: (bundles) => {
        if (closed) return bundles
        let eids = [...new Set(bundles.map((b) => b.entity.eid))]
        changedRows(eids)
        if (opts.localOnly && !bundles.some(echoed)) return bundles
        for (let eid of eids) {
          loading?.add(eid)
          let row = held(eid) ?? { entity: { eid } }
          let components = comps(row)
          if (pageOnly(graph.vocab, row)) {
            known.delete(eid)
            inactive.delete(eid)
          } else if (
            !components.length ||
            components.some(([name]) => outbound(graph.vocab, name))
          ) known.add(eid)
          retain(eid)
        }
        save(eids)
        // @yaks/sync's effect hook pins the rows a local write touched,
        // during the same commit.
        queueMicrotask(sweep)
        return bundles
      },
    },
  })
  return {
    touch,
    loaded: (eid, name, prop) => !!held(eid) && covered(eid, name, prop),
    answerBytes: answers.bytes,
    close: () => {
      closed = true
      generation++
      loading = undefined
      listeners.clear()
      rowListeners.clear()
    },
    answer: (id) => {
      let sub = subscriptions.get(id)
      if (!sub) return []
      return transient(graph).project(
        store.tx((tx) => tx.get([...payloads(sub)])).filter((b) => !dead(b)),
      ).map((b) => shown(sub, b))
    },
    reduced: (id) => subscriptions.get(id)?.reduced,
    known: (id) => {
      let sub = subscriptions.get(id)
      return !!sub && (sub.confirmed || !!sub.restored)
    },
    onRows: (fn) => {
      rowListeners.add(fn)
      return () => {
        rowListeners.delete(fn)
      }
    },
    includes: (id, eid) =>
      !!subscriptions.get(id)?.members.has(eid) ||
      !!subscriptions.get(id)?.peers.has(eid) || pins.has(eid) ||
      !!accepted.get(id)?.has(eid),
    onMembership: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    unsubscribe,
    subscribe: (id, query, subOpts: SubscribeOpts = {}) => {
      // Pointing the same subscription id at a new query must not drop the
      // rows it already held before the new ones are pinned.
      let old = subscriptions.get(id)
      let prime = subOpts.prime !== false
      let cached = subOpts.answerKey
        ? answers.get(subOpts.answerKey)
        : undefined
      let members = cached ? floor(cached.members) : new Map<Eid, Coverage>(
        query === true || !prime
          ? []
          : store.read(query).map((b) => [b.entity.eid, delivered(b)]),
      )
      let peers = cached ? floor(cached.peers) : new Map<Eid, Coverage>()
      let sub: Sub = {
        query,
        members,
        peers,
        prime,
        key: subOpts.answerKey,
        confirmed: false,
        restored: !!cached,
      }
      subscriptions.set(id, sub)
      let next = payloads(sub)
      for (let eid of next) own(id, eid)
      for (let eid of old ? payloads(old) : []) {
        if (!next.has(eid)) {
          disown(id, eid)
          retain(eid)
        }
      }
      trim(old ? [...payloads(old)] : [])
      sweep()
    },
    land: (frame, mine) => {
      let sub = subscriptions.get(frame.id)
      if (!sub) return []
      if (frame.refused) {
        releaseAccepted(frame.id, accepted.get(frame.id) ?? [])
        notify(frame.id)
        return []
      }
      if (
        sub.query === true &&
        (frame.coverage || frame.peerCoverage || frame.peers || frame.peerGone)
      ) {
        throw new Error(
          'coverage/rider delivery is a query snapshot, not a raw feed',
        )
      }
      frames++ // even an empty authoritative answer defeats late disk data
      transient(graph).forget(frame.transientReset ?? [])
      let bundles = frame.bundles ?? []
      let peers = frame.peers ?? []
      // A frame carrying only changed entities must not re-pin and re-trim
      // every row of a large result.
      let affected = new Set([
        ...bundles.map((b) => b.entity.eid),
        ...peers.map((b) => b.entity.eid),
        ...frame.gone ?? [],
        ...frame.peerGone ?? [],
        ...frame.reset ? payloads(sub) : [],
      ])
      releaseAccepted(
        frame.id,
        frame.reset ? accepted.get(frame.id) ?? [] : affected,
      )
      let owns = (eid: Eid) => sub.members.has(eid) || sub.peers.has(eid)
      let before = new Set([...affected].filter(owns))
      let changed = !!frame.reset || !sub.confirmed
      // An aggregate answers whole every time, in place of members.
      let reduced = reducedOf(frame)
      if (reduced) sub.reduced = reduced
      if (frame.reset) {
        sub.members.clear()
        sub.peers.clear()
      }
      let add = (role: Map<Eid, Coverage>, eid: Eid, scope: Coverage) => {
        let was = role.get(eid)
        if (was !== scope && JSON.stringify(was) !== JSON.stringify(scope)) {
          changed = true
        }
        role.set(eid, scope)
      }
      for (let b of bundles) {
        add(sub.members, b.entity.eid, frame.coverage?.[b.entity.eid] ?? true)
      }
      for (let b of peers) {
        add(
          sub.peers,
          b.entity.eid,
          frame.peerCoverage?.[b.entity.eid] ?? delivered(b),
        )
      }
      for (let eid of frame.gone ?? []) {
        if (sub.members.delete(eid)) changed = true
      }
      for (let eid of frame.peerGone ?? []) {
        if (sub.peers.delete(eid)) changed = true
      }
      for (let eid of affected) {
        if (owns(eid)) {
          known.add(eid)
          own(frame.id, eid)
        }
      }
      let gone = [...before].filter((eid) => !owns(eid))
      for (let eid of gone) disown(frame.id, eid)
      forget(gone, true)
      // An unacknowledged local write wins over what a subscription
      // delivers. The response to the POST reconciles it; a subscription
      // result must not roll it back in the meantime.
      let receive = (rows: Bundle[], role: Map<Eid, Coverage>) =>
        snapshot(
          graph,
          unpinned(frame.id, rows.filter((b) => role.has(b.entity.eid))),
          {
            mine,
            coverage: Object.fromEntries(
              rows.map((b) => [b.entity.eid, role.get(b.entity.eid)!]),
            ),
            preserve: (eid, name, prop) => covered(eid, name, prop, role),
          },
        )
      return after(
        sub.query === true
          ? land(graph, {
            ...frame,
            bundles: unpinned(frame.id, bundles),
            gone: [],
          }, mine)
          : after(
            receive(bundles, sub.members),
            (out) =>
              after(receive(peers, sub.peers), (rode) =>
                after(
                  // Relayed values belong to members this set holds; one for
                  // an entity it does not hold would be a row nothing owns.
                  hear(graph, {
                    ...frame,
                    relay: frame.relay?.filter((b) => owns(b.entity.eid)),
                  }, mine),
                  (heard) => [...out, ...rode, ...heard],
                )),
          ),
        (out) => {
          if (sub.query !== true) {
            for (const update of frame.transient ?? []) {
              if (owns(update.entity) && !pins.has(update.entity)) {
                transient(graph).receive(update)
              }
            }
          }
          trim([...affected])
          sub.confirmed = true
          if (changed) remember(sub)
          sweep()
          notify(frame.id)
          return out
        },
      )
    },
    protect: (eids) => {
      eids = [...new Set(eids)]
      for (let eid of eids) {
        pins.set(eid, (pins.get(eid) ?? 0) + 1)
        inactive.delete(eid)
      }
      for (let id of subscriptions.keys()) notify(id)
      let active = true
      return (didAccept = false) => {
        if (!active || closed) return []
        active = false
        let again = new Set<string>()
        for (let eid of eids) {
          for (let [id, b] of heldBack.get(eid) ?? []) {
            if (subscriptions.has(id) && changes(held(eid), b)) again.add(id)
          }
          heldBack.delete(eid)
        }
        if (didAccept) {
          let written = new Set(eids)
          for (let [id, sub] of subscriptions) {
            if (!sub.prime || sub.query === true) continue
            let matches = store.read(sub.query).filter((b) =>
              written.has(b.entity.eid) && !sub.members.has(b.entity.eid)
            )
            if (!matches.length) continue
            let held = accepted.get(id) ?? new Set<Eid>()
            for (let b of matches) {
              let eid = b.entity.eid
              if (held.has(eid)) continue
              held.add(eid)
              awaiting.set(eid, (awaiting.get(eid) ?? 0) + 1)
            }
            accepted.set(id, held)
          }
        }
        for (let eid of eids) {
          let n = pins.get(eid)! - 1
          if (n) pins.set(eid, n)
          else pins.delete(eid)
          if (invalid.has(eid)) forget([eid], true)
          else {
            trim([eid])
            retain(eid)
          }
        }
        sweep()
        for (let id of subscriptions.keys()) notify(id)
        return [...again]
      }
    },
    epoch: async (epoch) => {
      if (closed) throw new Error('client cache is closed')
      if (!epoch) {
        throw new Error('an authoritative nonempty epoch is required')
      }
      let turn = ++generation
      let beforeFrames = frames
      let touched = new Set<Eid>()
      loading = touched
      if (current !== undefined && current !== epoch) {
        for (let [id, eids] of accepted) releaseAccepted(id, eids)
        answers.clear()
        owners.clear()
        for (let sub of subscriptions.values()) {
          sub.members.clear()
          sub.peers.clear()
          sub.confirmed = false
        }
        forget([...known], true)
        for (let id of subscriptions.keys()) notify(id)
      }
      current = epoch
      if (!opts.vault) {
        loading = undefined
        return
      }
      // The epoch check is queued after the writes already pending, and
      // later writes queue behind it. A tab still on the previous epoch is
      // guarded separately, by the vault's own epoch check.
      flush()
      let read = queued.then(async () => {
        let rows = await opts.vault!.load(epoch, limit)
        let saved = await opts.vault!.loadAnswers?.(epoch, answerLimit) ?? []
        return { rows, saved }
      })
      queued = read.then(() => undefined, report)
      let { rows, saved } = await read
      if (generation !== turn) return
      loading = undefined
      if (frames !== beforeFrames) return
      let bundles = rows.filter((r) =>
        !touched.has(r.eid) && !pins.has(r.eid) && !known.has(r.eid)
      )
        .map((r) => ({
          entity: { eid: r.eid, num: r.num, prefix: r.prefix },
          ...r.comps,
        }))
      for (let answer of saved) {
        if (!answers.get(answer.key)) answers.put(answer)
      }
      // A reopened watch owns the rows restored for it before the first
      // frame arrives. Rows that finish loading later must join that same
      // subscription, not create a second one.
      await after(snapshot(graph, bundles), () => {
        for (let [id, sub] of subscriptions) {
          if (sub.confirmed) continue
          let cached = sub.key ? answers.get(sub.key) : undefined
          if (cached) {
            sub.members = floor(cached.members)
            sub.peers = floor(cached.peers)
            sub.restored = true
          } else if (sub.query !== true && sub.prime) {
            for (let b of store.read(sub.query)) {
              sub.members.set(b.entity.eid, delivered(b))
            }
          }
          for (let eid of payloads(sub)) own(id, eid)
          trim([...payloads(sub)])
          notify(id)
        }
        sweep()
      })
    },
    idle: async () => {
      flush()
      await queued
    },
    size: () => inactive.size,
  }
}
