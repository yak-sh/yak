// A vault of secrets in D1: what yaks.app keeps where a box keeps private
// files. It meets @yaks/secrets' `Vault` by shape and never imports it, so this
// package knows nothing of secrets beyond the few fields it stores; the check
// that the shapes agree is ./vault_test.ts, which hands this vault to the
// secrets plugin.
//
// The table sits in whatever database the caller binds, often the graph's own,
// so every value is encrypted under a key the caller holds (AES-GCM, the row's
// own key as associated data, so a row copied under another name does not
// open). The database, its Time Travel and its exports hold only ciphertext;
// the key lives wherever the Worker keeps its own secrets.
//
// D1 has no interactive transaction, so the lock a read-change-write needs is a
// lease row: taken by an upsert that only wins over an expired lease, and
// deleted by its holder. Callers in this isolate wait in a queue first, so the
// lease row only ever arbitrates between isolates.
//

import {
  among,
  and,
  col,
  type CreateIndex,
  type CreateTable,
  type Delete,
  desc,
  eq,
  exists,
  type Expr,
  type Insert,
  lt,
  ne,
  not,
  or,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import { type Clock, locks, sleep, system } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { access, type D1Like, type Prepared } from './d1.ts'
import { Expired, retryFor, transient } from './retry.ts'

/** What a vault keeps for one secret — @yaks/secrets' `Sealed`, by shape. */
export type Sealed = {
  name?: string
  handle: string
  value?: string
  op?: string
  terms?: Record<string, unknown>
}

/** Metadata of a retained version, without its credential value. */
export type Trashed = {
  id: string
  eid: string
  handle: string
  name?: string
  at: number
  /** SHA-256 of the value as it is stored, encrypted. The same while the value
   * was current as after it was saved, so it finds it in an older copy. */
  digest: string
}

/** A vault in D1, answering with promises. */
export type StoredVaultRows = readonly (readonly [string, string])[]

/** A stored value has the same digest as it did when it was retired. Never
 * exclude by eid alone: another value might be current under that eid. */
export let keptVaultRows = (
  rows: StoredVaultRows,
  omit: (kind: string, id: string) => boolean,
  erased: ReadonlySet<string> = new Set(),
): StoredVaultRows =>
  rows.filter(([eid, v]) =>
    eid == SALT ||
    (!erased.has(eid) && !omit('credential', `${eid}/${sha256(v)}`))
  )

export type D1Vault = {
  salt: () => Promise<Uint8Array>
  /** Replace the salt with one from an export. Another isolate that has read
   * the old one keeps it until it ends. */
  resalt: (salt: Uint8Array) => Promise<void>
  read: (eid: string) => Promise<Sealed | undefined>
  readMany: (
    eids: readonly string[],
  ) => Promise<Map<string, PromiseSettledResult<Sealed>>>
  /** An erased eid keeps nothing again, unless the caller says its eid is
   * `reused`: then only a seal begun before the erase is refused. */
  seal: (
    eid: string,
    sealed: Sealed,
    how?: { reused?: boolean },
  ) => Promise<void>
  sealMany: (
    entries: readonly (readonly [string, Sealed])[],
  ) => Promise<PromiseSettledResult<void>[]>
  drop: (eid: string) => Promise<void>
  trash: () => Promise<Trashed[]>
  past: (id: string) => Promise<Sealed | undefined>
  restore: (id: string) => Promise<boolean>
  purge: (id: string) => Promise<void>
  /** The eid and digest ({@link Trashed}) of every value kept for these eids,
   * the current ones and the saved versions. */
  digests: (eids: string[]) => Promise<[string, string][]>
  /** Permanently erase the active secrets and all saved versions of these eids. */
  erase: (eids: string[]) => Promise<void>
  /** Permanently erase these values alone, as {@link D1Vault.digests} names
   * them, wherever they are kept. A later value under the same eid stays. */
  eraseValues: (values: [string, string][]) => Promise<void>
  all: () => Promise<[string, Sealed][]>
  /** Every stored row, the salt's included, as D1 keeps it: still sealed, in one SELECT. */
  rows: () => Promise<[string, string][]>
  /** Put stored rows back exactly as they were sealed. For an empty vault under the same key. */
  restoreRows: (rows: StoredVaultRows) => Promise<void>
  lock: <T>(eid: string, fn: () => Promise<T>) => Promise<T>
}

// The salt is a row like any secret, under a name no secret's uuid can be.
let SALT = 'salt'
// How long a lease stands if its holder dies holding it, and how long a
// caller waits for one before giving up.
let LEASE = 30_000

let VAULT = 'yak_vault'
let LOCK = 'yak_vault_lock'
let TRASH = 'yak_vault_trash'
// Erasure keeps only the identity so a seal already on its way cannot
// recreate the deleted value.
let ERASED = 'yak_vault_erased'
// The writes that committed, and under its own eid when each was last erased:
// a reused eid is held to that time instead of to its mark in `ERASED`.
let WRITES = 'yak_vault_write'
// Longer than a resend can be outstanding, including the binding's own wait.
let KEEP_WRITES = 86_400_000

let key = { name: 'k', type: 'text', pk: true }
let SCHEMA: (CreateTable | CreateIndex)[] = [
  {
    t: 'create table',
    name: VAULT,
    ifNot: true,
    cols: [key, { name: 'v', type: 'text', notNull: true }],
  },
  {
    t: 'create table',
    name: TRASH,
    ifNot: true,
    cols: [key, { name: 'eid', type: 'text', notNull: true }, {
      name: 'at',
      type: 'integer',
      notNull: true,
    }, { name: 'v', type: 'text', notNull: true }],
  },
  {
    t: 'create table',
    name: LOCK,
    ifNot: true,
    cols: [
      key,
      { name: 'holder', type: 'text', notNull: true },
      { name: 'expires', type: 'integer', notNull: true },
    ],
  },
  { t: 'create table', name: ERASED, ifNot: true, cols: [key] },
  {
    t: 'create table',
    name: WRITES,
    ifNot: true,
    cols: [key, { name: 'at', type: 'integer', notNull: true }],
  },
  {
    t: 'create index',
    name: 'yak_vault_write_at',
    on: WRITES,
    ifNot: true,
    cols: [col('at')],
  },
]

// The lease on `k` for `holder` until `expires`, taken only over one that ran
// out before `now`; it returns a row when it was taken.
let take = (k: string, holder: string, expires: number, now: number): Stmt => ({
  t: 'insert',
  into: LOCK,
  cols: ['k', 'holder', 'expires'],
  rows: [[val(k), val(holder), val(expires)]],
  upsert: [{
    on: [col('k')],
    set: {
      holder: col('holder', 'excluded'),
      expires: col('expires', 'excluded'),
    },
    // The same holder and expiry on a resend acknowledge a committed take.
    when: or(
      lt(col('expires', LOCK), val(now)),
      eq(col('holder', LOCK), val(holder)),
    ),
  }],
  returning: [col('holder')],
})

let present = (from: string, k: Expr) =>
  exists(
    select({ cols: [col('k')], from: table(from), where: eq(col('k'), k) }),
  )

let unerased = (k: string) => not(present(ERASED, val(k)))
let unerasedSince = (k: string, begun: number) =>
  not(exists(select({
    cols: [col('k')],
    from: table(WRITES),
    where: and(eq(col('k'), val(k)), lt(val(begun), col('at'))),
  })))

// A secret's row written, and whether one already there is replaced.
let put = (
  k: string,
  v: string,
  replace: boolean,
  where: Expr = unerased(k),
): Insert => ({
  t: 'insert',
  into: VAULT,
  cols: ['k', 'v'],
  q: select({
    cols: [val(k), val(v)],
    where,
  }),
  upsert: [replace ? { on: [col('k')], set: { v: col('v', 'excluded') } } : {}],
})

let get = (k: string): Stmt =>
  select({ cols: [col('v')], from: table(VAULT), where: eq(col('k'), val(k)) })

let getMany = (eids: readonly string[]): Stmt =>
  select({
    cols: [col('k'), col('v')],
    from: table(VAULT),
    where: among(col('k'), eids.map(val)),
  })

let missingTable = /\bno such table: (?:main\.)?yak_vault(?:_trash)?\b/i
// D1 accepts at most 100 bound parameters per statement.
let READ_LIMIT = 100

// Keep the existing ciphertext under its original associated entity id. The
// archive and the change following it commit in the same D1 batch.
let archived = (eid: string, fresh: Expr): Insert => ({
  t: 'insert',
  into: TRASH,
  cols: ['k', 'eid', 'at', 'v'],
  q: select({
    cols: [val(crypto.randomUUID()), col('k'), val(Date.now()), col('v')],
    from: table(VAULT),
    where: and(fresh, eq(col('k'), val(eid))),
  }),
})
let removed = (from: string, id: string, fresh?: Expr): Delete => ({
  t: 'delete',
  from,
  where: fresh ? and(fresh, eq(col('k'), val(id))) : eq(col('k'), val(id)),
})

// Commit a receipt with the change, even when there was nothing to archive.
// A resend must skip the entire change, including after a different writer
// has changed or removed the active value in the meantime.
let writeReceipt = (
  now: number,
  change: (fresh: Expr) => Stmt[],
): Stmt[] => {
  let k = val(crypto.randomUUID())
  return [
    ...change(not(present(WRITES, k))),
    { t: 'insert', into: WRITES, rows: [[k, val(now)]], upsert: [{}] },
  ]
}

let expireWrites = (now: number): Delete => ({
  t: 'delete',
  from: WRITES,
  where: lt(col('at'), val(now - KEEP_WRITES)),
})
let writing = (
  now: number,
  change: (fresh: Expr) => Stmt[],
): Stmt[] => [expireWrites(now), ...writeReceipt(now, change)]

let base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
let unbase64 = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
let utf8 = new TextEncoder()

/** A vault's key from its base64, as a Worker secret holds it. One that is not
 * a key fails every use of the vault, which is the configuration saying so. */
export let vaultKey = (text: string): Promise<CryptoKey> => {
  let bytes = unbase64(text.trim())
  let key = crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
  // Awaited at every use; marked handled so a key nobody has used yet is not
  // an unhandled rejection.
  key.catch(() => {})
  return key
}

let openRow = async (
  key: CryptoKey | Promise<CryptoKey>,
  k: string,
  v: string,
): Promise<string> => {
  let both = unbase64(v)
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: both.slice(0, 12),
        additionalData: utf8.encode(k),
      },
      await key,
      both.slice(12),
    ),
  )
}

/** Check that a backup's stored rows are a whole vault and that every one
 * opens under `key`. Answers how many credentials they hold. */
export let vaultRowsOpen = async (
  rows: StoredVaultRows,
  key: CryptoKey | Promise<CryptoKey>,
): Promise<number> => {
  if (
    !Array.isArray(rows) || rows.some((r) =>
      !Array.isArray(r) ||
      r.length !== 2 || typeof r[0] !== 'string' || !r[0] ||
      typeof r[1] !== 'string' || !r[1]
    ) ||
    new Set(rows.map(([k]) => k)).size !== rows.length ||
    !rows.some(([k]) => k == SALT)
  ) {
    throw new Error('invalid stored vault rows')
  }
  for (let [k, v] of rows) {
    let text = await openRow(key, k, v)
    if (k != SALT) JSON.parse(text)
    else if (unbase64(text).length !== 32) {
      throw new Error('invalid stored vault salt')
    }
  }
  return rows.length - 1
}

/**
 * The vault in a D1 database, every value encrypted under `key` (AES-GCM),
 * which may still be on its way — a key imported from a Worker secret is. Its
 * tables are created on first use.
 *
 * ```ts
 * import { d1Vault } from '@yaks/d1'
 *
 * // let vault = d1Vault(env.DB, key)
 * // graph({ storage, vocab, plugins: [secrets(vault, write, vocab)] }) // @yaks/secrets
 * ```
 */
export let d1Vault = <S extends Prepared<S>>(
  db: D1Like<S>,
  key: CryptoKey | Promise<CryptoKey>,
  clock: Clock = system,
): D1Vault => {
  let ready = false
  let io = access(db, undefined, clock)
  // Keep only completed setup. An invocation cancelled during D1's batch
  // can leave its promise pending forever. Concurrent setup uses ifNot.
  // Making the tables is once per isolate, so no caller's deadline bounds it.
  let setup = async () => {
    if (ready) return
    await io.batch(SCHEMA)
    ready = true
  }
  let read = async (s: Stmt, until?: number) => {
    let initialized = ready
    let send = async () =>
      (await io.all<Record<string, string>>(s, until)).results
    try {
      return await send()
    } catch (e) {
      // A cold reader normally finds the tables already on disk. Only an
      // uninitialized database needs schema work before answering a read.
      if (initialized || !missingTable.test(String(e))) throw e
      await setup()
      return await send()
    }
  }
  let run = async (
    s: Stmt | Stmt[],
    until?: number,
  ): Promise<Record<string, string>[]> => {
    try {
      if (!Array.isArray(s) && s.t == 'select') return await read(s, until)
      await setup()
      if (Array.isArray(s)) {
        await io.batch(s, until)
        return []
      }
      return (await io.all<Record<string, string>>(s, until)).results
    } catch (e) {
      // The D1 operation has already spent its retries. Generating a new write
      // in @yaks/secrets would also generate a different receipt.
      if (e instanceof Error && 'retryable' in e && e.retryable === true) {
        Object.assign(e, { retryable: false })
      }
      throw e
    }
  }

  let seal = async (k: string, text: string) => {
    let iv = crypto.getRandomValues(new Uint8Array(12))
    let data = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: utf8.encode(k) },
        await key,
        utf8.encode(text),
      ),
    )
    let both = new Uint8Array(12 + data.length)
    both.set(iv)
    both.set(data, 12)
    return base64(both)
  }
  let open = (k: string, v: string) => openRow(key, k, v)
  let unseal = async (eid: string, v: string): Promise<Sealed> =>
    JSON.parse(await open(eid, v))

  let salt: Uint8Array | undefined
  // One lock per key within this isolate (@yaks/fp `locks`).
  let held = locks()
  let sealing = async (eid: string, secret: Sealed, reused = false) => {
    let allowed = reused ? unerasedSince(eid, clock.now()) : unerased(eid)
    let value = await seal(eid, JSON.stringify(secret))
    return writeReceipt(clock.now(), (fresh) => {
      let eligible = and(fresh, allowed)
      return [archived(eid, eligible), put(eid, value, true, eligible)]
    })
  }
  let storing = (plans: Stmt[]) => run([expireWrites(clock.now()), ...plans])
  return {
    // Two isolates asking at once each offer one; the first written wins and
    // both read it back.
    salt: async () => {
      if (salt) return salt
      let offer = crypto.getRandomValues(new Uint8Array(32))
      await run(put(SALT, await seal(SALT, base64(offer)), false))
      let [row] = await run(get(SALT))
      return salt = unbase64(await open(SALT, row.v))
    },
    resalt: async (was) => {
      await run(put(SALT, await seal(SALT, base64(was)), true))
      salt = was.slice()
    },
    read: async (eid) => {
      let [row] = await run(get(eid))
      return row ? await unseal(eid, row.v) : undefined
    },
    readMany: async (eids) => {
      let ids = [...new Set(eids)]
      let found = new Map<string, PromiseSettledResult<Sealed>>()
      for (let at = 0; at < ids.length; at += READ_LIMIT) {
        let rows = await run(getMany(ids.slice(at, at + READ_LIMIT)))
        let values = await Promise.allSettled(rows.map((r) => unseal(r.k, r.v)))
        rows.forEach((r, i) => found.set(r.k, values[i]))
      }
      return found
    },
    seal: async (eid, sealed, how) => {
      await storing(await sealing(eid, sealed, how?.reused))
    },
    sealMany: async (entries) => {
      let encrypted = await Promise.allSettled(
        entries.map(([eid, secret]) => sealing(eid, secret)),
      )
      let ready = encrypted.flatMap((r) =>
        r.status == 'fulfilled' ? r.value : []
      )
      let receipt: PromiseSettledResult<void> = {
        status: 'fulfilled',
        value: undefined,
      }
      try {
        if (ready.length) await storing(ready)
      } catch (reason) {
        // An individual statement may have refused an otherwise valid batch.
        // Ask each key on its existing receipt to recover the failing key's
        // own outcome. A transient transport failure already spent its retry
        // window and returns the same failure for each key in that request.
        if (!transient(reason)) {
          let results: PromiseSettledResult<void>[] = []
          for (let r of encrypted) {
            results.push(
              r.status == 'rejected' ? r : await storing(r.value).then(
                () => receipt,
                (reason): PromiseRejectedResult => ({
                  status: 'rejected',
                  reason,
                }),
              ),
            )
          }
          return results
        }
        receipt = { status: 'rejected', reason }
      }
      return encrypted.map((r) => r.status == 'rejected' ? r : receipt)
    },
    drop: async (eid) => {
      await run(
        writing(
          clock.now(),
          (fresh) => [archived(eid, fresh), removed(VAULT, eid, fresh)],
        ),
      )
    },
    trash: async () => {
      let rows = await run(select({
        cols: [col('k'), col('eid'), col('at'), col('v')],
        from: table(TRASH),
        order: [desc(col('rowid'))],
      }))
      return Promise.all(rows.map(async (r) => {
        let sealed = JSON.parse(await open(r.eid, r.v)) as Sealed
        return {
          id: r.k,
          eid: r.eid,
          at: Number(r.at),
          digest: sha256(String(r.v)),
          handle: sealed.handle,
          ...sealed.name ? { name: sealed.name } : {},
        }
      }))
    },
    past: async (id) => {
      let [row] = await run(select({
        cols: [col('eid'), col('v')],
        from: table(TRASH),
        where: eq(col('k'), val(id)),
      }))
      return row ? JSON.parse(await open(row.eid, row.v)) as Sealed : undefined
    },
    restore: async (id) => {
      let [row] = await run(select({
        cols: [col('eid')],
        from: table(TRASH),
        where: eq(col('k'), val(id)),
      }))
      if (!row) return false
      await run(writing(clock.now(), (fresh) => {
        let eligible = and(
          fresh,
          present(TRASH, val(id)),
          not(present(ERASED, val(row.eid))),
        )
        return [
          archived(row.eid, eligible),
          {
            t: 'insert',
            into: VAULT,
            cols: ['k', 'v'],
            q: select({
              cols: [col('eid'), col('v')],
              from: table(TRASH),
              where: and(eligible, eq(col('k'), val(id))),
            }),
            upsert: [{ on: [col('k')], set: { v: col('v', 'excluded') } }],
          },
          removed(TRASH, id, eligible),
        ]
      }))
      return true
    },
    purge: async (id) => {
      await run(removed(TRASH, id))
    },
    digests: async (eids) => {
      let out: [string, string][] = []
      for (let at = 0; at < eids.length; at += READ_LIMIT) {
        let ids = eids.slice(at, at + READ_LIMIT)
        let old = await run(select({
          cols: [col('eid'), col('v')],
          from: table(TRASH),
          where: among(col('eid'), ids.map(val)),
        }))
        let rows = await run(getMany(ids))
        out.push(
          ...old.map((r): [string, string] => [r.eid, sha256(r.v)]),
          ...rows.map((r): [string, string] => [r.k, sha256(r.v)]),
        )
      }
      return out
    },
    erase: async (eids) => {
      for (let at = 0; at < eids.length; at += 50) {
        let ids = eids.slice(at, at + 50).map(val)
        let now = clock.now()
        // A resend must not take what was sealed under a reused eid since.
        await run(writing(now, (fresh) => [
          {
            t: 'insert',
            into: ERASED,
            cols: ['k'],
            rows: ids.map((id) => [id]),
            upsert: [{}],
          },
          {
            t: 'delete',
            from: VAULT,
            where: and(fresh, among(col('k'), ids)),
          },
          {
            t: 'delete',
            from: TRASH,
            where: and(fresh, among(col('eid'), ids)),
          },
          {
            t: 'insert',
            into: WRITES,
            cols: ['k', 'at'],
            rows: ids.map((id) => [id, val(now)]),
            upsert: [{
              on: [col('k')],
              set: { at: col('at', 'excluded') },
              when: lt(col('at', WRITES), col('at', 'excluded')),
            }],
          },
        ]))
      }
    },
    eraseValues: async (values) => {
      for (let [eid, digests] of Map.groupBy(values, ([eid]) => eid)) {
        let named = new Set(digests.map(([, digest]) => digest))
        let kept = [
          ...await run(get(eid)),
          ...await run(select({
            cols: [col('v')],
            from: table(TRASH),
            where: eq(col('eid'), val(eid)),
          })),
        ].map((r) => r.v).filter((v) => named.has(sha256(v)))
        // Found by the value: a seal meanwhile moves the current one to trash.
        let gone = (from: string, k: string, v: string): Delete => ({
          t: 'delete',
          from,
          where: and(eq(col(k), val(eid)), eq(col('v'), val(v))),
        })
        if (kept.length) {
          await run(kept.flatMap((v) => [
            gone(VAULT, 'k', v),
            gone(TRASH, 'eid', v),
          ]))
        }
      }
    },
    all: async () => {
      let rows = await run(select({
        cols: [col('k'), col('v')],
        from: table(VAULT),
        where: ne(col('k'), val(SALT)),
      }))
      return Promise.all(
        rows.map(async (r) =>
          [r.k, JSON.parse(await open(r.k, r.v))] as [string, Sealed]
        ),
      )
    },
    rows: async () => {
      let found = await run(
        select({ cols: [col('k'), col('v')], from: table(VAULT) }),
      )
      return found.map((r) => [r.k, r.v] as [string, string])
    },
    restoreRows: async (rows) => {
      // Checked against the original key before anything is sent to D1.
      await vaultRowsOpen(rows, key)
      await setup()
      for (let tableName of [VAULT, TRASH, ERASED, WRITES, LOCK]) {
        if (
          (await run(
            select({ cols: [col('k')], from: table(tableName), limit: val(1) }),
          )).length
        ) {
          throw new Error('vault target is not empty')
        }
      }
      let plans: Stmt[] = []
      for (let at = 0; at < rows.length; at += 25) {
        plans.push({
          t: 'insert',
          into: VAULT,
          cols: ['k', 'v'],
          rows: rows.slice(at, at + 25).map(([k, v]) => [val(k), val(v)]),
        })
      }
      await run(plans)
    },
    lock: (eid, fn) =>
      held(eid, async () => {
        // The tables first, so the lease and each ask start once they stand.
        await setup()
        let me = crypto.randomUUID()
        let until = clock.now() + LEASE
        let failed: unknown
        for (let wait = 5;; wait = Math.min(wait * 2, 500)) {
          let now = clock.now()
          if (now >= until) {
            throw failed ?? new Error(`${eid} is locked elsewhere`)
          }
          // A resent ask is won again by its own holder, so one D1 did not
          // answer in time is asked again within the lease.
          try {
            let ask = take(eid, me, now + LEASE, now)
            if ((await run(ask, Math.min(until, now + retryFor))).length) break
            failed = undefined
          } catch (e) {
            if (!(e instanceof Expired) && !transient(e)) throw e
            failed = e
          }
          await sleep(wait, undefined, clock)
        }
        try {
          return await fn()
        } finally {
          await run({
            t: 'delete',
            from: LOCK,
            where: and(eq(col('k'), val(eid)), eq(col('holder'), val(me))),
          })
        }
      }),
  }
}
