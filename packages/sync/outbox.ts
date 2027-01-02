import { stringify } from '@yaks/vocab/wire'

// Intent is separate from the replica: eviction and subscription resets must
// never erase a write whose answer we have not heard.
export type Pending<T> = {
  key: string
  sent: T
  state: 'pending' | 'refused'
  /** Admission order, retained across pages independently of random keys. */
  at?: number
  refusal?: {
    name: string
    message: string
    eid?: string
    comp?: string
    prop?: string
    was?: string | null
    /** The HTTP status, where the server failed (500 and up) rather than
     * said no. */
    status?: number
  }
}

/** The disk seam. A completed put/remove means the transaction committed. */
export type OutboxStore<T> = {
  load: () => Promise<Pending<T>[]>
  put: (entry: Pending<T>) => Promise<void>
  remove: (key: string) => Promise<void>
  close?: () => void
}

let openOutbox = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    let req = indexedDB.open('yaks-write-outbox', 1)
    req.onupgradeneeded = () =>
      req.result.createObjectStore('writes', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('Write outbox database is blocked'))
  })

let transact = <R>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<R>,
): Promise<R> =>
  new Promise((resolve, reject) => {
    let tx = database.transaction('writes', mode)
    let req = run(tx.objectStore('writes'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error ?? req.error)
    tx.onerror = () => reject(tx.error ?? req.error)
  })

/** One database per origin, with app/store and credentials in the scope. */
export let outboxIdb = <T>(scope: string): OutboxStore<T> => {
  let opening: Promise<IDBDatabase> | undefined
  let transaction = async <R>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> => await transact(await (opening ??= openOutbox()), mode, run)
  let id = (key: string) => JSON.stringify([scope, key])
  return {
    load: async () =>
      (await transaction('readonly', (s) => s.getAll()))
        .filter((row) => row.scope === scope).map((row) => row.entry),
    put: async (entry) => {
      await transaction(
        'readwrite',
        (s) => s.put({ id: id(entry.key), scope, entry }),
      )
    },
    remove: async (key) => {
      await transaction('readwrite', (s) => s.delete(id(key)))
    },
    close: () => {
      opening?.then((database) => database.close(), () => {})
    },
  }
}

/** A disk over Web Storage, for a host that has it and no IndexedDB, such as
 * a phone. Each scope's writes are one value, as JSON, so it suits writes that
 * are few and carry no bytes.
 */
export let outboxShelf = <T>(
  shelf: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  scope: string,
): OutboxStore<T> => {
  let at = `yaks-write-outbox:${scope}`
  let rows = (): Pending<T>[] => JSON.parse(shelf.getItem(at) ?? '[]')
  let save = (kept: Pending<T>[]) =>
    kept.length ? shelf.setItem(at, JSON.stringify(kept)) : shelf.removeItem(at)
  let but = (key: string) => rows().filter((row) => row.key != key)
  // Each runs in a promise, so a full disk rejects the write it was for.
  let soon = <R>(run: () => R) => Promise.resolve().then(run)
  return {
    load: () => soon(rows),
    put: (entry) => soon(() => save([...but(entry.key), entry])),
    remove: (key) => soon(() => save(but(key))),
  }
}

/** Whether this origin keeps a write under a scope starting with `prefix`.
 * Asking creates no database, unless the browser cannot list them. */
export let outboxHolds = async (prefix: string): Promise<boolean> => {
  try {
    let names = await indexedDB.databases()
    if (!names.some(({ name }) => name === 'yaks-write-outbox')) return false
  } catch {
    // Unable to list them: open it and look.
  }
  let database = await openOutbox()
  try {
    let rows = await transact(database, 'readonly', (s) => s.getAll())
    return rows.some((row) => row.scope.startsWith(prefix))
  } finally {
    database.close()
  }
}

/** The observable delivery handle. Only an acceptance removes pending intent. */
export type Outbox<T, R> = {
  ready: Promise<void>
  submit: (sent: T, key?: string) => Promise<R>
  pending: () => Pending<T>[]
  onPending: (fn: () => void) => () => void
  retry: (key: string) => Promise<void>
  forget: (key: string) => Promise<void>
  refuse: (
    sent: T,
    refusal: NonNullable<Pending<T>['refusal']>,
    key: string,
  ) => Promise<void>
  /** Try what waits now, from the first delay again: the network is back. */
  wake: () => void
  close: () => void
}

/** A durable, ordered queue. An unknown answer rejects that caller (unsaved),
 * but retains and retries the exact intent/key. A refusal is retained for the
 * person to inspect, never silently discarded or automatically resubmitted. A
 * caller that submits it again hears the same refusal, unless the server had
 * failed (a 5xx): then it is sent again.
 * When IndexedDB is absent or the browser denies access at startup, the queue
 * lasts for this instance. A failed disk write prevents sending. */
export let durableOutbox = <T, R>(opts: {
  scope: string
  send: (key: string, sent: T) => Promise<R>
  accepted?: (entry: Pending<T>, receipt: R) => void
  restored?: (entries: Pending<T>[]) => void | Promise<void>
  waitForRetry?: (sent: T) => boolean
  store?: OutboxStore<T>
  report?: (error: unknown) => void
  timer?: (fn: () => void, ms: number) => unknown
  cancelTimer?: (handle: unknown) => void
  wait?: number
}): Outbox<T, R> => {
  let disk = opts.store
  let entries = new Map<string, Pending<T>>()
  let listeners = new Set<() => void>()
  let waiting = new Map<
    string,
    { resolve: (result: R) => void; reject: (error: unknown) => void }
  >()
  let closed = false
  let running = false
  let rerun = false
  let last = 0
  let alarm: unknown
  let failures = 0
  let turn = 0 // the alarm that is live; waking retires it
  let report = (error: unknown) => opts.report?.(error)
  let notify = () => {
    for (let fn of listeners) {
      try {
        fn()
      } catch (error) {
        report(error)
      }
    }
  }
  // The next drain, `wait` ms on, or as long as the failure asked for
  // (`retry.after`, a store past its rows' Retry-After), whichever is longer.
  let arm = (error?: unknown) => {
    if (closed || alarm !== undefined) return
    let asked = (error as { retry?: { after?: unknown } } | null)?.retry?.after
    let mine = ++turn
    alarm = (opts.timer ?? setTimeout)(
      () => {
        if (mine != turn) return
        alarm = undefined
        void drain()
      },
      Math.max(
        Math.min((opts.wait ?? 1000) * 2 ** failures++, 30_000),
        typeof asked == 'number' ? asked : 0,
      ),
    )
  }
  let load = async () => {
    if (!disk && globalThis.indexedDB) disk = outboxIdb<T>(opts.scope)
    return await disk?.load() ?? []
  }
  let ready = load().catch((error) => {
    if (
      opts.store || !(error instanceof DOMException) ||
      error.name !== 'SecurityError'
    ) throw error
    disk?.close?.()
    disk = undefined
    return []
  }).then(async (rows) => {
    rows.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    for (let row of rows) {
      last = Math.max(last, row.at ?? 0)
      entries.set(row.key, row)
    }
    if (rows.length) await opts.restored?.(rows)
    notify()
  })
  let drain = async () => {
    if (closed || alarm !== undefined) return
    if (running) {
      rerun = true
      return
    }
    running = true
    rerun = false
    try {
      await ready
      for (let [key, entry] of entries) {
        if (closed) break
        if (entry.state === 'refused') continue
        try {
          let result = await opts.send(key, entry.sent)
          await disk?.remove(key)
          failures = 0
          entries.delete(key)
          waiting.get(key)?.resolve(result)
          waiting.delete(key)
          opts.accepted?.(entry, result)
          notify()
        } catch (error) {
          let refused = (error as { outcome?: string })?.outcome === 'refused'
          // A refusal is recorded before its caller hears it, so a caller
          // that forgets or retries it acts on the kept entry, and nothing
          // written after puts it back.
          if (refused) {
            entry.state = 'refused'
            let no = error as Error & {
              refusal?: NonNullable<Pending<T>['refusal']>
            }
            let { eid, comp, prop, was, status } = no.refusal ?? {}
            entry.refusal = {
              name: no.name,
              message: no.message,
              ...(eid ? { eid } : {}),
              ...(comp ? { comp } : {}),
              ...(prop ? { prop } : {}),
              ...(was !== undefined ? { was } : {}),
              ...(typeof status == 'number' && status >= 500 ? { status } : {}),
            }
            await disk?.put(entry)
            notify()
          }
          if (refused || !opts.waitForRetry?.(entry.sent)) {
            waiting.get(key)?.reject(error)
            waiting.delete(key)
          }
          if (!refused) {
            report(error)
            arm(error)
            break
          }
        }
      }
    } catch (error) {
      report(error)
      for (let waiter of waiting.values()) waiter.reject(error)
      waiting.clear()
      arm()
    } finally {
      running = false
      if (rerun && alarm === undefined) {
        rerun = false
        void drain()
      }
    }
  }
  let quiet = () => {
    if (alarm === undefined) return
    turn++
    ;(opts.cancelTimer ?? ((handle) => clearTimeout(handle as number)))(alarm)
    alarm = undefined
  }
  // Queue disk admissions too: a slower first put must not let the second
  // write pass it, and startup replay must precede newly submitted intent.
  let admission = ready
  let submit = (
    sent: T,
    key: string = `outbox:${crypto.randomUUID()}`,
  ): Promise<R> => {
    // Freeze intent at the call boundary, before identity/disk startup yields.
    let copy: T
    try {
      copy = structuredClone(sent)
    } catch (error) {
      return Promise.reject(error)
    }
    let answer = new Promise<R>((resolve, reject) => {
      admission = admission.then(async () => {
        await ready
        if (closed) throw new Error('Write outbox is closed')
        let old = entries.get(key)
        if (old && stringify(old.sent) !== stringify(copy)) {
          throw new Error('Write key already names different intent')
        }
        if (old?.state === 'refused') {
          if ((old.refusal?.status ?? 0) < 500) {
            throw new Error(old.refusal?.message ?? 'Write refused')
          }
          // Do not let the drain see this as pending until put commits.
          old = { key, sent: old.sent, at: old.at, state: 'pending' }
        }
        last = Math.max(Date.now(), last + 0.001)
        let entry: Pending<T> = old ??
          { key, sent: copy, state: 'pending', at: last }
        await disk?.put(entry)
        entries.set(key, entry)
        let prior = waiting.get(key)
        waiting.set(key, {
          resolve: (value) => {
            prior?.resolve(value)
            resolve(value)
          },
          reject: (error) => {
            prior?.reject(error)
            reject(error)
          },
        })
        notify()
        void drain()
      }).catch(reject)
    })
    return answer
  }
  ready.then(() => {
    void drain()
  }, report)
  return {
    ready,
    submit,
    pending: () => [...entries.values()].map((entry) => structuredClone(entry)),
    onPending: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    retry: async (key: string) => {
      await ready
      let entry = entries.get(key)
      if (!entry) return
      entry.state = 'pending'
      delete entry.refusal
      await disk?.put(entry)
      notify()
      void drain()
    },
    forget: async (key: string) => {
      await ready
      await disk?.remove(key)
      entries.delete(key)
      waiting.get(key)?.reject(new Error('Write explicitly discarded'))
      waiting.delete(key)
      notify()
    },
    refuse: (sent, refusal, key) => {
      admission = admission.catch(() => {}).then(async () => {
        await ready
        if (closed || entries.has(key)) return
        last = Math.max(Date.now(), last + 0.001)
        let entry: Pending<T> = {
          key,
          sent,
          refusal,
          state: 'refused',
          at: last,
        }
        await disk?.put(entry)
        entries.set(key, entry)
        notify()
      })
      return admission
    },
    wake: () => {
      failures = 0
      quiet()
      void drain()
    },
    close: () => {
      closed = true
      quiet()
      disk?.close?.()
      listeners.clear()
    },
  }
}
