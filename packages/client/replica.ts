// The assembly: one call builds the whole client side.
//
// A graph in a page is four things that always go together — a map to hold the
// entities, a connection to a server, somewhere durable for what the server
// will never send back, and a way for a render to find out that a query's
// result changed. Connecting them is the same twenty lines in every
// application, so this function does it instead.
//
// Everything it builds stays reachable on the object it returns: the graph is
// the graph, and `apply()`, `read()`, plugins and hooks are all still there.
// This package adds no layer over them — `mutate` and `ent` below are two
// lines each, kept because a page calls them constantly and because the
// application this package was extracted from names them that way.

import type {
  ApplyOpts,
  Bundle,
  Eid,
  Graph,
  Plugin,
  ReadOpts,
  Ready,
  StampPolicy,
  Taken,
} from '@yaks/graph'
import { isPromise } from '@yaks/fp'
import { admit, graph } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { own } from '@yaks/graph/declared'
import { substitute } from '@yaks/graph/identity'
import type { Vocab } from '@yaks/vocab'
import { loadVocab, syncOf } from '@yaks/vocab'
import { nameOf } from '@yaks/alias'
import { type Query, ram } from '@yaks/ram'
import {
  asking,
  asksPage,
  type Connect,
  type Fetch,
  localWords,
  outward,
  pageOnly as ownRow,
  pageOnlyIn,
  type Report,
  stays,
  type Sync,
  sync,
  type Timer,
} from '@yaks/sync'
import { keep, type Vault } from './vault.ts'
import { type Retained, retention, retentionLimit } from './retention.ts'
import type { WireVault } from './wire-vault.ts'
import { browserPage, type Page, sayTab } from '@yaks/notify/tab'
import {
  type Make,
  type Watch,
  type Watches,
  watches,
  type WatchOpts,
} from './watch.ts'

/** How a client is put together. Every field has a default; `{}` is a graph
 * in this page alone, connected to no server and storing nothing. */
export type ClientOpts = {
  /** Override durable write storage or its per-app/identity scope. */
  outbox?: import('@yaks/sync').OutboxStore<Bundle[]>
  outboxScope?: string
  /** The host's authenticated transport and first subscription snapshot. */
  transport?: Pick<
    import('@yaks/sync').SyncOpts,
    'request' | 'initial' | 'frame' | 'retryWrites' | 'cancelTimer'
  >
  /** the server's base URL — the origin `/apply`, `/query` and `/ws` are
   * served under. Omit it and the graph is local only: nothing is posted
   * anywhere. */
  url?: string
  /** how bundles are POSTed to `/apply` (default: the global `fetch`) */
  fetch?: Fetch
  /** how the WebSocket is opened (default: the global `WebSocket`); `null`
   * for no socket */
  connect?: Connect | null
  /** how a timer is set — a reconnect, a relayed value's pace (default:
   * `setTimeout`) */
  timer?: Timer
  /** headers added to every `POST /apply` — an `authorization`, say */
  headers?: Record<string, string>
  /** the reconnect delay in ms after a failed attempt, doubling to `most`
   * (default: 250), each drawn between half of it and all of it; a
   * connection that held ten seconds opens again within a second */
  wait?: number
  /** the longest reconnect delay in ms, and how long an outage may go
   * unresumed before it is reported (default: 30_000) */
  most?: number
  /** Local epoch milliseconds for the synced clock (default: monotonic epoch). */
  time?: () => number
  /** where a refusal or a network failure is reported (default: a console
   * warning) */
  report?: Report
  /** where a watch's listener that throws sends its error, with the query it
   * watched (default: `reportError`). One listener's failure neither stops the
   * others nor fails the write that changed their answer. */
  failed?: (error: unknown, query: string) => void
  /** where this browser's own components are stored: a {@link Vault}, or
   * `false` for none. Default: IndexedDB where the browser has it, nothing
   * where it does not. */
  vault?: Vault | false
  /** how many inactive server-synchronized entities to keep (default:
   * 20,000) */
  retention?: number
  /** Keep properties no subscription covers in the same in-memory row, so a
   * render still has something to show. They do not count as loaded; a
   * covering subscription omitting them, a delete, and an epoch change all
   * still reconcile them. Useful for one-off field reads made alongside live
   * queries. */
  retainUnownedProps?: boolean
  /** the byte budget for the retained server membership and coverage
   * metadata, once encoded */
  answerBytes?: number
  /** where server-synchronized rows are stored, separate from this browser's
   * own drafts. Default: `wireIdb()` in a browser. Nothing is read from
   * or written to disk until the server's epoch has been supplied. */
  wireVault?: WireVault | false
  /** the server's epoch for this boot; never an epoch read back from disk
   * without validation */
  epoch?: string
  /** the signal factory every watch's `value` is held in — pass `signal`
   * from `@preact/signals` and a render tracks it (default: a plain
   * object) */
  signal?: Make
  /** how an eid is generated for an entity minted under an alias (default: a
   * random uuid) */
  mint?: () => Eid
  /** how `created` and `updated` are stamped. False leaves provenance entirely
   * to the server while keeping mark stamping. */
  provenance?: StampPolicy | false
  /** the page whose tab is said on the socket, which is where its person is
   * (@yaks/notify/tab): a browser's own by default, or `false` for none */
  page?: Page | false
}

/** A client: the graph, the pieces around it, and the four calls a page
 * makes all day. */
export type Client = {
  /** the vocabulary it uses */
  vocab: Vocab
  /** Add components without replacing this client or its state. Returns false
   * if an existing declaration changes or disappears. */
  extend: (next: Vocab) => boolean
  /** the graph itself — `apply`, `read`, `use`, all of it */
  graph: Graph
  /** the connection to the server, when there is one */
  wire?: Sync
  /** the watches on this graph */
  watches: Watches
  /** the working set: what is retained in memory and on disk, and what is
   * loaded */
  cache: Retained
  /** Check a boot epoch: on a mismatch, discard the server-synchronized state
   * and ask the server for fresh subscription results. This browser's own
   * drafts are never discarded. */
  setEpoch: (epoch: string) => Promise<void>
  /** resolves once this browser's stored components are back in the graph,
   * and once any epoch passed in `opts.epoch` has been restored */
  ready: Promise<void>
  /** watch a query: its result now, and every later one. Identical query
   * strings with identical options share one evaluation and one server
   * subscription. Each handle returned closes independently; the last close
   * drops the subscription. */
  watch: (query: string, opts?: ClientWatchOpts) => Watch
  /** Take a synchronous snapshot of the rows already in this client's graph. */
  readOnce: (query: Query, opts?: ReadOpts) => Bundle[]
  /** Compatibility name for `readOnce`. Use `watch` for live reads. */
  read: (query: Query, opts?: ReadOpts) => Bundle[]
  /** one entity, whole, by id — `undefined` if this client has never held
   * it. A deleted entity comes back with a `tombstone` component. */
  ent: (eid: Eid) => Bundle | undefined
  /** The page-only entities a list of writes names: those it marks
   * `local{}`, and those this page already holds marked. */
  pageOnly: (bundles: Bundle[]) => Set<Eid>
  /** one entity's stored record itself, never a copy (@yaks/ram `peek`): the
   * same object until a write replaces it, so a view made of it can be keyed
   * on it. For values read many times a frame, such as large binary ones;
   * change nothing in it. */
  peek: (eid: Eid) => Bundle | undefined
  /** Show edits locally at once, then resolve with the server-applied bundles
   * after its rules and stamps. Reject with WriteRefused on deliberate refusal
   * or WriteUnknown when acceptance is unknown. Local-only writes stay local.
   * With `optimistic: false`, hold the edits until acceptance too. `key` names
   * a held write: sending it again under the same key after a WriteUnknown is
   * the same write, which the server applies once and answers each time. */
  mutate: (
    bundles: Bundle[],
    opts?: { optimistic?: boolean; key?: string },
  ) => Bundle[] | Promise<Bundle[]>
  /** close the WebSocket and every watch */
  close: () => void
}

/** The options one watch takes, plus the two this package adds. */
export type ClientWatchOpts = WatchOpts & {
  /** open the server's subscription for this query too (default: true when
   * the client has a `url`) */
  remote?: boolean
  /** `'server'` lets the server alone decide membership and order: the query
   * is not parsed or evaluated locally against data that may be incomplete.
   * It requires a remote watch. Entity data stays in memory either way, and a
   * bounded result saved under the same epoch can fill a reopened watch in
   * before it is ready. */
  evaluate?: 'local' | 'server'
}

// An acknowledged write waits for admission; a name also needs its identity
// resolved by the store. Browser-owned components wait for that answer and
// then follow the resolved eid.
let submission = (
  vocab: Vocab,
  bundles: Bundle[],
  held: boolean,
  pages: Client['pageOnly'],
) => {
  if (!held && (!vocab.comp('alias') || !bundles.some(nameOf))) return null
  let page = pages(bundles)
  // The shorthand is consumed by the store's normalize hook. Admission still
  // checks every other field before anything leaves this page.
  admit(bundles.map((b) => nameOf(b) ? { ...b, alias: {} } : b), vocab)
  let sent = bundles.flatMap((b) => {
    if (page.has(b.entity.eid)) return []
    let name = nameOf(b)
    let out = outward([asking(b, null)], vocab)[0]
    return out || name
      ? [{
        ...(out ?? { entity: b.entity, ...(b.$was ? { $was: b.$was } : {}) }),
        ...(name ? { alias: { name } } : {}),
      }]
      : []
  })
  let local = bundles.flatMap((b) => {
    if (page.has(b.entity.eid)) return [b]
    if (dead(b)) return []
    let own = Object.fromEntries(
      comps(b).filter(([name]) => syncOf(vocab, name) != 'server'),
    )
    return Object.keys(own).length ? [{ entity: b.entity, ...own }] : []
  })
  // With nothing to send, the write is the local graph's alone.
  return sent.length ? { sent, local } : null
}

// Every page's vocabulary has the `local{}` mark, whatever it was loaded from.
let marking = (vocab: Vocab): Vocab =>
  vocab.comp('local')
    ? vocab
    : loadVocab([...vocab.docs, localWords], vocab.keywords)

// Which declared rules a page runs. Its own (@yaks/graph `own`) run on every
// batch. Any other rule is the server's, since only the server holds the
// whole graph: the page runs one early only where its author marked it
// `optimistic`, and never on a batch the server sent, which already carries
// what the server's run of it did. A page with no server is the whole graph,
// and runs every rule.
let paged =
  (words: () => Vocab, served: boolean) => (r: Ready, o: ApplyOpts): boolean =>
    !served || own(r, words()) || (!o.replica && !!r.rule.optimistic)

/**
 * Assemble a client graph: a {@link https://jsr.io/@yaks/ram | @yaks/ram}
 * store under a {@link https://jsr.io/@yaks/graph | @yaks/graph}, your plugins
 * on it, {@link https://jsr.io/@yaks/sync | @yaks/sync} to a server if you
 * give it a URL, IndexedDB for this browser's own components, and watches for
 * the render.
 *
 * ```ts ignore
 * import { client } from '@yaks/client'
 * import { mint } from '@yaks/graph'
 * import { loadVocab } from '@yaks/vocab'
 * import { signal } from '@preact/signals-core'
 *
 * let vocab = loadVocab(recipeBox)
 * let box = client(vocab, [], { url: 'https://recipes.example', signal })
 *
 * let dinners = box.watch('.recipe.course=dinner&.recipe.serves>4')
 * box.mutate([{ entity: { eid: mint() }, doc: { title: 'Dal' } }])
 * ```
 *
 * The vocabulary must be the one your server uses, loaded with nothing
 * extra: `sync` and `durable` are core keywords.
 */
export let replica = (
  vocab: Vocab,
  plugins: Plugin[] = [],
  opts: ClientOpts = {},
): Client => {
  // A bound the client could never keep is refused before anything is built.
  retentionLimit(opts.retention)
  vocab = marking(vocab)
  // `adopt`: entity numbers come from the server, not from this map.
  let store = ram(vocab, { adopt: true, number: true })
  let g = graph({
    storage: store,
    vocab,
    plugins,
    mint: opts.mint,
    provenance: opts.provenance,
    runs: paged(() => g.vocab, !!opts.url),
    partial: !!opts.url,
  })
  // @yaks/sync pins locally committed rows before anything renders or the
  // vault's asynchronous write runs.
  let cache: Retained
  let wire = opts.url
    ? sync(g, {
      ...opts.transport,
      url: opts.url,
      outbox: opts.outbox,
      outboxScope: opts.outboxScope,
      fetch: opts.fetch,
      connect: opts.connect,
      timer: opts.timer,
      time: opts.time,
      headers: opts.headers,
      wait: opts.wait,
      most: opts.most,
      report: opts.report,
      get replica() {
        return cache
      },
    })
    : undefined
  let page = wire && (opts.page === undefined ? browserPage() : opts.page)
  let unsay = page ? sayTab(page, wire!.tab) : undefined

  let retryWrites = opts.transport?.retryWrites
  let seen = watches(g, { signal: opts.signal })

  let kept = opts.vault ? keep(g, opts.vault) : null

  cache = retention(g, store, seen, {
    retainUnownedProps: opts.retainUnownedProps,
    limit: opts.retention,
    answerBytes: opts.answerBytes,
    localOnly: !opts.url,
    timer: opts.timer,
    vault: opts.wireVault === false ? undefined : opts.wireVault,
    report: opts.report
      ? (error) => opts.report!({ sent: [], error, reverted: false })
      : undefined,
  })
  let restored = opts.epoch ? cache.epoch(opts.epoch) : Promise.resolve()

  type Shared = {
    watch: Watch
    release: () => void
    holders: number
  }
  let shared = new Map<string, Shared>()
  let handles = new Set<() => void>()
  let closed = false
  let failed = opts.failed ?? ((e: unknown) => reportError(e))

  // Watches are shared by exact query text, deliberately: normalizing quoted
  // text, projection order or relative dates would silently merge two
  // different queries into one.
  let watch = (query: string, o: ClientWatchOpts = {}): Watch => {
    if (closed) throw new Error('client is closed')
    let mine = asksPage(query) && syncOf(g.vocab, 'local') == 'none'
    let remote = !!wire && o.remote !== false && !mine
    let server = o.evaluate === 'server' && !mine
    if (server && !remote) {
      throw new Error('server evaluation requires a remote watch')
    }
    let key = JSON.stringify([query, o.now ?? null, remote, server])
    let entry = shared.get(key)
    if (!entry) {
      let local = server ? undefined : seen.watch(query, o)
      let w = local
      let release = () => local?.close()
      if (remote) {
        let id: string
        try {
          id = wire!.subscribe(query, undefined, {
            prime: !server,
            answerKey: server ? key : undefined,
          })
        } catch (error) {
          local?.close()
          throw error
        }
        let ready = (opts.signal ?? (<T>(value: T) => ({ value })))(
          wire!.ready(id),
        )
        // A local match shows once the server's answer vouches for it, or
        // when it is this page's own row, which no server ever answers for.
        let read = () =>
          server
            ? cache.answer(id)
            : local!.value.filter((b) =>
              cache.includes(id, b.entity.eid) || stays(vocab, b) ||
              // A row cut to what the query names no longer shows its mark.
              ownRow(vocab, store.tx((tx) => tx.get([b.entity.eid]))[0])
            )
        let value = (opts.signal ?? (<T>(value: T) => ({ value })))(read())
        let reduced = (opts.signal ?? (<T>(value: T) => ({ value })))(
          cache.reduced(id),
        )
        let refused = (opts.signal ?? (<T>(value: T) => ({ value })))(
          wire!.refusal(id)?.message,
        )
        let offline = (opts.signal ?? (<T>(value: T) => ({ value })))(
          wire!.offline(),
        )
        let listeners = new Set<(bundles: Bundle[]) => void>()
        let publish = (force = false) => {
          let answered = cache.reduced(id)
          if (answered !== reduced.value) {
            reduced.value = answered
            force = true
          }
          let why = wire!.refusal(id)?.message
          if (why !== refused.value) {
            refused.value = why
            force = true
          }
          let next = read()
          if (
            next.length !== value.value.length ||
            next.some((b, i) => {
              let was = value.value[i]
              // @yaks/ram hands back the same bundle until it changes, and a
              // transient projection copies only the bundle, keeping the
              // references of the components inside it. So compare those, and
              // do not notify listeners because another query pinned a row.
              return b !== was && (!server ||
                Object.keys(b).length !== Object.keys(was).length ||
                Object.keys(b).some((name) => b[name] !== was[name]))
            })
          ) {
            value.value = next
            force = true
          }
          if (force) { for (let fn of listeners) fn(value.value) }
        }
        let stopMembership = cache.onMembership((changed) => {
          if (changed === id) publish()
        })
        let stopLocal = local
          ? local.subscribe(() => publish())
          : cache.onRows((eids) => {
            let touched = new Set(eids)
            if (value.value.some((b) => touched.has(b.entity.eid))) publish()
          })
        let stopReady = wire!.onReady((changed, value) => {
          if (changed !== id) return
          ready.value = value
          publish(true)
        })
        let stopOffline = wire!.onOffline((now) => {
          offline.value = now
          publish(true)
        })
        release = () => {
          stopReady()
          stopOffline()
          stopMembership()
          stopLocal()
          listeners.clear()
          local?.close()
          wire!.unsubscribe(id)
        }
        w = {
          query,
          get value() {
            return value.value
          },
          get ready() {
            return ready.value && (local?.ready ?? true)
          },
          get status() {
            if (refused.value !== undefined) return 'refused'
            if (ready.value && (local?.ready ?? true)) return 'live'
            return cache.known(id) || value.value.length ||
                reduced.value !== undefined
              ? 'cached'
              : 'loading'
          },
          get offline() {
            return offline.value
          },
          get reduced() {
            return reduced.value
          },
          get refused() {
            return refused.value
          },
          subscribe: (fn) => {
            listeners.add(fn)
            return () => listeners.delete(fn)
          },
          close: release,
        }
      }
      entry = { watch: w!, release, holders: 0 }
      shared.set(key, entry)
    }
    let own = entry
    own.holders++
    let active = true
    let stops = new Set<() => void>()
    let close = () => {
      if (!active) return
      active = false
      handles.delete(close)
      for (let stop of stops) stop()
      stops.clear()
      if (--own.holders === 0) {
        shared.delete(key)
        own.release()
      }
    }
    handles.add(close)
    return {
      query,
      get value() {
        return own.watch.value
      },
      get ready() {
        return own.watch.ready
      },
      get status() {
        return own.watch.status
      },
      get offline() {
        return own.watch.offline
      },
      get reduced() {
        return own.watch.reduced
      },
      get refused() {
        return own.watch.refused
      },
      subscribe: (fn) => {
        if (!active) return () => {}
        // Wrap even identical callbacks: another handle may have registered
        // the same function.
        let off = own.watch.subscribe((value) => {
          try {
            fn(value)
          } catch (e) {
            failed(e, query)
          }
        })
        let stop = () => {
          off()
          stops.delete(stop)
        }
        stops.add(stop)
        return stop
      },
      close,
    }
  }

  let readOnce: Client['readOnce'] = (query, readOpts) => {
    let rows = g.read(query as Taken, readOpts)
    if (isPromise(rows)) {
      throw new Error('client.read is synchronous, and a plugin made it async')
    }
    cache.touch(rows.map((b) => b.entity.eid))
    return rows
  }
  let pageOnly: Client['pageOnly'] = (bundles) => {
    let held = new Map(
      store.tx((tx) => tx.get(bundles.map((b) => b.entity.eid)))
        .map((b) => [b.entity.eid, b]),
    )
    return pageOnlyIn(
      bundles.map((b) => asking(b, held.get(b.entity.eid) ?? null)),
      g.vocab,
    )
  }
  return {
    get vocab() {
      return g.vocab
    },
    extend: (next) => {
      if (closed) throw new Error('client is closed')
      if (!g.extend(marking(next))) return false
      vocab = g.vocab
      seen.refresh()
      return true
    },
    graph: g,
    wire,
    watches: seen,
    cache,
    setEpoch: (epoch) => {
      let ready = cache.epoch(epoch)
      wire?.refresh()
      return ready
    },
    ready: Promise.all([kept?.ready, restored]).then(() => undefined),
    watch,
    readOnce,
    read: readOnce,
    pageOnly,
    ent: (eid) => {
      cache.touch([eid])
      return store.tx((tx) => tx.get([eid]))[0]
    },
    peek: store.peek,
    mutate: (bundles, opts = {}) => {
      let held = opts.optimistic === false ||
        (opts.key != null && opts.optimistic !== true)
      let claim
      try {
        claim = wire &&
          submission(g.vocab, bundles, held, pageOnly)
      } catch (error) {
        if (wire && retryWrites) {
          return wire.refuse(bundles, error, opts.key)
        }
        throw error
      }
      if (!wire) return g.apply(bundles)
      if (!claim) return wire.apply(bundles, opts.key)
      return wire.submit(claim.sent, opts.key).then(async (applied) => {
        let at = new Map(
          applied.flatMap((b) =>
            typeof b.$alias == 'string'
              ? [[b.$alias, b.entity.eid] as [Eid, Eid]]
              : []
          ),
        )
        let local = substitute(claim.local, vocab, at)
        return [...applied, ...(local.length ? await g.apply(local) : [])]
      })
    },
    close: () => {
      closed = true
      for (let close of handles) close()
      unsay?.()
      wire?.close()
      cache.close()
      seen.close()
    },
  }
}
