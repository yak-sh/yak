// The serving copy's fence around a directory write and its confirmation.
import {
  type Clock,
  once,
  type Resolvers,
  resolvers,
  system,
  type Turn,
  turns,
  waitFor,
  within,
} from '@yaks/fp'
import type { ServingCopyDoor } from './directory-copies.ts'
import { jittered, retried } from './resets.ts'
import { moving } from './directory-protocol.ts'
import type { DirectoryIO } from './directory-io.ts'

export type FencePhase = 'queued' | 'copy begin' | 'regional fence' | 'write'
export type FenceActivity = {
  turn: number
  entry: string
  write: string
  stages: { phase: FencePhase; at: number; end?: number; revision?: number }[]
  step: (phase: FencePhase, revision?: number) => void
  end: () => void
}
type FenceObserver = {
  observe: () => {
    behind: (owner: FenceActivity | undefined) => void
    end: () => void
  }
}

/** A directory write refused at commit for holding a fence older than one
 * already committed. Nothing of it was written. */
export class Unfenced extends Error {
  // The writer's name is evidence, not a different fence failure.
  readonly fault = 'directory write lost its serving fence'

  constructor(what = 'Directory write') {
    super(`${what} lost its serving fence`)
  }
}

// The copy grants fences in order, but their answers resume the directory in
// any order, so a write can come back holding a revision older than one a
// concurrent write already committed under. Its commit refuses it, and it
// takes a fresh fence; only a write that keeps losing the race fails. A fence
// is asked for above the revision the directory holds committed: a copy can
// fall behind it, when an instance the runtime has replaced mends it from what
// it last knew, and a write never pays for that (T-134025).
//
// A write that dies leaves its fence up with nobody to lower it: the write
// failed at `begin` itself (the copy raised the fence, the answer was lost),
// or its isolate went with a deploy between `begin` and `finish`. A copy
// that restarts stands fenced at a revision no write holds, above any it
// granted (serving-copy.ts `LEASE`). `mend` lowers the copy's fence, at the
// revision the directory has committed, while no write of this object holds
// a fence: one that does may still commit above that revision, and lowers or
// mends the fence itself when it ends. A write that fails mends as it leaves, and a signed
// read whose answer the copy refuses at a revision it still fences asks the
// directory to mend (MEND), so a fence is up for as long as a write holds it
// and never longer. A refused write changed no answer the copy held, so it
// answers the writer while the copy mends in the background.
//
// A write holds its fence from the `begin` that raises it until it commits
// (`released`, the directory's commit hook) or fails, and not while its effects
// run after the commit: a wake's job runs in the effects of the write that
// fired it, for as long as the job takes, and a fence orphaned meanwhile is
// still lowered. A `begin` on its way holds whatever revision it will be
// answered, so no fence is lowered while one is.
//
// Writes take their fences in turn: each waits for the one before it to
// commit or fail before it asks for its own, so they commit in the order the
// copy granted their fences. Asked all at once, the answers resumed the
// directory in any order and a write could lose every try to newer ones
// committing ahead of it (T-165084). The turn ends at the commit, not with
// the effects after it, so an effect's own directory write takes the next one.
//
// A write whose request ends while it waits or writes never comes back to
// pass its turn or lower its fence: the turn passes on once it has gone
// unclaimed or been held for seconds (`turns`), and a turn gone so holds
// no fence `mend` must spare.
//
// The turns and fences belong to the directory object, never the isolate
// (`fenceTurns`). The runtime can reset an object and start the next one in the
// same isolate, as a deploy updating objects to new code does: a write of the
// reset object never comes back, and a turn it held in module state held
// every write of the next object for `turns`' five seconds, and kept `mend`
// from lowering the fence it left (bug 73244693, 2026-12-05 11:08 UTC).
//
// The directory answers nobody at a revision before the copy has lowered its
// fence there (`lowered`, which the Store's door awaits): a fence that stays
// up is then a write nobody has been told of, and a copy whose fence has
// stood past PAUSED answers from the revision before it (serving-copy.ts),
// unless the write could withdraw access: then it answers nobody (`standing`).
// That is what keeps reads answering when the runtime stops running the
// directory for minutes (T-7724). The wait is one trip to the copy beside
// the directory. The wait is bounded by LOWERED, or RAISING while a write of
// the directory is raising or holding a fence, or WRITTEN for the answer to a
// write. If the copy has not confirmed, the directory cannot answer at the new
// revision.

/** One directory object's fenced writes: `fenced` takes a turn and a fence
 * for a write, `released` ends one at its commit, and `mend` lowers a fence
 * no write of this object holds. */
export type FenceTurns = {
  fenced<T>(
    copy: ServingCopyDoor,
    write: (revision: number) => T | Promise<T>,
    committed: () => number,
    clock?: Clock,
    options?: {
      tries?: number
      activity?: FenceActivity
      waits?: FenceObserver
      /** The write can withdraw nobody's access, so the copy may answer from
       * before it while the directory is paused. */
      standing?: boolean
    },
  ): Promise<T>
  released(revision: number): void
  /** Start lowering a committed fence before its effects can read it. */
  committed(revision: number): void
  mend(copy: ServingCopyDoor, committed: () => number): Promise<void>
  /** Once the copy has lowered every fence committed so far, or LOWERED has
   * passed. Strict app copies already discarded the old revision at begin. */
  lowered(clock?: Clock): Promise<void> | undefined
  /** Confirm that the directory's copy cannot answer from before revision. */
  confirmed(
    revision: number,
    repair: () => Promise<void>,
    clock?: Clock,
    /** Told the stages of a wait that did not answer at once, in ms on its
     * clock from its start: `confirm_down` when the copy's revision rose past
     * it, `confirm_proven` when it was seen, `confirm_lapsed` when it ended
     * unproven. */
    stages?: (name: string, ms: number) => void,
    /** The longest it follows a fence on its way: RAISING, or WRITTEN for the
     * answer to a write. */
    most?: number,
  ): boolean | Promise<boolean>
}

/** How long an answer waits for the copy to lower a committed fence. */
export let LOWERED = 2_000

/** How long an answer waits on a fence a write of its directory is raising
 * or holding, which proves the revision once it stands. Below PAUSED: a copy
 * fenced that long answers from before the fence. */
export let RAISING = 4_000

/** How long a write's own answer waits so. A read that gives up has the copy
 * to answer it; a write has only its receipt, and has committed. Nobody has
 * been told of it meanwhile, so the copy may answer from before it. The
 * runtime can hold the copy's answer to a finish it ran at once: live, for
 * 5.8 s (bug d325d47d, 2027-01-01 18:27). Within the store door's wait for a
 * write (@yaks/store/door). */
export let WRITTEN = 15_000

/** Where a directory keeps the newest revision its copy has confirmed, so an
 * incarnation the runtime starts again knows it without asking the copy. */
export type Confirmed = {
  /** Undefined when it could not be read: the copy is asked again. */
  read(): number | undefined
  write(revision: number): void
}

/** The fences of one directory object, made with it. */
export let directoryFences = (
  { elapsed, background, apart, defect }: Pick<
    DirectoryIO,
    'elapsed' | 'background' | 'apart' | 'defect'
  >,
): (memory?: Confirmed) => FenceTurns => {
  let fenceTurns = (memory?: Confirmed): FenceTurns => {
    let raising = new Set<Turn>()
    let held = new Map<
      number,
      { turn: Turn; activity?: FenceActivity; finish: () => void }
    >()
    // No writer wakes another: each takes its turn on its own clock (@yaks/fp
    // `turns`), and reads the committed revision from storage in its own
    // request before asking the copy for a fence.
    let nextTurn = turns<FenceActivity>()
    // Committed fences the copy has not lowered yet, each lowered with the
    // ones below it.
    let unlowered = new Map<
      number,
      Resolvers<void> & { finish?: () => void; ended?: boolean }
    >()
    let forget = (revision: number) => {
      for (let [at, { resolve }] of unlowered) {
        if (at > revision) continue
        resolve()
        unlowered.delete(at)
      }
    }
    // The newest revision the copy cannot answer from before. It only ever
    // rises: a copy lowered at a revision answers from it or a newer one, a
    // fence raises it further, and a restarted copy stands fenced above it. So
    // it outlives the incarnation that learned it (`memory`): one the runtime
    // starts again, after a deploy or an idle eviction, otherwise repaired the
    // copy before its first answer, two trips to a copy that may be cold too,
    // and staging's took 3.1 s, past LOWERED (bug 658c431d, 2026-12-18 13:43).
    let seen: number | undefined
    let visible = () => (seen ??= memory?.read()) ?? 0
    // The waits of confirm() hear when down() raises the copy's revision, on
    // the clock the raising was called on: the stages a confirm reports.
    let risers = new Set<(to: number, at: number) => void>()
    let down = (revision: number, clock: Clock = system) => {
      if (revision > visible()) {
        seen = revision
        memory?.write(revision)
        for (let riser of risers) riser(revision, clock.now())
      }
      forget(revision)
    }
    let lowered = (clock: Clock = system) => {
      if (!unlowered.size) return
      let up = [...unlowered.values()].map((r) => r.promise)
      let top = Math.max(...unlowered.keys())
      return within(Promise.all(up), LOWERED, clock).then(() => forget(top))
    }
    let confirmed: FenceTurns['confirmed'] = (
      revision,
      repair,
      clock = system,
      stages,
      most = RAISING,
    ) => {
      if (visible() >= revision) return true
      // Measured on the wait's clock from its start: when the copy's revision
      // rose past this one, and when `proven` first saw it.
      let start = clock.now()
      let risen: number | undefined, proved: number | undefined
      let riser = (to: number, at: number) => {
        if (to >= revision) risen ??= at - start
      }
      risers.add(riser)
      // After a reset there may be no finish in flight. Repair the committed
      // revision before exposing it, including on a replay of a write receipt.
      let attempt = unlowered.get(revision)
      // Another request may lower the fence while its wake cannot reach this
      // request. Observe confirmation on this request's own clock too.
      let proven = () => {
        if (visible() < revision) return null
        proved ??= clock.now() - start
        return true
      }
      // A fence a write of this object is raising or holding proves the
      // revision once it is up (`down(floor)`), and the revision's own finish
      // proves it once it lands, so the wait follows either to `most`. A
      // shorter wait that gave up forgets the finish, which is still on its
      // way to this one. The runtime can stall the copy's trip past LOWERED:
      // the alarm's begin took 2.7 s with no CPU (bug 658c431d, 2026-12-20
      // 17:01).
      let pending = () =>
        writing() || unlowered.has(revision) || !!attempt && !attempt.ended
      let heard = waitFor(proven, LOWERED, { clock }).then(async (seen) => {
        if (seen || !pending()) return seen
        await waitFor(
          () => proven() ?? (pending() ? null : true),
          most - LOWERED,
          { clock },
        )
        return proven()
      })
      // An attempted repair can end while a newer write owns the fence. Only
      // proof of the revision or the full wait ends confirmation.
      let finished = (attempt?.promise ?? repair()).then(() =>
        visible() >= revision ? true : heard
      )
      return Promise.race([finished, heard]).then((done) => {
        risers.delete(riser)
        if (done === null && unlowered.get(revision) === attempt) {
          unlowered.delete(revision)
        }
        let ok = visible() >= revision
        let end = clock.now() - start
        if (!ok) stages?.('confirm_lapsed', end)
        else {
          if (risen != null) stages?.('confirm_down', risen)
          stages?.('confirm_proven', proved ?? end)
        }
        return ok
      })
    }
    let writing = () => {
      for (let turn of raising) if (!turn.gone()) return true
      for (let { turn } of held.values()) if (!turn.gone()) return true
      return false
    }

    // The directory committed a write under this fence: it holds it no longer,
    // and the next write takes its turn.
    let released = (revision: number) => {
      let owner = held.get(revision)
      owner?.activity?.end()
      owner?.turn.end()
      held.delete(revision)
      if (!unlowered.has(revision)) {
        unlowered.set(revision, { ...resolvers(), finish: owner?.finish })
      }
    }
    let committed = (revision: number) => unlowered.get(revision)?.finish?.()

    // Lower an orphaned fence, if there is one. Never throws: a copy that
    // cannot answer is mended by the next read that finds the fence.
    let mend = async (copy: ServingCopyDoor, committed: () => number) => {
      try {
        if (writing()) return
        let revision = await copy.revision?.()
        if (revision == null || writing()) return
        let at = committed()
        if (!await copy.settle?.(revision, at)) return
        // During a deploy, an older copy can settle a forward repair without
        // moving its revision. Confirm that the repair took before relying on it.
        if (at > revision && (await copy.revision?.() ?? -1) < at) return
        down(at)
      } catch (e) {
        if (!moving(e)) defect(e, { request: 'serving fence mend' })
      }
    }

    let fenced: FenceTurns['fenced'] = async (
      copy,
      write,
      readCommitted,
      clock = system,
      { tries = 4, activity, waits, standing = false } = {},
    ) => {
      let wait = jittered(clock)
      let failed = true
      let watching = waits?.observe()
      let turn = nextTurn(activity, watching?.behind)
      try {
        try {
          await elapsed('fence_turn_wait', () => turn.ready)
        } finally {
          watching?.end()
        }
        for (;; tries--) {
          raising.add(turn)
          activity?.step('copy begin')
          let revision: number
          let finish = once(() =>
            background(
              apart(async () => {
                let attempt = unlowered.get(revision)
                try {
                  await lower(
                    copy,
                    revision,
                    readCommitted,
                    wait,
                    mend,
                    () => down(revision, clock),
                  )
                } finally {
                  attempt ??= unlowered.get(revision)
                  if (attempt) attempt.ended = true
                  attempt?.resolve()
                  unlowered.delete(revision)
                }
              }),
            )
          )
          try {
            let floor = 0
            revision = await retried(
              () => copy.begin(floor = readCommitted(), standing || 'withheld'),
              true,
              moving,
              wait,
            )
            // A later fence drops standing answers older than its commit floor.
            down(floor, clock)
            held.set(revision, { turn, activity, finish })
          } finally {
            raising.delete(turn)
          }
          let out
          try {
            out = await write(revision)
          } catch (e) {
            if (!(e instanceof Unfenced) || tries <= 1) throw e
            continue
          } finally {
            // A write that lost keeps its turn for its next try.
            held.delete(revision)
          }
          failed = false
          // Mover batches and writes that defer effects finish through this
          // path; writes observing a commit have already asked the copy.
          finish()
          return out
        }
      } finally {
        activity?.end()
        turn.end()
        if (failed) background(apart(() => mend(copy, readCommitted)))
      }
    }

    return { fenced, released, committed, mend, lowered, confirmed }
  }

  let lower = async (
    copy: ServingCopyDoor,
    revision: number,
    committed: () => number,
    wait: ReturnType<typeof jittered>,
    mend: FenceTurns['mend'],
    down: () => void,
  ) => {
    try {
      let done = await retried(() => copy.finish(revision), true, moving, wait)
      // A copy past this revision (null) is held by a newer write, or
      // restarted. It cannot answer from before the revision, which confirms
      // it now: the newer write's own begin can be seconds from answering
      // (bug d325d47d, 2027-01-01 15:29). Its fence may still be orphaned.
      if (done !== false) down()
      if (done) return
    } catch (e) {
      if (!moving(e)) defect(e, { request: 'serving fence finish' })
    }

    await mend(copy, committed)
  }

  return fenceTurns
}
