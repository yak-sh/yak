// The directory's file copied, put back and reconciled while its Worker is held
// (./object-backup.ts `restoreHold`). Nothing here starts the directory, so a
// file its graph refuses to open can still be read or put back. Nothing else
// runs meanwhile: no write lands between the copy and the restore.
import { type Bucket, patient } from '@yaks/blob/object'
import type { Bookmarked } from '@yaks/durable-object/bookmarks'
import type { BackupStorage } from '@yaks/durable-object/backup'
import { handoff } from '@yaks/durable-object/rewind'
import { snapshot } from '@yaks/durable-object/snapshot'
import { freely } from '@yaks/durable-object/sql'
import { mint } from '@yaks/graph/mint'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Driver } from '@yaks/sql'
import { keyed } from '@yaks/sqlite/beside'
import type { DirectoryRestore } from '@yaks/store/store-recovery'
import { land, type Step } from './reconcile.ts'
import { stagedStore } from './restore-stores.ts'
import { reopen, shut } from './unreconciled.ts'

/** What the held door asks of the directory's object. */
export type DirectoryAsk =
  /** where the file stands, and the bookmark for a moment when one is named */
  | { op: 'bookmark'; at?: string }
  /** the whole file, as one instant */
  | { op: 'copy' }
  /** put the file back to a bookmark and restart */
  | { op: 'rewind'; bookmark: string }
  /** land pages of a reconciliation */
  | { op: 'land'; steps: Step[] }
  /** the reconciliation is done */
  | { op: 'finish' }

/** The directory's words and storage options, as its Worker opens it. */
export type DirectoryWords = (
  sql: Driver,
) => ReturnType<Parameters<typeof stagedStore>[1]>

export type HeldState = {
  storage: BackupStorage & { setAlarm(at: number): Promise<void> }
  abort?: (why: string) => void
}

// Past every lease epoch the file can have reached since its bookmark. A
// regional copy takes no fill from an epoch older than one it has heard.
let EPOCHS = 1_000_000_000

let KV = 'yak_kv'

// Names the running object, so a caller can tell that a rewind restarted it.
let instances = new WeakMap<object, string>()
let instance = (storage: object): string => {
  let id = instances.get(storage)
  if (!id) instances.set(storage, id = mint())
  return id
}

let rewound = async (
  state: HeldState,
  bucket: Pick<Bucket, 'get' | 'put' | 'delete' | 'list'>,
  bookmark: string,
): Promise<Response> => {
  let pitr = state.storage as Bookmarked
  if (!pitr.onNextSessionRestoreBookmark || !state.abort) {
    return Response.json({ refused: 'no point-in-time recovery here' }, {
      status: 409,
    })
  }
  // A file too damaged to name where it stands can still be put back.
  let from = await pitr.getCurrentBookmark?.().catch(() => '') ?? ''
  let restore: DirectoryRestore = {
    id: mint(),
    at: new Date().toISOString(),
    by: null,
    to: bookmark,
    from,
  }
  let bytes = new TextEncoder().encode(JSON.stringify(restore))
  await patient(() =>
    bucket.put(`.store-restores/${PLATFORM_STORE}/${restore.id}`, bytes)
  )
  // Kept before the file can move: should the hold be lifted early, a start
  // that finds this answers nobody (./directory-rewind.ts `settle`).
  await handoff(bucket, PLATFORM_STORE).close(restore.id)
  let undo = await pitr.onNextSessionRestoreBookmark(bookmark)
  // Answered first: the restart ends this call too.
  // Called on the state: the runtime refuses its method unbound.
  setTimeout(() => state.abort!('directory put back while held'), 100)
  return Response.json({ ...restore, undo })
}

/** Answer one ask over the object's storage. */
export let heldDirectory = async (
  state: HeldState,
  bucket: Pick<Bucket, 'get' | 'put' | 'delete' | 'list'>,
  words: DirectoryWords,
  ask: DirectoryAsk,
): Promise<Response> => {
  let { storage } = state, pitr = storage as Bookmarked
  switch (ask.op) {
    case 'bookmark': {
      let closed = !!(await handoff(bucket, PLATFORM_STORE).read())?.closed
      // The rewind undoes what was written before it, so the file is marked by
      // the first call its restarted object takes. A damaged one takes no mark.
      let marked = false
      if (closed) {
        try {
          shut(freely(storage))
          marked = true
        } catch { /* said in the answer */ }
      }
      return Response.json({
        instance: instance(storage),
        marked,
        // Whether an earlier run put it back and never finished.
        closed,
        // A file too damaged to say where it stands can still be put back.
        now: await pitr.getCurrentBookmark?.().catch(() => undefined),
        ...ask.at
          ? { at: await pitr.getBookmarkForTime?.(new Date(ask.at)) }
          : {},
      })
    }
    case 'copy': {
      // Held, nothing else writes: the file is read as it is, with none of the
      // triggers a serving store's copy leaves in it.
      let take = await snapshot(freely(storage, undefined, undefined, true), {
        isolated: true,
      })
      return take.refused != null
        ? Response.json({ refused: take.refused }, { status: 409 })
        : new Response(take.body)
    }
    case 'rewind':
      return await rewound(state, bucket, ask.bookmark)
    case 'land': {
      let sql = freely(storage)
      let graph = stagedStore(sql, () => words(sql)).graph()
      for (let step of ask.steps) await land(graph, step)
      return Response.json({ landed: ask.steps.length })
    }
    case 'finish': {
      let kv = keyed(freely(storage), KV)
      let was = JSON.parse(kv.get('regional-route-leases') ?? 'null')
      kv.set(
        'regional-route-leases',
        JSON.stringify({ epoch: (was?.epoch ?? 0) + EPOCHS, until: {} }),
      )
      kv.set('directory-fences', '[]')
      reopen(freely(storage))
      // The alarm came back with the file, and nothing scheduled it.
      await storage.setAlarm(Date.now())
      // Opens the directory. A restore that carries no revision has its next
      // start take a new fence, above every revision given out.
      let kept = handoff(bucket, PLATFORM_STORE)
      await kept.save(
        (await kept.read())?.id ?? mint(),
        (async function* () {})(),
      )
      return Response.json({ ok: true })
    }
  }
}
