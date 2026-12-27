// A whole app store, or a space's Operator, put back to a moment (T-34507). Cloudflare keeps a SQLite
// Durable Object recoverable for thirty days: `getBookmarkForTime` names a
// point in that history, `onNextSessionRestoreBookmark` says which point the
// object wakes at next, and restarting it is what makes that happen now. The
// doors onto them are the object's own `/restore` (bookmarks.ts, answered by
// graph.ts for an app's store and build.ts for a space's Operator) and
// `/restart`; what is here is the order, the window, and the record.
//
// The order is the whole of it. Where the store stands right now is read and
// written down before anything moves, in the directory — a different object,
// which this recovery does not touch — so the restore can itself be undone by
// asking for a moment just before it. Without that the way back is a bookmark
// nobody kept, and "put it back" becomes a thing you get exactly one of.
//
// An app Store carries accepted sales across the rewind before it serves.
// An Operator uses the bookmark and restart alone.
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import type { Door } from '@yaks/durable-object/door'
import { evicted } from '@yaks/durable-object/resets'
import { APP_REWIND } from '@yaks/durable-object/bookmarks'
import type { Noted } from '@yaks/durable-object/notes'
import { KERNEL } from './meta.ts'
import { refuse, rejected } from '@yaks/tools/arguments'

/**
 * How far back a store can be put. Cloudflare's own window on a Durable
 * Object's SQLite — a fact about the runtime. This history window is
 * independent of trash, which remains recoverable until its owner purges it.
 */
export let WINDOW = 30 * 24 * 60 * 60_000

/** The oldest moment a store can still be put back to. */
export let oldest = (now = Date.now()) => new Date(now - WINDOW)

/** One restore, as the directory keeps it (directory.ts `restoreOf`). */
export type Restore = {
  /** When it was asked for — the moment to ask for to undo it. */
  at: string
  /** The requested target time, not the actual time of the chosen bookmark. */
  to: string
  /** Who asked. */
  by: string
  /** Where the store stood before it moved. */
  from: string
}

/**
 * The moment a caller asked for, or the refusal that names the window.
 *
 * Asking for a moment outside the thirty days is the commonest way this is
 * asked wrong — someone reaches for "last month" — so the refusal says what the
 * window is rather than that the answer was no. A time in the future is the
 * same mistake with the sign flipped, and it would otherwise quietly restore
 * to now, which is a no-op that reads as a success.
 */
export let moment = (said: string, now = Date.now()): Date => {
  let at = new Date(said)
  if (isNaN(at.getTime())) {
    throw refuse(
      'arguments',
      `at: ${said} is not a time — write it as 2026-09-06T14:20:00Z`,
    )
  }
  if (at.getTime() > now) {
    throw refuse(
      'arguments',
      `at: ${at.toISOString()} is in the future — a store can be put back, ` +
        'not forward',
    )
  }
  if (at.getTime() < now - WINDOW) {
    throw refuse(
      'arguments',
      `at: ${at.toISOString()} is outside the 30-day window — the oldest ` +
        `moment this store can be put back to is ${
          oldest(now).toISOString()
        }, and there is no copy of it before that`,
    )
  }
  return at
}

/** What a store put back by one of its own notes holds: every write up to
 * `last`, and where the moment asked for came inside a burst of writes, none
 * of those from `lacks` on. */
export type Holds = { last: string; lacks?: string }

/**
 * The bookmark for a moment: the store's own note for it, which is exact, or
 * the one Cloudflare finds, which may be early. A note says nothing across a
 * restore, since the notes made after the restored point went with it. One
 * older than the window can no longer be restored.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let at = new Date(50), now = new Date(100)
 * let noted = { bookmark: 'noted', last: 20, next: 60 }
 * let answer = { from: 'here', to: 'found', noted }
 * equal(chosen(answer, at, [], now), {
 *   to: 'noted',
 *   holds: { last: new Date(20).toISOString() },
 * })
 * let restored = [{ at: new Date(30).toISOString() }]
 * equal(chosen(answer, at, restored, now), { to: 'found' })
 * ```
 */
export let chosen = (
  { to, noted }: { to: string; noted?: Noted },
  at: Date,
  past: Pick<Restore, 'at'>[],
  now: Date,
): { to: string; holds?: Holds } => {
  if (!noted || noted.last < now.getTime() - WINDOW) return { to }
  let { bookmark, last, next = Infinity } = noted
  let crossed = past.some((r) => {
    let moved = Date.parse(r.at)
    return last <= moved && moved <= next
  })
  if (crossed) return { to }
  let iso = (ms: number) => new Date(ms).toISOString()
  return {
    to: bookmark,
    holds: { last: iso(last), ...next <= at.getTime() && { lacks: iso(next) } },
  }
}

// What the store's own door answered, or its refusal in the words it gave.
// The kernel flag rides on every one of these: `/restore` is not a route a
// client is answered at (graph.ts), and door.ts strips the flag off anything
// it is handed, so this is the only way it can ever be set.
/** What a restore asks an object through: its door, or the Operator's
 * (build-door.ts `operatorRecovery`). */
export type Restorable = Pick<Door, 'consume'>

/** One restore of the directory, as the bucket keeps it
 * (@yaks/directory/directory-rewind). */
export type DirectoryRestore = {
  id: string
  /** when it was asked for */
  at: string
  /** who asked */
  by: string | null
  /** the bookmark it was put back to */
  to: string
  /** the bookmark from just before it: the way back */
  from: string
}

type RecoveryAnswer = {
  from: string
  to: string
  noted?: Noted
  undo?: string
  orders?: number
  revision?: number
  restores?: DirectoryRestore[]
}

let asked = (
  store: Restorable,
  path: string,
  init?: RequestInit,
  replayable?: boolean,
) => {
  return store.consume(
    path,
    async (r) => {
      let body = await r.text()
      if (!r.ok) {
        let said = (() => {
          try {
            return (JSON.parse(body) as { message?: string }).message
          } catch {
            return ''
          }
        })()
        throw rejected(r.status, said || body)
      }
      return JSON.parse(body) as RecoveryAnswer
    },
    init,
    KERNEL,
    { replayable },
  )
}

/** Where a store stands right now: the bookmark that is its way back. Asking
 * is also the one question that proves the back end offers recovery at all. */
export let mark = (store: Restorable) => asked(store, '/restore')

/**
 * One restore, in the order that leaves a way out of it: read where the store
 * stands and the bookmark for the moment asked for, write that down, and only
 * then tell the object to wake up there.
 *
 * `write` is handed the record rather than making it, so the order this
 * function exists to hold is a thing a test can watch (recover_test.ts) and the
 * directory is somebody else's business (tools.ts stamps it).
 *
 * `exact` is the bookmark to restore, when one is known: an undo names the one
 * its restore recorded. Otherwise it is `chosen`, given the restores already
 * made (`past`).
 */
export let putBack = async (
  store: Restorable,
  write: (r: Restore) => Promise<void>,
  at: Date,
  by: string,
  now = new Date(),
  carrySales = false,
  exact?: string,
  receipt?: string,
  past: Pick<Restore, 'at'>[] = [],
): Promise<Restore & { undo: string; orders?: number; holds?: Holds }> => {
  let path = carrySales ? APP_REWIND : '/restore'
  let answer = await asked(
    store,
    exact ? path : `${path}?at=${encodeURIComponent(at.toISOString())}`,
  )
  let { from } = answer
  let { to, holds } = exact
    ? { to: exact, holds: undefined }
    : chosen(answer, at, past, now)
  if (!to) {
    throw refuse(
      'arguments',
      `No recovery point is available for ${at.toISOString()}. ` +
        'Try a later time.',
    )
  }
  let record: Restore = {
    at: now.toISOString(),
    to: at.toISOString(),
    by,
    from,
  }
  await write(record)
  if (carrySales) {
    return { ...record, holds, ...await carrying(store, to, receipt) }
  }
  let { undo = '' } = await asked(store, '/restore', {
    method: 'POST',
    body: JSON.stringify({ bookmark: to }),
    headers: { 'content-type': 'application/json' },
  })
  await restarted(store)
  return { ...record, undo, holds }
}

/**
 * The directory put back to an exact bookmark. It keeps its own way back in the
 * bucket and restarts under this request, so the answer is asked of the
 * instance that starts from the restored file, which has raised its revision by
 * the time it answers (@yaks/directory/directory-rewind).
 */
export let putDirectoryBack = async (
  store: Restorable,
  bookmark: string,
  by: string | null,
): Promise<{ id: string; from: string; to: string; revision?: number }> => {
  let id = mint()
  try {
    await asked(store, '/restore', {
      method: 'POST',
      body: JSON.stringify({ bookmark, carry: id, by }),
      headers: { 'content-type': 'application/json' },
    }, false)
  } catch (error) {
    if (!reset(error) && !evicted(error)) throw error
  }
  let { from, to, revision } = await asked(store, `/restore?carried=${id}`)
  return { id, from, to, revision }
}

let carrying = async (
  store: Restorable,
  bookmark: string,
  receipt?: string,
) => {
  let id = receipt ?? mint()
  let undo = ''
  try {
    let answer = await asked(store, APP_REWIND, {
      method: 'POST',
      body: JSON.stringify({ bookmark, carry: id, receipt }),
      headers: { 'content-type': 'application/json' },
    }, false)
    undo = answer.undo ?? ''
  } catch (error) {
    if (!reset(error) && !evicted(error)) throw error
  }
  let { orders } = await asked(store, `${APP_REWIND}?carried=${id}`)
  if (orders == null) throw new Error('The app store did not finish its rewind')
  return { undo, orders }
}

/**
 * The object restarted, so it wakes at the bookmark it was told now rather
 * than whenever it is next evicted. The restart resets it under the request
 * asking for it, so that request failing with the runtime's reset is the
 * answer; any other failure is one. It is never sent twice: a second would
 * restart the object that had just woken.
 */
let restarted = async (store: Restorable) => {
  try {
    await asked(store, '/restart', { method: 'POST' }, false)
  } catch (e) {
    if (!reset(e)) throw e
  }
}

/** The runtime's error for an object reset under a request. */
let reset = (e: unknown) =>
  e instanceof Error &&
  (e as Error & { durableObjectReset?: boolean }).durableObjectReset === true

/** The record as the directory holds it: one entity per restore, about the
 * app or the space whose Operator it put back, so a second restore never
 * overwrites the first one's way back. */
export let recorded = (
  of: { app: string } | { space: string },
  r: Restore,
  eid = '$restore',
): Bundle[] => [{
  entity: { eid },
  restored: { ...of, at: r.at, to: r.to, by: r.by, from_bookmark: r.from },
}]
