import { cookieValue } from '@yaks/platform/token'
import { FILED } from '@yaks/api/refuse'
import { mask } from '@yaks/query/core'
import { HOST_COOKIE } from './browser-cookie.ts'
// The directory answers every read itself, and a copy of its answers stands in
// when it stalls: publicDirectory for anonymous pages, signedDirectory for
// signed access, where a copied body stands only while the independent serving
// copy holds its revision current. Directory mutations fence that revision
// before committing, so cold and fenced copies wait for the directory.
import { type Fetcher } from '@yaks/platform/door'
import { reset } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import { background, defect, invocationKey } from '@yaks/workerd/defects'
import { inFlight } from './lib/shared.ts'
import { apart, elapsed, spanned } from '@yaks/workerd/hops'
import { waiting } from '@yaks/workerd/waits'
import {
  evicted,
  jittered,
  looped,
  opaque,
  retried,
} from '@yaks/durable-object/resets'
import {
  type Clock,
  once,
  type Resolvers,
  resolvers,
  sleep,
  system,
  type Turn,
  turns,
  waitFor,
  within,
} from '@yaks/fp'
import { setImmediate } from 'node:timers'
import { PAUSED, RETIRED, type Standing } from '@yaks/platform/serving-copy'
import type { FenceActivity, FenceWaits } from '@yaks/platform/fence'
import {
  PAGE_ROUTE,
  type Region,
  type RegionalDoor,
} from '@yaks/platform/regional-route'

export type ServingCopyDoor = {
  read?(key: string): Promise<{ revision: number; body: string } | null>
  /** A key's last answer, fenced or not (serving-copy.ts `kept`). */
  kept?(key: string): Promise<{ revision: number; body: string } | null>
  valid?(revision: number): Promise<boolean>
  current?(revision: number): Promise<boolean>
  publish?(revision: number, key: string, body: string): Promise<boolean>
  /** Many answers in one trip, each said as `publish` says it. */
  publishes?(answers: Filled[]): Promise<boolean[]>
  /** A fence newer than the copy's revision and than `committed`, and what
   * becomes of the answers from before it. */
  begin(committed?: number, standing?: Standing): Promise<number>
  /** The newest fence raised, committed or not. */
  revision?(): Promise<number>
  finish(revision: number): Promise<boolean>
  /** A failed mutation ends its fence at the directory's committed revision. */
  settle?(revision: number, committed: number): Promise<boolean>
  put(revision: number, key: string, body: string): Promise<boolean>
  get(key: string): Promise<string | null>
}
/** One answer for the copy: its revision, its key and its body. */
export type Filled = [revision: number, key: string, body: string]
export type ServingCopies = {
  idFromName(name: string): unknown
  get(
    id: unknown,
    options?: { locationHint: string },
  ): ServingCopyDoor & Partial<RegionalDoor>
}

export let regionalOf = (copies: ServingCopies | undefined, region: Region) => {
  let copy = copies?.get(copies.idFromName(`regional-route/${region}`), {
    locationHint: region,
  })
  if (
    !copy?.regionalRead || !copy.regionalPublish || !copy.regionalInvalidate
  ) return
  return copy as RegionalDoor
}
/** The copy's name. An object stands where it was first reached and never
 * moves (relocate.ts), so the copy beside the directory near Chicago (door.ts
 * `PLATFORM_OBJECT`) is a new name, first reached by the directory itself
 * (`handover`). */
export let COPY = 'public/ord'
/** The copy the directory fenced before it held a mark of which (`handover`). */
export let FORMER = 'public'

export let copyOf = (env: Pick<Env, 'SERVING_COPY' | 'CLOCK'>) => {
  let copies = env.SERVING_COPY
  let copy = copies?.get(copies.idFromName(COPY))
  return copy &&
    remembered(timedCopy(copy), toldTo(copies!), env.CLOCK ?? system)
}

/** The copy for a single Store, separate from the app's other Stores. */
export let appCopyOf = (
  copies: ServingCopies | undefined,
  store: string,
): ServingCopyDoor | undefined => {
  let copy = copies?.get(copies.idFromName(`app/${store}`))
  return copy && timedCopy({
    read: (key) => copy.read!(key),
    current: (revision) => copy.current!(revision),
    revision: () => copy.revision!(),
    settle: (revision, committed) => copy.settle!(revision, committed),
    begin: (committed) => copy.begin(committed, false),
    finish: (revision) => copy.finish(revision),
    put: (revision, key, body) => copy.put(revision, key, body),
    get: (key) => copy.get(key),
  })
}

// The directory moves to a new copy by retiring the one it fenced before, and
// raises no fence until that one is retired. Until then a Worker still on
// older code, reading the former copy, could be answered there at a revision
// the directory has moved past without fencing it. Retired, the former copy
// answers nobody (serving-copy.ts `RETIRED`), and it is retired by a call the
// copy on every code answers, as a deploy leaves it on older code a while. The new copy is reached at the
// same moment, from the directory, so it stands beside it: every Worker fills
// it only behind an answer of the directory's. `was` is the copy the directory
// last fenced, null when it has fenced none, and `moved` marks the handover
// done, so it happens once.
export let handover = (
  env: Pick<Env, 'SERVING_COPY' | 'CLOCK'>,
  previous: () => string | null,
  moved: () => void,
): ServingCopyDoor | undefined => {
  let copies = env.SERVING_COPY
  let copy = copyOf(env)
  if (!copies || !copy || previous() == COPY) return copy
  let ready = () => {
    let was = previous()
    if (was == COPY) return
    return inFlight(copies, 'handover', async () => {
      let wait = jittered(env.CLOCK ?? system)
      let former = was && copies.get(copies.idFromName(was))
      try {
        await Promise.all([
          former &&
          retried(() => former.begin(RETIRED - 1), true, moving, wait),
          copy.revision?.(),
        ])
        if (previous() != COPY) moved()
      } catch (e) {
        if (!moving(e)) defect(e, { request: 'serving copy handover' })
        throw e
      }
    })
  }
  return {
    ...copy,
    begin: async (at, standing) => {
      await ready()
      return await copy.begin(at, standing)
    },
  }
}

// Every read of the directory fills the copy behind its answer, and a page's
// requests read the same lines at the same revision again and again: each
// fill after the first is a trip into the copy that changes nothing, since it
// already holds that body at that revision (T-147833). So the copy's door
// remembers, for its binding, what this isolate told it, and tells it a line
// at a revision once. What it cannot see from here, a fence raised and
// lowered by another isolate or a line the copy trimmed, it learns again by
// telling once more after REFILL: a fill only ever spares a trip, and the
// copy still answers a stalled read only at a revision it holds current.
type Told = Map<string, [revision: number, at: number]>
let told = new WeakMap<ServingCopies, Told>()
let toldTo = (copies: ServingCopies) => {
  let held = told.get(copies)
  if (!held) told.set(copies, held = new Map())
  return held
}
/** How long a line told to the copy at a revision goes untold at it again. */
export let REFILL = 10_000
// The most lines remembered: as many as the copy holds (serving-copy.ts).
let LINES = 1000

let remembered = (
  copy: ServingCopyDoor,
  told: Told,
  { now }: Pick<Clock, 'now'>,
): ServingCopyDoor => {
  let holds = ([revision, key]: Filled) => {
    let was = told.get(key)
    return was?.[0] == revision && now() - was[1] < REFILL
  }
  // Whether the copy kept each answer: one it holds already is not sent.
  let tell = async (
    answers: Filled[],
    send: (unheld: Filled[]) => Promise<boolean[]>,
  ) => {
    let held = answers.map(holds)
    let unheld = answers.filter((_, n) => !held[n])
    if (!unheld.length) return held
    let kept = await send(unheld)
    unheld.forEach(([revision, key], n) => {
      if (!kept[n]) return
      told.delete(key)
      told.set(key, [revision, now()])
      if (told.size > LINES) told.delete(told.keys().next().value!)
    })
    let n = 0
    return held.map((h) => h || kept[n++])
  }
  // A fence this isolate raises or lowers empties the copy.
  let emptying =
    <A extends unknown[], T>(call: (...a: A) => Promise<T>) =>
    async (...a: A) => {
      try {
        return await call(...a)
      } finally {
        told.clear()
      }
    }
  let { publish, publishes, settle } = copy
  let one =
    (send: (...answer: Filled) => Promise<boolean>) =>
    async (...answer: Filled) =>
      (await tell([answer], async ([a]) => [await send(...a)]))[0]
  return {
    ...copy,
    ...publish && { publish: one(publish) },
    ...publishes && { publishes: (answers) => tell(answers, publishes) },
    ...settle && { settle: emptying(settle) },
    begin: emptying(copy.begin),
    put: one(copy.put),
  }
}

// Each call into the copy is a round trip to its object, summed on the
// request's tally as `copy_wait` (timing.ts). A fill behind an answer runs
// apart from it (hops.ts `apart`): the request never waits on it.
let timedCopy = (copy: ServingCopyDoor): ServingCopyDoor => {
  let timed = <T>(call: () => Promise<T>, what?: string) =>
    elapsed('copy_wait', call, what?.slice(0, 120))
  let { read, kept, valid, current, publish, publishes, revision, settle } =
    copy
  return {
    ...read &&
      { read: (key) => timed(() => copy.read!(key), `read ${mask(key)}`) },
    ...kept &&
      { kept: (key) => timed(() => copy.kept!(key), `kept ${mask(key)}`) },
    ...valid && { valid: (at) => timed(() => copy.valid!(at), `valid ${at}`) },
    ...current && { current: (at) => timed(() => copy.current!(at)) },
    ...publish && {
      publish: (at, key, body) => timed(() => copy.publish!(at, key, body)),
    },
    ...publishes && {
      publishes: (answers) => timed(() => copy.publishes!(answers)),
    },
    ...revision && { revision: () => timed(() => copy.revision!()) },
    ...settle && {
      settle: (at, committed) => timed(() => copy.settle!(at, committed)),
    },
    begin: (at, standing) =>
      elapsed('copy_fence_wait', () => copy.begin(at, standing)),
    finish: (at) => timed(() => copy.finish(at)),
    put: (at, key, body) => timed(() => copy.put(at, key, body)),
    get: (key) => timed(() => copy.get(key)),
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
// the directory is raising or holding a fence. If the copy has not confirmed,
// the directory cannot answer at the new revision.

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
      waits?: FenceWaits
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
  ): boolean | Promise<boolean>
}

/** How long an answer waits for the copy to lower a committed fence. */
export let LOWERED = 2_000

/** How long an answer waits on a fence a write of its directory is raising
 * or holding, which proves the revision once it stands. Below PAUSED: a copy
 * fenced that long answers from before the fence. */
export let RAISING = 4_000

/** Where a directory keeps the newest revision its copy has confirmed, so an
 * incarnation the runtime starts again knows it without asking the copy. */
export type Confirmed = {
  /** Undefined when it could not be read: the copy is asked again. */
  read(): number | undefined
  write(revision: number): void
}

/** The fences of one directory object, made with it. */
export let fenceTurns = (memory?: Confirmed): FenceTurns => {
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
    Resolvers<void> & { finish?: () => void }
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
    // proves it once it lands, so the wait follows either to RAISING. The
    // runtime can stall the copy's trip past LOWERED: the alarm's begin took
    // 2.7 s with no CPU (bug 658c431d, 2026-12-20 17:01).
    let pending = () => writing() || unlowered.has(revision)
    let heard = waitFor(proven, LOWERED, { clock }).then(async (seen) => {
      if (seen || !pending()) return seen
      await waitFor(
        () => proven() ?? (pending() ? null : true),
        RAISING - LOWERED,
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
              try {
                if (await lower(copy, revision, readCommitted, wait, mend)) {
                  down(revision, clock)
                }
              } finally {
                let attempt = unlowered.get(revision)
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
) => {
  try {
    // A copy at another revision is held by a newer write, or restarted.
    if (await retried(() => copy.finish(revision), true, moving, wait)) {
      return true
    }
  } catch (e) {
    if (!moving(e)) defect(e, { request: 'serving fence finish' })
  }
  await mend(copy, committed)
  return false
}

// What the runtime fails a call into the copy with while a deploy moves it.
// `begin` is sent again too: one whose answer was lost leaves a fence the
// next one supersedes, and the write commits under the newer revision. A
// copy still moving after `backoff`'s pauses fails the write, which commits
// nothing without its fence. A call refused as too deep (`looped`) never
// reached the copy: it took the depth of a request in flight beside the
// write, and is sent again the same way, once that request may have ended.
let moving = (e: unknown) => evicted(e) || opaque(e) || looped(e)

export let EPOCH = 'x-yak-directory-revision'
/** Legacy header for a fill that needs the directory to mend a fence. */
export let MEND = 'x-yak-mend'
/** The directory's serving-copy maintenance door. */
export let MEND_PATH = '/serving-copy/mend'
/** A cold or fenced signed read can outlast one full store retry sequence
 * (22.6 seconds of pauses plus the trips). */
export let FENCE_WAIT = 30_000
/** How long a read waits on the directory before asking the copy as well. A
 * far colo's healthy read takes 100 ms and more, so this sits beyond it: every
 * ask of the copy is trips of its own. Once a read of a request has gone this
 * long, the request's later reads ask at once. */
export let STALL = 250
/** How often a read the directory has not answered asks the copy again. */
export let LOOK = 1_000
/** The directory's door for many reads in one trip (Store `#reads`). */
export let READS = '/reads'
// What fits in one trip's address; what doesn't fit goes in another.
let ROOM = 8_000

// A task's worth of work, in which everything a page asks together is asked:
// callers that split on a shared answer resume at different depths of the
// same turn, so a microtask would see only the first of them. The next task,
// not a zero timer: a timer set five timers deep waits at least 4 ms (HTML's
// timer rule, which Deno keeps), and a request asks dozens of turns.
let turn = (then: () => void) => void setImmediate(then)

/** Reads a Worker invocation asks in one turn travel as one trip, with a
 * response body for each caller. A directory client can outlive its first
 * request (`directoryOf`), and a timing tally can span invocations. Each
 * queue belongs to the invocation that owns its response bodies. Outside an
 * invocation, or when the store answers 404 to the batch route, reads go
 * individually. */
export let gathered = (via: Fetcher): Fetcher => {
  type Asked = {
    req: Request
    q: string
    answer: (r: Response) => void
    fail: (e: unknown) => void
  }
  let queues = new WeakMap<object, [Asked[], Asked[]]>()
  let fetch = (req: Request) =>
    waiting('directory_batch_send_wait', () => via.fetch(req))
  let single = ({ req, answer, fail }: Asked) => fetch(req).then(answer, fail)
  // A batch can carry a refusal from an older store. The single-query door
  // can distinguish an invalid line from a word the store has yet to load.
  let refusedRead = ({ status, body }: ReadAnswer) =>
    status == 400 && ['Unknown', 'Unsupported'].includes(refusalName(body))
  let send = async (asked: Asked[]) => {
    if (asked.length == 1) return await single(asked[0])
    let url = new URL(READS, asked[0].req.url)
    for (let { q } of asked) url.searchParams.append('q', q)
    try {
      let r = await fetch(
        new Request(url, { headers: asked[0].req.headers }),
      )
      if (r.status == 404) {
        await r.body?.cancel()
        return void await Promise.all(asked.map(single))
      }
      if (!r.ok) {
        let body = await r.text()
        for (let { answer } of asked) answer(new Response(body, r))
        return
      }
      let answers = await elapsed(
        'directory_batch_body_wait',
        () => r.json() as Promise<ReadAnswer[]>,
        `reads of ${asked.length}`,
      )
      await Promise.all(asked.map(async (one, n) => {
        let { status, epoch, body } = answers[n]
        if (refusedRead(answers[n])) return await single(one)
        one.answer(
          new Response(body, {
            status,
            headers: {
              'content-type': 'application/json',
              ...epoch == null ? {} : { [EPOCH]: epoch },
            },
          }),
        )
      }))
    } catch (e) {
      for (let { fail } of asked) fail(e)
    }
  }
  let flush = (asked: Asked[]) => {
    let trip: Asked[] = [], room = ROOM
    for (let one of asked) {
      let size = encodeURIComponent(one.q).length + 3
      if (trip.length && size > room) {
        void send(trip)
        trip = [], room = ROOM
      }
      trip.push(one)
      room -= size
    }
    void send(trip)
  }
  return {
    fetch: (req: Request) => {
      let url = new URL(req.url)
      let q = url.searchParams.get('q')
      if (
        req.method != 'GET' || url.pathname != '/query' || q == null ||
        req.headers.has(MEND) || req.headers.has(PAGE_ROUTE)
      ) return via.fetch(req)
      let owner = invocationKey()
      if (!owner) return via.fetch(req)
      let queued = queues.get(owner)
      if (!queued) queues.set(owner, queued = [[], []])
      let at = queued[req.headers.has(EPOCH) ? 1 : 0]
      return new Promise<Response>((answer, fail) => {
        if (!at.length) {
          void waiting(
            'directory_batch_turn_wait',
            () => new Promise<void>((ready) => turn(ready)),
          )
            .then(() => flush(at.splice(0)))
        }
        at.push({ req, q, answer, fail })
      })
    },
  }
}

/** One line of a READS answer: what `/query` would have answered it. */
export type ReadAnswer = { status: number; epoch: string | null; body: string }

/** The READS answer for what `/query` answered each line. A reset is the
 * store's, not one line's, so it fails the whole trip: only the trip's answer
 * reaches the door that sends it again (door.ts `thrown`). */
export let readsAnswer = async (lines: Response[]): Promise<Response> => {
  for (let line of lines) if (await reset(line)) return line
  return Response.json(
    await Promise.all(lines.map(async (line): Promise<ReadAnswer> => ({
      status: line.status,
      epoch: line.headers.get(EPOCH),
      body: await line.text(),
    }))),
  )
}

export type ServingDirectoryOptions = {
  copy?: ServingCopyDoor
  time?: Clock
  public?: boolean
  /** A read that steers a write may fall back to an unfenced revision only. */
  currentFallback?: boolean
  used?: () => void
  copyFirst?: boolean
  regional?: { region: Region; door: RegionalDoor; spaces?: string }
}

/** The transport every directory client uses. Revisions travel with direct
 * reads too, including hosts without a serving-copy binding. */
export let servingDirectory = (
  via: Fetcher,
  options: ServingDirectoryOptions = {},
): Fetcher & { stale?: boolean } => {
  let direct: Fetcher = {
    fetch: (req) => {
      if (req.method != 'GET') return via.fetch(req)
      let headers = new Headers(req.headers)
      headers.set(EPOCH, '1')
      return via.fetch(new Request(req, { headers }))
    },
  }
  if (!options.copy) return gathered(direct)
  if (options.currentFallback) {
    let copy = options.copy
    return publicDirectory(
      direct,
      {
        ...copy,
        // A read that steers a write never stands on a kept answer.
        kept: undefined,
        read: async (key) => {
          let answer = await copy.read?.(key)
          return answer && await copy.current?.(answer.revision) ? answer : null
        },
      },
      options.time,
      options.used,
    )
  }
  if (options.copyFirst) {
    return signedDirectory(
      direct,
      options.copy,
      options.time,
      true,
      options.public,
      options.used,
    )
  }
  return options.public
    ? publicDirectory(direct, options.copy, options.time, options.used)
    : signedDirectory(direct, options.copy, options.time)
}

/** The directory's successful answers and refusals stand. A kept answer can
 * stand in for a stall or when the directory fails to answer. */
export let publicDirectory = (
  via: Fetcher,
  copy: ServingCopyDoor | undefined,
  time: Clock = system,
  used: () => void = () => {},
): Fetcher & { stale?: boolean } => {
  if (!copy) return via
  let reads = gathered(via)
  let late = false
  let door: Fetcher & { stale?: boolean } = {
    fetch: (req) => {
      if (req.method != 'GET') return via.fetch(req)
      let key = new URL(req.url).searchParams.get('q') ?? ''
      let headers = new Headers(req.headers)
      headers.set(EPOCH, '1')
      let direct = reads.fetch(new Request(req, { headers }))
      return new Promise<Response>((resolve, reject) => {
        type Kept = { body: string; revision?: number }
        let settled = false
        let cancel = () => {}
        let looking: Promise<Kept | null> | undefined
        let began = time.now()
        let held = () =>
          Promise.resolve().then(() =>
            copy.read
              ? copy.read(key)
              : copy.get(key).then((body) => body == null ? null : { body })
          ).catch(() => null)
        // A directory that has answered nobody for PAUSED is one the runtime
        // stopped running (serving-copy.ts), and a cold or fenced copy then
        // answers with the last row it took for the key.
        let kept = () =>
          copy.kept && time.now() - began >= PAUSED
            ? Promise.resolve().then(() => copy.kept!(key)).catch(() => null)
            : null
        let look = () =>
          looking ??= held().then(async (answer) => answer ?? await kept())
            .finally(() => looking = undefined)
        let stand = (answer: Kept | null) => {
          if (settled || !answer || req.signal.aborted) return false
          settled = true
          cancel()
          door.stale = true
          used()
          resolve(
            new Response(answer.body, {
              headers: answer.revision == null
                ? {}
                : { [EPOCH]: String(answer.revision) },
            }),
          )
          return true
        }
        // A failure can arrive before the first scheduled look. Check once,
        // within the head start, before handing that failure to the caller.
        let recover = async () => {
          if (settled || req.signal.aborted) return
          late = true
          stand(await within(look(), STALL, time))
        }
        let ask = (after: number) => {
          cancel = time.after(after, () => {
            if (settled || req.signal.aborted) return
            late = true
            void look().then((answer) => {
              if (!stand(answer) && !settled && !req.signal.aborted) ask(LOOK)
            })
          })
        }
        ask(late ? 0 : STALL)
        void direct.then(async (answer) => {
          cancel()
          if (answer.status >= 500) {
            await recover()
            if (settled && !answer.headers.has(FILED)) {
              defect(Error(`The public directory answered ${answer.status}`), {
                request: 'public directory read',
              }, { level: 'warning' })
            }
          }
          let stood = settled
          if (!stood) {
            settled = true
            cancel()
            resolve(answer)
          }
          let epoch = answer.headers.get(EPOCH)
          if (answer.ok && epoch != null && /^\d+$/.test(epoch)) {
            background(
              apart(() =>
                answer.clone().text().then((body) =>
                  copy.put(Number(epoch), key, body)
                )
              ).then(() => {}, () => {}),
            )
          }
          if (stood) {
            void answer.body?.cancel().catch(() => {})
          }
        }, async (e) => {
          cancel()
          await recover()
          if (!settled) {
            settled = true
            cancel()
            reject(e)
          } else if (!req.signal.aborted) {
            defect(e, { request: 'public directory read' }, {
              level: 'warning',
            })
          }
        })
      })
    },
  }
  return door
}

// This only excludes a possible identity; it grants no standing. A browser
// seal has no person. Signature verification still happens at the ordinary
// session door; malformed/unknown cookies conservatively take that door.
export let possiblePerson = (req: Request) => {
  let header = req.headers.get('cookie')
  if (!header) return false
  let token = cookieValue(header, HOST_COOKIE) ?? cookieValue(header)
  if (!token) return false
  try {
    let part = token.split('.')[0]
    let value = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')))
    return typeof value != 'object' || value == null || 'person' in value
  } catch {
    return true
  }
}

/** Public-only rendering, never a cookie's standing. */
export let anonymousRead = (req: Request) =>
  (req.method == 'GET' || req.method == 'HEAD') &&
  !possiblePerson(req) &&
  !['authorization', 'upgrade', 'x-yak-caller'].some((h) => req.headers.has(h))

export let anonymousPage = (req: Request) =>
  anonymousRead(req) &&
  !/\/(?:api|_web)(?:\/|$)|\/~/.test(new URL(req.url).pathname)

/** A request-scoped view of the directory that a stall cannot hang. The
 * directory's own answer stands, and is copied behind it. A copied body is
 * data, not authority: it answers only when the directory has not within the
 * deadline, and only while the copy holds its revision current, unfenced. Never
 * share this door across requests.
 *
 * A read that names nobody (`kept`) also stands, as `publicDirectory` does, on
 * the copy's kept row for its key once the directory has answered nobody for
 * PAUSED: the runtime stopped running it, and a fenced or cold copy holds
 * nothing current to answer with (serving-copy.ts). Such an answer is stale,
 * and says so (`stale`, `used`). */
export let signedDirectory = (
  via: Fetcher,
  copy: ServingCopyDoor | undefined,
  time: Clock = system,
  copyFirst = false,
  kept = false,
  used: () => void = () => {},
): Fetcher & { stale?: boolean } => {
  if (!copy) return via
  let reads = gathered(via)
  let late = false
  // What the last look saw is what the request is told, and what its report
  // says: a give-up that names no cause cannot be fixed.
  let unavailable = (why: string) =>
    new Response(`Serving authority unavailable: ${why}`, { status: 503 })
  let accept = async (revision: number, body: string) =>
    await current(copy, revision) === true
      ? new Response(body, { headers: { [EPOCH]: String(revision) } })
      : null
  // The copy takes a body of its own revision and no other, and a body of
  // its committed revision lowers a fence whose finish was lost. One it
  // refuses while still fenced at that revision is a fence no write may hold
  // any more, so the directory is asked to mend it.
  let filling: { answer: Filled; said: (kept: boolean) => void }[] = []
  let published = (answer: Filled) =>
    new Promise<boolean>((said, fail) => {
      if (!copy.publishes) {
        return void (copy.publish?.(...answer) ?? Promise.resolve(true))
          .then(said, fail)
      }
      if (!filling.length) {
        turn(() => {
          let held = filling.splice(0)
          void copy.publishes!(held.map((h) => h.answer)).then(
            (kept) => held.forEach((h, n) => h.said(kept[n])),
            // A copy that cannot take them is filled by the next reads.
            () => held.forEach((h) => h.said(true)),
          )
        })
      }
      filling.push({ answer, said })
    })
  let fill = async (
    req: Request,
    revision: number,
    key: string,
    body: string,
  ) => {
    if (await published([revision, key, body])) return
    if (await current(copy, revision) === true) return
    let repair = await via.fetch(
      new Request(new URL(MEND_PATH, req.url), {
        method: 'POST',
      }),
    )
    await repair.body?.cancel()
    if (repair.status == 404) {
      // An older directory can still mend behind its query door.
      let headers = new Headers(req.headers)
      headers.set(EPOCH, '1')
      headers.set(MEND, '1')
      await (await via.fetch(new Request(req, { headers }))).body?.cancel()
    }
    // A copy the directory mended takes the body it refused.
    await published([revision, key, body])
  }
  let door: Fetcher & { stale?: boolean } = {
    fetch: async (req) => {
      if (req.method !== 'GET') return via.fetch(req)
      let { signal } = req
      signal.throwIfAborted()
      let key = new URL(req.url).searchParams.get('q') ?? ''
      let began = time.now()
      // A copy read observes its revision and fence together. Many blobs
      // share the same routing row and need the directory on a miss.
      if (copyFirst && copy.read) {
        let answer = await within(copy.read(key), STALL, time).catch(() => null)
        signal.throwIfAborted()
        if (answer) {
          return new Response(answer.body, {
            headers: { [EPOCH]: String(answer.revision) },
          })
        }
      }
      return new Promise<Response>((resolve, reject) => {
        let settled = false
        let clear = () => {
          settled = true
          cancel()
          cancelDeadline()
          signal.removeEventListener('abort', abort)
        }
        let abort = () => {
          clear()
          reject(signal.reason)
        }
        let done = (answer: Response) => {
          if (settled) {
            void answer.body?.cancel()
            return
          }
          clear()
          resolve(answer)
        }
        // A directory silent for PAUSED is one the runtime stopped running:
        // a read that names nobody then stands on the copy's kept row.
        let standing = async () => {
          if (!kept || !copy.kept || time.now() - began < PAUSED) return false
          let answer = await copy.kept(key).catch(() => null)
          if (!answer || settled || signal.aborted) return false
          door.stale = true
          used()
          done(
            new Response(answer.body, {
              headers: { [EPOCH]: String(answer.revision) },
            }),
          )
          return true
        }
        let fallback = async () => {
          try {
            let answer = await copy.read?.(key)
            // A miss cannot turn a healthy but slow first read into a 503, and
            // a fenced copy is no answer: the directory read keeps waiting.
            if (answer && !settled) {
              let accepted = await accept(answer.revision, answer.body)
              if (accepted) done(accepted)
              if (accepted) return true
            }
          } catch { /* Wait for the directory on a cold or fenced miss. */ }
          return !settled && await standing()
        }
        // Asked again while the directory says nothing: a copy fenced now
        // answers once its fence has stood past PAUSED (serving-copy.ts).
        let cancel = () => {}
        let ask = (after: number) => {
          cancel = time.after(after, async () => {
            late = true
            if (!await fallback() && !settled) ask(LOOK)
          })
        }
        ask(late ? 0 : STALL)
        let headers = new Headers(req.headers)
        headers.set(EPOCH, '1')
        let last = 'the directory read is still pending'
        let cancelDeadline = time.after(
          FENCE_WAIT,
          () => done(unavailable(last)),
        )
        signal.addEventListener('abort', abort, { once: true })
        // One read of the directory: an answer that stands, a refusal
        // included, or why nothing can be confirmed yet.
        let look = async (): Promise<Response | string> => {
          let answer: Response, body: string
          // Read whole: a deploy that restarts the directory cuts off the
          // answer it was sending as well as the call it was taking.
          try {
            answer = await reads.fetch(new Request(req, { headers }))
            if (signal.aborted) {
              await answer.body?.cancel()
              return last
            }
            body = await waiting(
              'directory_body_wait',
              () =>
                spanned('body', () => answer.text(), mask(key).slice(0, 120)),
            )
          } catch (e) {
            if (!settled) await fallback()
            return `the directory did not answer: ${said(e)}`
          }
          if (signal.aborted) return last
          // A 5xx is the directory failing to answer for the moment, not
          // saying no: its own failure is reported where it happened.
          if (answer.status >= 500) {
            return `the directory answered ${answer.status}: ${message(body)}`
          }
          if (!answer.ok) return new Response(body, answer)
          let epoch = answer.headers.get(EPOCH)
          if (epoch == null || !/^\d+$/.test(epoch)) {
            return 'the directory answered with no revision'
          }
          // The directory is the authority, and its answer stands as read: a
          // write it has fenced but not yet committed is one this read came
          // before. The copy is filled behind the answer, for a stall to fall
          // back on (`fill`).
          background(
            apart(() => fill(req, Number(epoch), key, body)).catch(() => {}),
          )
          return new Response(body, { headers: { [EPOCH]: epoch } })
        }
        void (async () => {
          // A directory that cannot answer for a moment has said nothing: a
          // deploy moves it, and the runtime fails a call into it while it
          // moves. That is a wait, never an answer: reread with backoff,
          // bounded by FENCE_WAIT, while the copy may answer meanwhile.
          for (let pause = 10; !settled; pause = Math.min(pause * 2, 250)) {
            let answer = await look()
            if (settled) return
            if (typeof answer != 'string') return done(answer)
            last = answer
            // The pause names what the directory said, so a request deadline
            // that comes before FENCE_WAIT reports the cause too.
            await waiting(
              'directory_retry_wait',
              () => sleep(pause, signal, time),
              last,
            )
          }
        })().catch((e) => {
          defect(e, { request: 'signed directory read' })
          done(unavailable(said(e)))
        })
      })
    },
  }
  return door
}

// A failure's words, and a refusal body's `message` (@yaks/api), cut short:
// they ride in a sentence.
let said = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .slice(0, 300)
let refusalName = (text: string): string => {
  try {
    let { error } = JSON.parse(text)
    if (typeof error == 'string') return error
  } catch { /* Some older refusals are plain text. */ }
  return ''
}
let message = (text: string) => {
  try {
    let { message } = JSON.parse(text)
    if (typeof message == 'string') return said(message)
  } catch { /* not a refusal body: its text is the message */ }
  return said(text)
}

/** Whether the copy says a revision is current, or why it has not: a copy
 * that cannot answer, moving with a deploy, has not said so. */
let current = async (
  copy: ServingCopyDoor,
  revision: number,
): Promise<true | string> => {
  try {
    return await copy.valid?.(revision)
      ? true
      : `the serving copy does not hold revision ${revision} current`
  } catch (e) {
    return `the serving copy did not answer: ${said(e)}`
  }
}
