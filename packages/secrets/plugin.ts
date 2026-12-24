// The graph plugin that finishes a secret's write, in two halves: a secret's
// value comes out of a write in its first phase, and goes into the vault once
// the write has committed, so nothing the graph keeps — storage, the journal,
// a broadcast, a backup — ever holds more than the handle.
//
// `normalize` is the first thing `apply()` does. It takes each written value
// and puts the secret's handle where the value was (./sentinel.ts): the handle
// the vault already keeps for that secret, so a new value is a rotation behind
// the same handle, or a new one for a secret written the first time. The value
// itself waits in this process's memory, keyed by the handle, and never on the
// bundle: a `$` key would ride the bundle through every phase, and the point is
// that no phase but this one sees it. The same hook reaches into a tool call's
// arguments, because `graph_apply` records what it was asked in the `call` row
// before it applies it — without this the value would land in the graph as the
// arguments of a call. A handle minted there is remembered for its secret, so the
// write the call goes on to make gets the same one.
//
// The bundle that writes a value, or carries a handle a value is waiting
// behind, is marked `provisional` (@yaks/effects) with a note saying the key is
// being saved. The batch commits with the handle and the mark.
//
// The other half is the same plugin's `effect` hook (`sealing` below). After
// the batch commits it seals each waiting value into the vault under the
// secret's entity id and removes the mark; a deleted secret is moved to the vault’s trash the same way. It is not an effect another process could run: the value
// is in this process's memory and nowhere else, which is the point, so the
// process that wrote it seals it. `apply()` waits for its effect hooks, so
// whoever wrote the value gets their answer once it is sealed and never sees
// the mark; only another reader in between does. A seal that fails says so on
// the secret: `provisional{note}` while a seal is being retried,
// `failed{reason}` when sealing was given up on.
//
// A secret a batch deletes, itself or by a cascade, or takes the component
// from, moves to the vault’s trash after the commit too, and nothing else is:
// which of those entities hold a secret is read inside the transaction while
// their rows still stand (`noting`), since after it a deleted entity is only a
// tombstone. Every other delete (an effect row the pool finished, a page, a
// person) asks the vault nothing.
//
// Nothing touches the vault inside the transaction. A vault may answer later
// (D1 on yaks.app) and a transaction may not wait for it (a Durable Object's
// commits the moment its body returns). A value a refused batch took, or one a
// call carried that never ran, is let go after a while rather than kept for the
// life of the process.

import { PROVISIONAL, type Write } from '@yaks/effects'
import type { Bundle, Eid, Hook, Plugin, Tx } from '@yaks/graph'
import { after, type Clock, each, isPromise, sleep, system } from '@yaks/fp'
import { dead, TOMBSTONE } from '@yaks/graph/bundle'
import { Refused } from '@yaks/graph/errors'
import { hook, type HookContext } from '@yaks/graph/plugin'
import { doomed, loosed } from '@yaks/graph/read'
import { sustainers, type Vocab } from '@yaks/vocab'
import { isOpRef } from './ref.ts'
import { secretEids } from './sealed.ts'
import { found as keptAt } from './reveal.ts'
import { handle, isHandle } from './sentinel.ts'
import type { Sealed, Vault } from './vault.ts'
import { concealedBundles, concealedRows } from './reads.ts'

export let SECRET = 'secret'
let HOLD_MS = 10 * 60_000
// What a reader is told while the value is on its way to the vault.
let SAVING = 'saving the key'
let SET = '[set]'

let obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v == 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : undefined

// A written value: a `secret` patch carrying a string that is not already a
// handle.
let plain = (v: unknown): string | undefined => {
  let value = obj(v)?.value
  return typeof value == 'string' && value != SET && !isHandle(value)
    ? value
    : undefined
}

// Which secret a bundle writes: the entity it names, or, for an alias not yet
// minted, the one its name derives. A bundle with neither gets a handle of its
// own.
let whose = (o: Record<string, unknown>): Eid[] => {
  let eid = obj(o.entity)?.eid
  let name = obj(o[SECRET])?.name
  let named = typeof name == 'string' ? secretEids(name) : []
  if (typeof eid != 'string' || eid.startsWith('$')) return named
  return named.includes(eid) ? [eid, ...named.filter((x) => x != eid)] : [eid]
}

// Every written secret inside a JSON value — a tool call's arguments carry
// whole bundles — replaced by whatever `to` answers for it, always in the same
// order, so one pass can find them and a second can swap them.
let walk = (
  v: unknown,
  to: (value: string, eids: Eid[]) => string | undefined,
): unknown => {
  if (Array.isArray(v)) return v.map((x) => walk(x, to))
  let o = obj(v)
  if (!o) return v
  let value = plain(o[SECRET])
  let now = value == null ? undefined : to(value, whose(o))
  let out = Object.fromEntries(
    Object.entries(o).map(([k, x]) => [k, k == SECRET ? x : walk(x, to)]),
  )
  if (now != null) out[SECRET] = { ...obj(o[SECRET]), value: now }
  return out
}

let args = (b: Bundle): unknown => obj(b.call)?.args

// The secrets inside a call's arguments, in the order `walk` visits them.
let inside = (called: unknown): [string, Eid[]][] => {
  let out: [string, Eid[]][] = []
  if (called != null) {
    walk(called, (value, eids) => void out.push([value, eids]))
  }
  return out
}

let writes = (b: Bundle): boolean =>
  plain(b[SECRET]) != null || inside(args(b)).length > 0

let addresses = (b: Bundle): Eid[] => [
  ...plain(b[SECRET]) != null || obj(b[SECRET])?.value == SET ? whose(b) : [],
  ...inside(args(b)).flatMap(([, eids]) => eids),
]

/** Whether a batch carries a secret's value — in a `secret`, or inside a
 * call's arguments — which only the vault may keep. A host that writes a
 * batch down before applying it (a write log) keeps none that does. */
export let carries = (bundles: unknown): boolean =>
  Array.isArray(bundles) &&
  bundles.some((b) => !!obj(b) && writes(b as Bundle))

// Values waiting to be sealed, per vault, in this process's memory: the plugin
// takes them out of a write and puts them in the vault once it commits — and
// a plugin built twice over one vault shares them.
type Holding = {
  waiting: Map<string, { value: string; eids: Eid[]; until: number }>
  minted: Map<Eid, { handle: string; until: number }>
}
let holdings = new WeakMap<Vault, Holding>()
let holding = (vault: Vault): Holding => {
  let h = holdings.get(vault)
  if (!h) holdings.set(vault, h = { waiting: new Map(), minted: new Map() })
  return h
}

let eidOf = (b: Bundle) => b.entity.eid

// The entities a batch deletes, and those it takes only the secret from.
let leaving = (bundles: Bundle[]) => ({
  killed: [...new Set(bundles.filter(dead).map(eidOf))],
  cleared: bundles.filter((b) => b[SECRET] === null).map(eidOf),
})

// The secrets each transaction takes out of the graph, by its attempt: noted
// inside it, while their rows stand, and dropped once it commits.
type Going = WeakMap<object, Map<Eid, unknown>>

// Note which of the entities a batch removes a secret from hold one now:
// those it deletes, everything a cascade deletes with them, those it may let
// go of (@yaks/graph `loosed`), and those it clears the component on. The seal
// drops a secret only once its entity is seen to go.
let noting = (vocab: Vocab, going: Going) =>
  hook(
    [
      SECRET,
      '$delete',
      TOMBSTONE,
      ...sustainers(vocab).map((p) => p.comp),
    ],
    (bundles, tx, _err, context?: HookContext) => {
      let at = context?.transaction
      let { killed, cleared } = leaving(bundles)
      if (!at) return bundles
      return after(
        killed.length ? doomed(tx, vocab, killed) : [],
        (gone) =>
          after(loosed(tx, vocab, bundles, gone), (loose) => {
            let eids = [...new Set([...gone, ...loose, ...cleared])]
            if (!eids.length) return bundles
            return after(tx.get(eids, [SECRET]), (found) => {
              let held = found.filter((b) => b[SECRET] != null)
              if (held.length) {
                going.set(
                  at,
                  new Map(held.map((b) => [eidOf(b), obj(b[SECRET])?.name])),
                )
              }
              return bundles
            })
          }),
      )
    },
  )

/** The plugin, over the vault its secrets are kept in, the door what it says
 * about a seal is written through — the graph's own `apply()`, trusted, since
 * `provisional` coming off is the host's word, never a client's — and the
 * graph's vocabulary, which says what a delete takes with it. The clock says
 * when a value held too long is let go, and waits out a vault's retry
 * (default the runtime's). */
export let secrets = (
  vault: Vault,
  write: Write,
  vocab: Vocab,
  clock: Clock = system,
): Plugin => {
  let { waiting, minted } = holding(vault)
  let going: Going = new WeakMap()

  // The handle for a secret being written: the one the vault keeps for it, the
  // one this process gave it moments ago, or a new one. The vault is asked
  // before anything commits, so a read it calls retryable is tried again
  // rather than refusing the write that carries the value.
  type Reader = Pick<Vault, 'read'>
  let handleOf = (eids: Eid[], source: Reader): string | Promise<string> =>
    !eids.length
      ? handle()
      : after(tried(() => keptAt(source, eids), clock), (kept) => {
        if (kept?.terms) {
          throw new Refused(
            'the vault keeps terms here, which no write changes',
          )
        }
        let h = kept?.handle ?? eids.map((eid) =>
          minted.get(eid)?.handle
        ).find(Boolean) ?? handle()
        if (!kept) {
          minted.set(eids[0], { handle: h, until: clock.now() + HOLD_MS })
        }
        return h
      })

  let hold = async (
    value: string,
    eids: Eid[],
    source: Reader,
  ): Promise<string> => {
    let h = await handleOf(eids, source)
    waiting.set(h, { value, eids, until: clock.now() + HOLD_MS })
    return h
  }

  // A handle a value is waiting behind, written for the secret it was held
  // for: the write a call goes on to make.
  let behind = (b: Bundle): boolean => {
    let h = obj(b[SECRET])?.value
    let held = typeof h == 'string' ? waiting.get(h) : undefined
    return !!held &&
      (!held.eids.length || whose(b).some((eid) => held.eids.includes(eid)))
  }

  let hide = (b: Bundle, source: Reader): Bundle | Promise<Bundle> => {
    let own = plain(b[SECRET])
    if (obj(b[SECRET])?.value == SET) {
      return after(handleOf(whose(b), source), (value) =>
        hide({
          ...b,
          [SECRET]: { ...obj(b[SECRET]), value },
        }, source))
    }
    let called = args(b)
    let found = inside(called)
    let mark = own != null || behind(b)
    if (!mark && !found.length) return b
    let asked = own == null ? found : [[own, whose(b)] as const, ...found]
    return Promise.all(asked.map(([value, eids]) => hold(value, eids, source)))
      .then(
        (hs) => {
          let i = own == null ? 0 : 1
          return {
            ...b,
            ...own == null
              ? {}
              : { [SECRET]: { ...obj(b[SECRET]), value: hs[0] } },
            ...!found.length ? {} : {
              call: {
                ...obj(b.call),
                args: walk(called, () => hs[i++]),
              },
            },
            // The graph keeps the handle and the vault the value, so a new
            // value behind a handle the graph already holds is still a write
            // (`$touch`, @yaks/graph unchanged.ts): the seal reads it.
            ...mark ? { [PROVISIONAL]: { note: SAVING }, $touch: true } : {},
          }
        },
      )
  }

  return {
    name: '@yaks/secrets',
    answerRows: (_ctx, query, rows) => concealedRows(vocab, query, rows),
    answer: (_ctx, bundles) => concealedBundles(bundles),
    // What `noting` reads: whether the entities a batch removes a secret from
    // hold one, and what points at those it deletes, read with the batch.
    wants: (bundles) => {
      let { killed, cleared } = leaving(bundles)
      return [
        ...killed.length || cleared.length
          ? [{ eids: [...killed, ...cleared], select: [SECRET] }]
          : [],
        ...killed.length
          ? [{
            about: killed,
            comps: [...new Set(vocab.deaths('cascade').map(([c]) => c))],
          }]
          : [],
      ]
    },
    hooks: {
      precondition: noting(vocab, going),
      effect: sealing(vault, write, clock, going),
      normalize: (bundles) => {
        let now = clock.now()
        for (let [h, w] of waiting) if (w.until < now) waiting.delete(h)
        for (let [e, m] of minted) if (m.until < now) minted.delete(e)
        if (
          !bundles.some((b) =>
            writes(b) || behind(b) || obj(b[SECRET])?.value == SET
          )
        ) return bundles
        return after(reading(vault, bundles, clock), (source) =>
          each(
            bundles,
            [] as Bundle[],
            (out, b) => after(hide(b, source), (one) => [...out, one]),
          ))
      },
    },
  }
}

// Run `step`, then `ok` or `no`, staying synchronous for a vault that is.
let settle = <S, T>(
  step: () => S | Promise<S>,
  ok: (done: S) => T | Promise<T>,
  no: (e: unknown) => T | Promise<T>,
): T | Promise<T> => {
  try {
    let r = step()
    return isPromise(r) ? r.then(ok, no) : ok(r)
  } catch (e) {
    return no(e)
  }
}

/** A failure the vault says trying again may cure: an error carrying
 * `retryable: true`, the flag the Workers runtime sets on its own (@yaks/d1's
 * vault sets it for the D1 errors Cloudflare documents as transient). */
export let retryable = (e: unknown): boolean =>
  !!e && typeof e == 'object' &&
  (e as { retryable?: unknown }).retryable === true

// How often a seal or a drop is tried, and how long it waits between tries:
// exponential backoff with jitter, as Cloudflare advises for D1 writes
// (https://developers.cloudflare.com/d1/best-practices/retry-queries/).
let TRIES = 5
let pause = (n: number, clock: Clock) =>
  sleep(
    Math.min(2_000, 50 * 2 ** n) * (0.5 + Math.random() / 2),
    undefined,
    clock,
  )

let told = (e: unknown) => e instanceof Error ? e.message : String(e)

// What `step` answers once it succeeds, tried again after a pause while it
// fails in a way the vault calls retryable, up to `TRIES` times in all;
// `again` hears each failure that will be tried again. The last failure is
// thrown.
let tried = <T>(
  step: () => T | Promise<T>,
  clock: Clock,
  again: (err: unknown) => unknown = () => {},
): T | Promise<T> => {
  let attempt = (n: number): T | Promise<T> =>
    settle(step, (done) => done, (err) => {
      if (!retryable(err) || n >= TRIES) throw err
      return after(again(err), () => pause(n, clock).then(() => attempt(n + 1)))
    })
  return attempt(1)
}

// A hosted vault can fetch the batch's existing handles in one trip while
// the directory holds its write turn. Apply still gives the addresses of
// each secret their usual priority, including its legacy address.
let reading = (vault: Vault, bundles: Bundle[], clock: Clock) => {
  if (!vault.readMany) return vault
  let eids = [...new Set(bundles.flatMap(addresses))]
  if (eids.length < 2) return vault
  return after(tried(() => vault.readMany!(eids), clock), (rows) => ({
    read: (eid: Eid) => {
      let row = rows.get(eid)
      if (row?.status == 'rejected') {
        if (retryable(row.reason)) return vault.read(eid)
        throw row.reason
      }
      return row?.value
    },
  }))
}

/**
 * The half that finishes a secret's write, over the vault the plugin holds its
 * values for: after the commit, each waiting value sealed under the secret's
 * entity id and the mark removed. A secret that goes — its entity, or its
 * component — is dropped from the vault, tried again the same way while the
 * vault calls the failure retryable; a drop that never lands is reported.
 *
 * A seal can fail two ways. One the vault calls {@link retryable} is expected:
 * the provisional mark says it is trying again, and the seal is tried
 * again here, while the value is still in memory and the writer is still
 * waiting; a later success removes the mark and its message. Anything else —
 * or a retryable failure that outlasts every try, so one failure can be both —
 * ends the operation: the provisional mark comes off, `failed{reason}` records
 * why sealing was given up on, and the original failure is rethrown for the
 * graph to report. Either way the value is gone, and the person gives it again.
 */
let sealing = (
  vault: Vault,
  write: Write,
  clock: Clock,
  going: Going,
): Hook => {
  let { waiting, minted } = holding(vault)
  let take = (
    handle: string,
    held: NonNullable<ReturnType<typeof waiting.get>>,
    name?: string,
  ): Sealed => {
    waiting.delete(handle)
    for (let address of held.eids) minted.delete(address)
    return {
      ...name ? { name } : {},
      handle,
      ...isOpRef(held.value) ? { op: held.value } : { value: held.value },
    }
  }
  let trying = (err: unknown) => ({
    [PROVISIONAL]: { note: 'Saving the key, trying again' },
    content: { body: `saving the key, trying again: ${told(err)}` },
  })
  let failed = (err: unknown) => ({
    [PROVISIONAL]: null,
    failed: { reason: `the key could not be saved: ${told(err)}` },
    content: null,
  })
  let saved = (b?: Bundle) => ({
    [PROVISIONAL]: null,
    ...b?.failed ? { failed: null } : {},
    ...b?.content ? { content: null } : {},
  })
  let marked = (eid: Eid, fields: Omit<Bundle, 'entity'>) => ({
    ...fields,
    entity: { eid },
  })
  let seal = (eid: Eid, comp: Record<string, unknown>, tx: Tx) => {
    let h = comp.value
    let held = typeof h == 'string' ? waiting.get(h) : undefined
    if (!held) {
      if (typeof h != 'string' || !isHandle(h)) return
      return after(vault.read(eid), (active) => {
        if (active?.handle == h || active?.terms) return
        return after(vault.trash(), (trash) => {
          let found = trash.find((v) => v.eid == eid && v.handle == h)
          return found ? tried(() => vault.restore(found.id), clock) : undefined
        })
      })
    }
    if (held.eids.length && !held.eids.includes(eid)) return
    let kept = take(h as string, held)
    let name = comp.name
    let put = (named?: string) =>
      vault.seal(eid, { ...kept, ...named ? { name: named } : {} })
    let mark = (fields: Omit<Bundle, 'entity'>) => write([marked(eid, fields)])
    // Sealed: the mark comes off, and with it any failure an earlier try, or
    // an earlier write, left on this secret.
    let sealed = () => after(tx.get([eid]), ([b]) => mark(saved(b)))
    return settle(
      () =>
        tried(
          () =>
            typeof name == 'string'
              ? put(name)
              : after(vault.read(eid), (was) => put(was?.name)),
          clock,
          (err) => mark(trying(err)),
        ),
      sealed,
      (err) =>
        after(
          mark(failed(err)),
          () => {
            throw err
          },
        ),
    )
  }
  // What a person allows of a credential (`terms`) is never at an address a
  // secret's name derives, and no graph delete reaches it.
  let drop = (eid: Eid, name: unknown) => {
    minted.delete(eid)
    let dropped = () => tried(() => vault.drop(eid), clock)
    return typeof name == 'string' && secretEids(name).includes(eid)
      ? dropped()
      : after(
        tried(() => vault.read(eid), clock),
        (kept) => kept?.terms ? undefined : dropped(),
      )
  }

  // Keep the ordered path for deletes, restores and writes that must look up
  // a name, and for two writes that can refer to the same kept value.
  let independent = (bundles: Bundle[], dropping?: Map<Eid, unknown>) => {
    let entries = new Map<Eid, [string, string]>()
    let handles = new Set<string>()
    let names = new Set<string>()
    for (let b of bundles) {
      let eid = b.entity.eid
      if (dead(b) || b[SECRET] === null) {
        if (dropping?.has(eid)) return
        continue
      }
      let comp = obj(b[SECRET])
      if (!comp) continue
      let { value, name } = comp
      if (typeof value != 'string' || typeof name != 'string') return
      let held = waiting.get(value)
      if (
        !held || held.eids.length && !held.eids.includes(eid) ||
        handles.has(value) || names.has(name) || entries.has(eid)
      ) return
      entries.set(eid, [value, name])
      handles.add(value)
      names.add(name)
    }
    if (entries.size > 1) {
      return [...entries].map(([eid, [handle, name]]) =>
        [eid, take(handle, waiting.get(handle)!, name)] as const
      )
    }
  }

  let many = async (entries: readonly (readonly [Eid, Sealed])[], tx: Tx) => {
    let rejected = (reason: unknown): PromiseRejectedResult => ({
      status: 'rejected',
      reason,
    })
    let confirmed: PromiseFulfilledResult<void> = {
      status: 'fulfilled',
      value: undefined,
    }
    let sealed = await settle(
      () =>
        tried(
          () => vault.sealMany!(entries),
          clock,
          (err) => write(entries.map(([eid]) => marked(eid, trying(err)))),
        ),
      (r) => r,
      (err) => entries.map(() => rejected(err)),
    )
    let final = await Promise.all(sealed.map((r, i) => {
      if (r.status == 'fulfilled' || !retryable(r.reason)) return r
      let [eid, value] = entries[i]
      let first = true
      return settle<void, PromiseSettledResult<void>>(
        () =>
          tried(
            () => {
              if (first) {
                first = false
                throw r.reason
              }
              return vault.seal(eid, value)
            },
            clock,
            (err) => write([marked(eid, trying(err))]),
          ),
        () => confirmed,
        rejected,
      )
    }))
    let eids = entries.map(([eid]) => eid)
    let current = new Map((await tx.get(eids)).map((b) => [b.entity.eid, b]))
    await write(final.map((r, i) => {
      let eid = eids[i]
      return marked(
        eid,
        r.status == 'fulfilled' ? saved(current.get(eid)) : failed(r.reason),
      )
    }))
    let errors = [
      ...new Set(
        final.flatMap((r) => r.status == 'rejected' ? [r.reason] : []),
      ),
    ]
    if (errors.length == 1) throw errors[0]
    if (errors.length > 1) {
      throw new AggregateError(errors, 'Some keys could not be saved')
    }
  }
  return (bundles, tx, _err, context) => {
    let held = context?.transaction && going.get(context.transaction)
    let entries = vault.sealMany && independent(bundles, held)
    if (entries) return many(entries, tx).then(() => bundles)
    return after(
      each(bundles, null as unknown, (_, b) => {
        let eid = b.entity.eid
        if (dead(b) || b[SECRET] === null) {
          return held?.has(eid) ? drop(eid, held.get(eid)) : null
        }
        let comp = obj(b[SECRET])
        return comp ? seal(eid, comp, tx) : null
      }),
      () => bundles,
    )
  }
}
