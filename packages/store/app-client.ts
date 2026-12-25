import type { Vault } from '@yaks/client'
import type { Client } from '@yaks/client/replica'
import {
  type Bundle,
  type Comp,
  type Eid,
  isFieldOp,
  type Reduced,
} from '@yaks/graph'
import { composed, comps, dead } from '@yaks/graph/bundle'
import { isAlias, mint, minted } from '@yaks/graph/identity'
import { type Clock, same } from '@yaks/fp'
import {
  asksPage,
  type Fetch,
  type Frame,
  type SyncOpts,
  WriteRefused,
} from '@yaks/sync'
import { stringify } from '@yaks/vocab/wire'
import { appOutbox } from './app-outbox.ts'
import { CLIENT_MODULES } from './client-modules.ts'
import { storedQuery, type Words } from './client-words.ts'
import { named, unnamed } from '@yaks/platform/listing'

type BundleMeta = { $was?: Bundle['$was']; kind?: Bundle['kind'] }
type Snapshot = Bundle[] | Reduced
/** What a subscription's draw is told beside its rows. */
type Standing = {
  status: 'loading' | 'cached' | 'live' | 'refused'
  offline: boolean
  refused?: string
}
type Patch = Omit<Bundle, 'entity'> & { entity?: Bundle['entity'] }
type Receipt = { ok: true; aliases: Record<string, Eid>; bundles: Bundle[] }
type Engine = typeof import('./_client-replica.js')

let replicaModule = (): Promise<Engine> =>
  import(new URL(CLIENT_MODULES.replica, import.meta.url).href)

// The model catalogue belongs to the store. A name may first get its entity
// there when the request is written, before any browser has a row for it.
let modelNamed = ({ using }: Bundle) => {
  let { model, provider } = (using as Comp | undefined) ?? {}
  return [model, provider].some((value) =>
    typeof value == 'string' && !minted(value)
  )
}

type Options = {
  url: string
  clock: Clock
  connect: SyncOpts['connect']
  fetch: Fetch
  vocabulary: () => Promise<Words>
  line: (query: string) => string
  read: (query: string) => Promise<Snapshot>
  identity: () => Promise<string | null>
  engine?: () => Promise<Engine>
  firstFrame?: () => Promise<void>
  send: (
    key: string,
    entities: Bundle[],
    person: string | null,
    signal: AbortSignal,
  ) => Promise<Receipt>
  recover: boolean
}

let accepted = (bundles: Bundle[]): Receipt => {
  let rows = new Map<Eid, Bundle>()
  let aliases: Record<string, Eid> = Object.create(null)
  for (let b of bundles) {
    let eid = b.entity.eid
    if (b.$alias) aliases[b.$alias] = eid
    let prior = rows.get(eid)
    rows.set(eid, prior ? { ...prior, ...b, ...composed([prior, b])[0] } : b)
  }
  return { ok: true, aliases: { ...aliases }, bundles: [...rows.values()] }
}

// The vaults this browser holds for this app, under anyone; `null` when it
// cannot list them. A sandboxed page's opaque origin keeps none.
let vaultsHere = async (scope: string): Promise<string[] | null> => {
  if (!globalThis.indexedDB || globalThis.origin == 'null') return []
  try {
    return (await indexedDB.databases()).flatMap(({ name }) =>
      name?.startsWith(`yaks-local:${scope}:`) ? [name] : []
    )
  } catch {
    return null
  }
}

// The vault, fetched only by a page with something to keep: this browser
// already holds rows for the app (`holds`), or the page writes one.
let lazyVault = (open: () => Promise<Vault>, holds: boolean): Vault => {
  let held: Promise<Vault> | undefined
  let vault = () =>
    held ??= open().catch((error) => {
      held = undefined
      throw error
    })
  return {
    load: async () => holds ? (await vault()).load() : [],
    save: async (rows) => (await vault()).save(rows),
    drop: async (eids) => {
      if (holds || held) await (await vault()).drop(eids)
    },
    clear: async () => (await vault()).clear(),
  }
}

// The browser address supplies credentials, release, query spelling and JSON
// envelope. All graph state and delivery live in the same client as a replica.
export let appClient = (opts: Options) => {
  let current: Client | undefined
  let opening: Promise<Client> | undefined
  let identity: Promise<string | null> | undefined
  let owner = () =>
    identity ??= opts.identity().catch((error) => {
      identity = undefined
      throw error
    })
  let sending = new AbortController()
  // Set while rows this browser kept are still on their way into the page.
  let restoring: Promise<void> | undefined
  // The rows any vault here keeps, when they could be read.
  let kept: Set<Eid> | undefined
  let closed = false
  let engine: Engine | undefined
  let documents: Promise<Words> | undefined
  let words = () =>
    documents ??= opts.vocabulary().catch((error) => {
      documents = undefined
      throw error
    })
  let disk = appOutbox(opts.url, owner)
  let saved: ReturnType<typeof disk.load> | undefined
  let restore = () => saved ??= disk.load()
  let pendingListeners = new Set<() => void>()
  let refs = new Set<string>()
  let names: Record<Eid, string> = Object.create(null)
  let naming = 0
  let metadata = new Map<Eid, BundleMeta>()
  let remember = (frame: Frame) => {
    for (let ref of frame.refs ?? []) {
      if (!refs.has(ref)) naming++
      refs.add(ref)
    }
    for (let [eid, name] of Object.entries(frame.names ?? {})) {
      if (names[eid] !== name) naming++
      names[eid] = name
    }
  }
  let rememberRows = (frame: Frame) => {
    remember(frame)
    for (let { entity, kind, $was } of frame.bundles ?? []) {
      if (kind === undefined && $was === undefined) continue
      metadata.set(entity.eid, {
        ...(kind === undefined ? {} : { kind }),
        ...($was === undefined ? {} : { $was }),
      })
    }
  }
  let filling = new Map<string, Promise<Snapshot>>()
  let snapshot = async (line: string) => {
    let pending = filling.get(line)
    filling.delete(line)
    let rows = await (pending ?? opts.read(line))
    if (!Array.isArray(rows)) return rows
    for (let row of rows) {
      for (let [comp, fields] of Object.entries(row)) {
        if (!fields || typeof fields !== 'object') continue
        for (let [prop, field] of Object.entries(fields)) {
          let value = field as { eid?: string; name?: string } | null
          if (
            value && typeof value.eid === 'string' &&
            typeof value.name === 'string'
          ) {
            remember({
              id: '',
              refs: [comp + '.' + prop],
              names: { [value.eid]: value.name },
            })
          }
        }
      }
    }
    let bundles = unnamed(rows)
    let coverage = Object.fromEntries(bundles.map((row) => [
      row.entity.eid,
      Object.fromEntries(
        comps(row).filter(([name]) => name !== 'kind').map(([name, value]) => [
          name,
          Object.keys(value ?? {}),
        ]),
      ),
    ]))
    return { reset: true, coverage, bundles }
  }
  let build = async (): Promise<Client> => {
    if (closed) throw new Error('client is closed')
    let [{ docs }, runtime] = await Promise.all([
      words(),
      (opts.engine ?? replicaModule)(),
    ])
    if (closed) throw new Error('client is closed')
    engine = runtime
    let { replica, loadVocab } = runtime
    let vocab = loadVocab(docs)
    let needsSchema =
      docs.some((doc) =>
        Object.values(doc.$defs ?? {}).some((def) =>
          (def.component === true || def.extends === true) &&
          Object.values(def.properties ?? {}).some((prop) =>
            prop.validate === true
          )
        )
      ) || vocab.all.some((comp) => vocab.def(comp)?.constraints?.length)
    let schema = needsSchema
      ? import(
        new URL(CLIENT_MODULES.schema, import.meta.url).href
      ) as Promise<typeof import('./_client-schema.js')>
      : undefined
    let validator = schema ? await schema : undefined
    let storage = () =>
      import(new URL(CLIENT_MODULES.vault, import.meta.url).href) as Promise<
        typeof import('./_client-vault.js')
      >
    let vaults = await vaultsHere(opts.url)
    let holds = vaults?.length !== 0
    // Read without waiting for who is signed in: a write to none of these rows
    // has nothing to wait for.
    if (vaults?.length) {
      kept = await storage().then((s) => s.keptEids(vaults)).catch(() =>
        undefined
      )
    }
    if (closed) {
      throw new Error('client is closed')
    }
    let plugins = validator
      ? [validator.admitSchema(vocab, { replica: true })]
      : []
    let vault = globalThis.indexedDB
      ? lazyVault(
        async () => (await storage()).appVault(opts.url, owner),
        holds,
      )
      : false
    current = replica(vocab, plugins, {
      url: opts.url,
      connect: opts.connect,
      fetch: opts.fetch,
      provenance: false,
      vault,
      retainUnownedProps: true,
      timer: (fn, ms) => opts.clock.after(ms, fn),
      time: () => opts.clock.now(),
      outbox: { ...disk, load: restore },
      transport: {
        retryWrites: true,
        cancelTimer: (cancel) => (cancel as () => void)(),
        initial: snapshot,
        frame: rememberRows,
        request: async (key, bundles) =>
          (await opts.send(key, bundles, await owner(), sending.signal))
            .bundles,
      },
      report: ({ error }) => {
        if (
          closed || sending.signal.aborted || !error ||
          (error as { outcome?: string }).outcome === 'unknown'
        ) {
          return
        }
        queueMicrotask(() => {
          if (!closed) globalThis.reportError?.(error)
        })
      },
    })
    if (holds) {
      restoring = current.ready.catch(() => {}).then(() => {
        restoring = undefined
      })
    }
    current.wire!.onPending(() => {
      for (let fn of pendingListeners) fn()
    })
    return current
  }
  let activate: (() => void) | undefined
  let start = () => {
    activate?.()
    return opening ??= build().catch((error) => {
      opening = undefined
      throw error
    })
  }
  // Let an ordinary server snapshot reach the browser's first frame before
  // requesting the live engine. Slow fills, restored writes and a page that
  // starts editing can bring the engine up independently of that frame.
  let startWatching = (seed: Promise<boolean>) => {
    if (opening) return opening
    if (!opts.firstFrame) return start()
    return opening = new Promise<void>((go) => {
      let timer = opts.clock.after(150, () => activate?.())
      activate = () => {
        activate = undefined
        timer()
        go()
      }
      void seed.then(async (shown) => {
        if (shown && activate) await opts.firstFrame!()
      }).then(() => activate?.(), () => activate?.())
    }).then(build).catch((error) => {
      opening = undefined
      throw error
    })
  }
  let handles = new Set<() => void>()
  let active = new Map<string, Set<ReturnType<typeof watch>>>()
  let planFor = (line: string, page: Client) => {
    try {
      return engine!.editQuery(line, page.vocab)
    } catch { /* server vocabulary */ }
  }
  let watch = (query = '') => {
    let line = opts.line(query)
    let first = Promise.withResolvers<Snapshot>()
    void first.promise.catch(() => {})
    let listeners = new Set<(rows: Bundle[]) => void>()
    let inner: ReturnType<Client['watch']> | undefined
    let rows: Bundle[] = []
    let reduced: Reduced | undefined
    let refused: string | undefined
    let shut = false
    let cut: ((row: Bundle) => Bundle) | undefined
    let listed: ReturnType<Engine['listRow']> | undefined
    let provisional: Snapshot | undefined
    let painted = new WeakMap<Bundle, { meta?: BundleMeta; value?: Bundle }>()
    let revision = naming
    let project = (all: Bundle[]) => {
      if (revision !== naming) {
        revision = naming
        painted = new WeakMap()
      }
      let next = all.flatMap((row) => {
        let meta = metadata.get(row.entity.eid)
        let previous = painted.get(row)
        if (!previous || previous.meta !== meta) {
          let kept = (listed ??= engine!.listRow(line))(cut?.(row) ?? row)
          let value = kept &&
            named([kept], { refs: [...refs], names })[0] as Bundle
          previous = {
            meta,
            value: value && meta ? { ...value, ...meta } : value,
          }
          painted.set(row, previous)
        }
        let { value } = previous
        return value ? [value] : []
      })
      return next.length === rows.length && next.every((b, i) => b === rows[i])
        ? rows
        : next
    }
    // What the screen is told besides the rows: a change to it alone wakes
    // the listeners too, so a list says offline or live without new rows.
    let stood = ''
    // The store's first read found no way there: offline until the live
    // client says otherwise.
    let unreached = false
    let standing = () => `${handle.status}|${handle.offline}`
    let restate = () => {
      let now = standing()
      if (now === stood) return
      stood = now
      for (let fn of listeners) fn(rows)
    }
    let draw = () => {
      if (shut || !inner) return
      refused = inner.refused
      if (
        provisional !== undefined && !inner.ready && !inner.value.length &&
        !refused
      ) return restate()
      let nextRows = project(inner.value)
      let nextReduced = inner.reduced
      if (
        !refused && provisional !== undefined &&
        same(provisional, nextReduced ?? nextRows)
      ) {
        if (inner.ready) {
          provisional = undefined
          first.resolve(reduced ?? rows)
          stood = standing()
          for (let fn of listeners) fn(rows)
        }
        return restate()
      }
      provisional = undefined
      rows = nextRows
      reduced = nextReduced
      if (refused) first.reject(new Error(refused))
      else if (inner.ready) first.resolve(reduced ?? rows)
      stood = standing()
      for (let fn of listeners) fn(rows)
    }
    let handle = {
      query,
      first: first.promise,
      get ready() {
        return inner?.ready ?? false
      },
      get snapshot() {
        return provisional
      },
      /** what is known of the result (@yaks/client `WatchStatus`): the
       * store's first snapshot, drawn before the live client answers, is
       * `cached` */
      get status(): 'loading' | 'cached' | 'live' | 'refused' {
        if (refused !== undefined) return 'refused'
        let live = inner?.status
        if (live == 'live' || live == 'refused') return live
        if (provisional !== undefined) return 'cached'
        return live ?? 'loading'
      },
      /** cut off from the store */
      get offline() {
        return inner
          ? inner.offline
          : unreached || globalThis.navigator?.onLine === false
      },
      get value() {
        return rows
      },
      get reduced() {
        return reduced
      },
      get refused() {
        return refused
      },
      subscribe: (fn: (rows: Bundle[]) => void) => {
        if (!shut) listeners.add(fn)
        return () => void listeners.delete(fn)
      },
      close: () => {
        if (shut) return
        shut = true
        inner?.close()
        listeners.clear()
        handles.delete(handle.close)
        let group = active.get(line)
        group?.delete(handle)
        if (!group?.size) active.delete(line)
      },
    }
    let open = (page: Client) => {
      if (shut) return
      let plan = planFor(line, page)
      // The live client cuts a projection's rows itself, those a path reaches
      // to their own properties. The plan's cut knows only the selected ones.
      cut = plan?.projected ? undefined : plan?.cut
      inner = page.watch(line, {
        // The replica can hold rows from other queries in a different
        // order. A window uses the Store's membership and sequence.
        evaluate: plan?.test && !plan.projected && plan.limit == null
          ? 'local'
          : 'server',
      })
      inner.subscribe(draw)
      draw()
    }
    handles.add(handle.close)
    let group = active.get(line) ?? new Set()
    group.add(handle)
    active.set(line, group)
    if (asksPage(line)) {
      // Only this page answers for its own rows: the store is not asked, and
      // nothing is drawn until this browser's rows are back.
      void start().then(async (page) => {
        await page.ready.catch(() => {})
        open(page)
      }).catch(first.reject)
    } else if (current) open(current)
    else {
      if (!filling.has(line)) {
        let answer = opts.read(query)
        void answer.catch(() => {})
        filling.set(line, answer)
      }
      // The server's own answer can draw while the live graph loads. Local
      // rows and queued writes must be restored before showing their queries.
      let answer = filling.get(line)!
      let seed = Promise.all([answer, words(), opts.recover ? restore() : []])
        .then(
          ([value, words, queued]) => {
            if (
              shut || inner || queued.some((entry) =>
                entry.state === 'pending'
              ) ||
              words.mixed &&
                !storedQuery(line, (name) => words.definitions[name])
            ) return false
            provisional = structuredClone(value)
            rows = Array.isArray(provisional) ? provisional : []
            reduced = Array.isArray(provisional) ? undefined : provisional
            for (let fn of listeners) fn(rows)
            return true
          },
          (error) => {
            if (error?.status == null && !shut) {
              unreached = true
              restate()
            }
            return false
          },
        )
      void startWatching(seed).then(open).catch(first.reject).finally(() =>
        filling.delete(line)
      )
    }
    return handle
  }
  // `draw(rows, state)`: called once something is known (never with an
  // empty result that is only not loaded yet), and again when the rows
  // change; a draw that takes `state` is also called when only it changes.
  let subscribe = (
    query: string,
    draw: (rows: Snapshot, state: Standing) => void,
  ) => {
    let watching = watch(query)
    let shown: Snapshot | undefined
    let said = ''
    let update = () => {
      if (
        shown === undefined && watching.snapshot === undefined &&
        !watching.ready && !watching.refused &&
        !watching.value.length && (draw.length < 2 || !watching.offline)
      ) return
      let next = watching.reduced ?? watching.value
      let state: Standing = {
        status: watching.status,
        offline: watching.offline,
        ...(watching.refused === undefined
          ? {}
          : { refused: watching.refused }),
      }
      let key = JSON.stringify(state)
      if (next === shown && (draw.length < 2 || key === said)) return
      shown = next
      said = key
      draw(next, state)
    }
    watching.subscribe(update)
    update()
    return Object.assign(watching.close, { ready: watching.first })
  }
  let applying = 0
  let write = async (
    patches: Patch | Patch[],
    { key, server }: { key?: string; server?: boolean } = {},
  ): Promise<Receipt> => {
    let input = unnamed(
      structuredClone(Array.isArray(patches) ? patches : [patches]),
    )
    void owner().catch(() => {})
    let page = current ?? await start()
    applying++
    try {
      let bundles = input as Bundle[]
      // A patch to a row this browser keeps that does not repeat `local` would
      // go to the store, so it waits for the vault. Nothing is delivered before
      // who is signed in is known.
      if (
        restoring &&
        bundles.some((b) =>
          b?.entity?.eid && !page.ent(b.entity.eid) &&
          (kept?.has(b.entity.eid) ?? true)
        )
      ) await restoring
      if (
        server || bundles.some((b) =>
          typeof b?.entity?.eid !== 'string' ||
          comps(b).some(([, values]) =>
            Object.values(values ?? {}).some(isFieldOp)
          )
        ) ||
        bundles.every((b) => !dead(b) && !comps(b).length && !b.$was)
      ) {
        // Page-only rows never go to the store, whichever way the rest goes.
        // A new one is named here, since no store will name it.
        bundles = bundles.map((b) =>
          b.local && !b.entity?.eid
            ? { ...b, entity: { ...b.entity, eid: mint() } }
            : b
        )
        let own = page.pageOnly(bundles.filter((b) => b?.entity?.eid))
        let [mine, theirs] = [true, false].map((is) =>
          bundles.filter((b) => own.has(b?.entity?.eid) === is)
        )
        let sent = theirs.length || !mine.length
          ? await page.wire!.submit(theirs, key)
          : []
        return accepted(
          mine.length ? [...sent, ...await page.mutate(mine)] : sent,
        )
      }
      return accepted(
        await page.mutate(bundles, {
          key,
          optimistic: (key == null || !page.wire!.pending().some((entry) =>
            entry.key === key
          )) &&
            !bundles.some((b) => isAlias(b.entity.eid) || modelNamed(b)),
        }),
      )
    } catch (error) {
      if (error instanceof WriteRefused) {
        let { status, signIn } = error.refusal
        Object.assign(error, { status, signIn, code: error.refusal.error })
      }
      throw error
    } finally {
      applying--
    }
  }
  let keyed = new Map<string, { body: string; receipt: Promise<Receipt> }>()
  let apply = (
    patches: Patch | Patch[],
    options?: { key?: string; server?: boolean },
  ) => {
    let key = options?.key
    if (!key) return write(patches, options)
    let body = stringify(Array.isArray(patches) ? patches : [patches])
    let prior = keyed.get(key)
    if (prior) {
      return prior.body === body
        ? prior.receipt
        : Promise.reject(new Error('Write key already names different intent'))
    }
    let receipt = write(patches, options).finally(() => keyed.delete(key))
    keyed.set(key, { body, receipt })
    return receipt
  }
  let pending = () =>
    current?.wire?.pending().map(({ sent, ...entry }) => ({
      ...entry,
      sent: { entities: sent },
    })) ?? []
  let outbox = {
    get ready() {
      return Promise.all([owner(), start().then((p) => p.wire!.outboxReady)])
        .then(() => {})
    },
    pending,
    syncing: () => pending().some((write) => write.state === 'pending'),
    onPending: (fn: () => void) => {
      let hear = () => fn()
      pendingListeners.add(hear)
      if (current) hear()
      return () => void pendingListeners.delete(hear)
    },
    retry: async (key: string) => (await start()).wire!.retry(key),
    forget: async (key: string) => (await start()).wire!.forget(key),
    close: () => {
      sending.abort(new Error('Write outbox is closed'))
      current?.wire?.closeOutbox()
    },
  }
  if (opts.recover) {
    void restore().then((rows) => {
      if (!closed && rows.length) return outbox.ready
    }).catch((error) => {
      if (!closed) globalThis.reportError?.(error)
    })
  }
  return {
    watch,
    subscribe,
    apply,
    query: async (query = '') => {
      let line = opts.line(query)
      let mine = asksPage(line)
      if (mine || applying || outbox.syncing()) {
        let known = [...active.get(line) ?? []].find((w) => w.ready)
        if (known) return known.reduced ?? known.value
        let plan = current && planFor(line, current)
        if (mine || plan?.test && !plan.projected) {
          let watching = watch(query)
          try {
            return await watching.first
          } finally {
            watching.close()
          }
        }
      }
      return opts.read(query)
    },
    // Published pages can still call edit(). The compatibility handle uses
    // the same graph transaction and the same acceptance as apply().
    edit: (patch: Patch | Patch[], _options?: { show?: Patch[] }) => {
      let key = 'outbox:' + mint()
      let bundles = structuredClone(Array.isArray(patch) ? patch : [patch])
      let confirmed = apply(bundles, { key })
      void confirmed.catch(() => {})
      return { key, bundles, confirmed }
    },
    issue: (eid: Eid) =>
      pending().findLast((entry) =>
        entry.sent.entities.some((b) => b?.entity?.eid === eid)
      )?.refusal?.message,
    outbox,
    prepareEdits: () => start().then(() => undefined),
    reopen: () => current?.wire?.reopen(),
    close: () => {
      closed = true
      activate?.()
      outbox.close()
      if (!current) disk.close?.()
      pendingListeners.clear()
      for (let close of handles) close()
      current?.close()
    },
  }
}
