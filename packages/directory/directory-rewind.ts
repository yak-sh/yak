// The directory put back to a recovery bookmark, standing above every revision
// it gave out before it answers anyone.
//
// A restore turns back everything the directory's file holds, its serving
// revision included, while the serving copy, the regional copies and every app
// store keep the newest revision they heard. So before the file moves, the
// restore takes a serving fence: a revision above every one given out, with
// every regional lease revoked. That revision and the lease epoch are kept in a
// bucket (@yaks/durable-object/rewind), beside the way back, and the instance
// that starts from the restored file commits at them first.
//
// Every start of the directory asks the bucket whether a restore is owed this.
// A bucket that does not answer cannot keep the directory down: it takes a new
// fence instead, which the copy grants above everything it granted before. The
// answer is still heard behind the requests, and reported if it never comes, is
// an error, or says the directory should have stayed shut.
import { Refused } from '@yaks/graph/errors'
import { minted } from '@yaks/graph'
import type { Bookmarked } from '@yaks/durable-object/bookmarks'
import {
  type Bucket,
  type Loaded,
  loadObject,
  patient,
} from '@yaks/blob/object'
import { Closed, type Handoff, handoff } from '@yaks/durable-object/rewind'
import { type Clock, system, within } from '@yaks/fp'
import type { DirectoryRestore } from '@yaks/store/store-recovery'

/** What was given out before a restore: the serving revision and the epoch of
 * the regional leases. */
export type Given = { revision: number; epoch: number }

/** The restore a directory's own file remembers. Without a revision, it was
 * asked for and the file never moved. */
export type RestoreMark = { id: string; revision?: number }

/** What the directory object lends its restore. */
export type RewindHost = {
  bucket: Pick<Bucket, 'get' | 'put' | 'delete' | 'list'>
  name: string
  clock?: Clock
  /** Records a wait for the bucket while the directory remains free. */
  confirming<T>(work: () => Promise<T>): Promise<T>
  mark(): RestoreMark | null
  /** Keep a mark durably, ahead of the restore that would undo it. */
  keep(mark: RestoreMark): Promise<void>
  /** The epoch of the regional leases now. */
  epoch(): number
  /** Run `write` under a serving fence, above every revision granted and with
   * every regional lease revoked. */
  fence<T>(write: (revision: number) => T | Promise<T>): T | Promise<T>
  /** Commit at `given` or above, in one transaction with `mark`. */
  stand(given: Partial<Given> & { revision: number }, mark?: RestoreMark): void
  /** The bookmark of where the file stands. */
  current(): Promise<string>
  /** Schedule the restore and restart the object. */
  move(bookmark: string): Promise<Response>
  /** Work no request waits for. */
  behind(work: Promise<void>): void
  failed(error: unknown, request: string): void
}

/** How long a start waits for the bucket before it takes a fence instead. */
export let CARRIED_WAIT = 1_500

/** How long the bucket's answer is still listened for once a start has taken
 * a fence without it. */
export let LATE_WAIT = 30_000

type Carried = { held: Handoff; given?: Given }

/** The restore of one directory object. */
export type DirectoryRewind = {
  /** Begin asking the bucket whether a restore is owed its revision. */
  look(): void
  /** Wait for the bucket's answer, for at most `CARRIED_WAIT` from the first
   * call. A request awaits this ahead of `settle`, so it can tell the bucket's
   * time from the directory's own. */
  heard(): Promise<void>
  /** Settle what a restore owes, before the directory answers anyone. */
  settle(): Promise<void>
  /** Put the directory back to `bookmark`, as the restore `id`. */
  restore(
    asked: { id: string; bookmark: string; by: string | null },
  ): Promise<Response>
  /** The restore `id`, or null when it never moved the file. */
  done(id: string): Promise<DirectoryRestore | null>
  /** Every restore asked for, newest first. */
  all(): Promise<DirectoryRestore[]>
}

let one = async function* (given: Given) {
  yield { rows: [given], count: 1 }
}

/** The restore of the directory `host` holds. */
export let directoryRewind = (host: RewindHost): DirectoryRewind => {
  let { bucket, name, clock = system } = host
  let pages = handoff(bucket, name, clock)
  let prefix = `.store-restores/${name}/`

  let read = async (): Promise<Carried | null> => {
    let held = await pages.read()
    if (!held) return null
    let given: Given | undefined
    if (held.count != null) {
      await pages.replay<Given>(held, (rows) => {
        given = rows[0]
        return Promise.resolve()
      })
    }
    return { held, given }
  }
  type Looked = { carried: Carried | null } | { error: unknown }
  let looked: Promise<Looked> | undefined
  // The settled restore's pages going, which a new restore's must not meet.
  let clearing: Promise<void> | undefined
  let look = () =>
    looked ??= read().then(
      (carried) => ({ carried }),
      (error) => ({ error }),
    )
  let waited: Promise<Looked | null> | undefined
  let answered = () => waited ??= within(look(), CARRIED_WAIT, clock)

  let unread = (error: unknown) => host.failed(error, 'read directory restore')
  // A slow answer the fence already covered is no failure.
  let late = async () => {
    let answer = await within(look(), LATE_WAIT, clock)
    if (!answer) {
      unread(new Error('The bucket did not say whether the directory moved'))
    } else if ('error' in answer) unread(answer.error)
    else if (answer.carried?.held.closed) {
      unread(new Error('The directory answered before it was reconciled'))
    }
  }

  let kept = (key: string) => loadObject(bucket, key, undefined, clock)
  let restoreOf = (object: Loaded | null): DirectoryRestore | null =>
    object ? JSON.parse(new TextDecoder().decode(object.bytes)) : null

  return {
    look: () => void look(),

    heard: async () => void await answered(),

    settle: async () => {
      let answer = await answered()
      if (!answer || 'error' in answer) {
        if (answer) unread(answer.error)
        else host.behind(late())
        await host.fence((revision) => host.stand({ revision }))
        return
      }
      if (!answer.carried) return
      let { held, given } = answer.carried
      if (held.closed) {
        // Asked again by the next request: the mark goes once it is reconciled.
        looked = waited = undefined
        throw new Closed('The directory was put back and is not yet reconciled')
      }
      // The mark was kept before the file moved, so a file that still has it
      // never moved, or has settled this restore already.
      if (host.mark()?.id != held.id) {
        if (given) {
          let mark = { id: held.id, revision: given.revision }
          host.stand(given, mark)
          await host.keep(mark)
        } else {
          // Cut off while it was kept, by a restore that never moved the file.
          await host.fence((revision) => host.stand({ revision }))
        }
      }
      clearing = pages.clear(held).catch((e) =>
        host.failed(e, 'clear directory restore')
      )
      host.behind(clearing)
    },

    restore: async ({ id, bookmark, by }) =>
      await host.fence(async (revision) => {
        await clearing
        await host.keep({ id })
        let restore: DirectoryRestore = {
          id,
          at: new Date(clock.now()).toISOString(),
          by,
          to: bookmark,
          from: await host.current(),
        }
        let bytes = new TextEncoder().encode(JSON.stringify(restore))
        await patient(() => bucket.put(prefix + id, bytes))
        await pages.save(id, one({ revision, epoch: host.epoch() }))
        return await host.move(bookmark)
      }),

    done: async (id) => {
      let mark = host.mark()
      if (mark?.id == id && mark.revision == null) return null
      return restoreOf(await host.confirming(() => kept(prefix + id)))
    },

    all: async () => {
      let { objects } = await host.confirming(() =>
        patient(() => bucket.list({ prefix }))
      )
      // Count the parallel reads as one wait, and leave decoding and sorting
      // in the directory's own time.
      let rows = await host.confirming(() =>
        Promise.all(objects.map(({ key }) => kept(key)))
      )
      return rows.map(restoreOf).filter((r) => r != null)
        .sort((a, b) => b.at.localeCompare(a.at))
    },
  }
}

/** The directory's half of `/restore`: a restore asked for, one asked after,
 * and, where it stands now, the restores before. Undefined where this
 * directory keeps no restores and only its bookmarks can answer. */
export let recoverDirectory = async (
  request: Request,
  { rewind, storage, restarts, revision }: {
    rewind: DirectoryRewind | undefined
    storage: Bookmarked
    /** whether the object can restart itself */
    restarts: boolean
    /** the revision the directory has committed */
    revision: () => number
  },
): Promise<Response | undefined> => {
  if (request.method == 'GET') {
    let id = new URL(request.url).searchParams.get('carried')
    if (!rewind) return
    if (id) {
      let done = await rewind.done(id)
      if (!done) throw new Error('The directory was not restored')
      return Response.json({ ...done, revision: revision() })
    }
    if (!storage.getCurrentBookmark) return
    return Response.json({
      from: await storage.getCurrentBookmark(),
      to: '',
      restores: await rewind.all(),
    })
  }
  let { bookmark, carry, by } = await request.json() as {
    bookmark?: unknown
    carry?: unknown
    by?: unknown
  }
  if (
    typeof bookmark != 'string' || !bookmark ||
    typeof carry != 'string' || !minted(carry)
  ) {
    throw new Refused('A directory restore takes a bookmark and an identity')
  }
  if (
    !rewind || !restarts || !storage.getCurrentBookmark ||
    !storage.onNextSessionRestoreBookmark
  ) {
    throw new Refused('This directory does not offer point-in-time recovery')
  }
  return await rewind.restore({
    id: carry,
    bookmark,
    by: typeof by == 'string' ? by : null,
  })
}
