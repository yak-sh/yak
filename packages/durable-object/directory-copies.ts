// Names, timing and publication deduplication for serving copy RPCs.
import { type Clock, singleFlight, system } from '@yaks/fp'
import { mask } from '@yaks/query/core'
import { jittered, retried } from './resets.ts'
import { moving } from './directory-protocol.ts'
import { RETIRED, type Standing } from './serving-copy.ts'
import type { RegionalDoor } from './regional-door.ts'
import type { DirectoryIO } from './directory-io.ts'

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
  /** Lower the fence of a committed revision. Null: a newer fence stands, and
   * the copy cannot answer from before this revision. */
  finish(revision: number): Promise<boolean | null>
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

export let regionalOf = (
  copies: ServingCopies | undefined,
  region: string,
): RegionalDoor | undefined => {
  let copy = copies?.get(copies.idFromName(`regional-route/${region}`), {
    locationHint: region,
  })
  if (
    !copy?.regionalRead || !copy.regionalPublish || !copy.regionalInvalidate
  ) return
  return copy as RegionalDoor
}
/** The copy's name. An object stands where it was first reached and never
 * moves (relocate.ts), so the copy beside the directory near Chicago
 * (./children.ts `objects`) is a new name, first reached by the directory itself
 * (`handover`). */
export let COPY = 'public/ord'
/** The copy the directory fenced before it held a mark of which (`handover`). */
export let FORMER = 'public'

export type Copies = { SERVING_COPY?: ServingCopies; CLOCK?: Clock }
export type DirectoryCopies = {
  copyOf: (bindings: Copies) => ServingCopyDoor | undefined
  appCopyOf: (
    copies: ServingCopies | undefined,
    store: string,
  ) => ServingCopyDoor | undefined
  handover: (
    bindings: Copies,
    previous: () => string | null,
    moved: () => void,
  ) => ServingCopyDoor | undefined
}

// already holds that body at that revision (T-147833). So the copy's door
// remembers, for its binding, what this isolate told it, and tells it a line
// at a revision once. What it cannot see from here, a fence raised and
// lowered by another isolate or a line the copy trimmed, it learns again by
// telling once more after REFILL: a fill only ever spares a trip, and the
// copy still answers a stalled read only at a revision it holds current.
// Every read of the directory fills the copy behind its answer, and a page's
// requests read the same lines at the same revision again and again: each
// fill after the first is a trip into the copy that changes nothing, since it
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

export let directoryCopies = (
  { background, invocationKey, elapsed, defect }: Pick<
    DirectoryIO,
    'background' | 'invocationKey' | 'elapsed' | 'defect'
  >,
): DirectoryCopies => {
  let inFlight = singleFlight(invocationKey, background)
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
      ...valid &&
        { valid: (at) => timed(() => copy.valid!(at), `valid ${at}`) },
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

  let copyOf = (env: Copies): ServingCopyDoor | undefined => {
    let copies = env.SERVING_COPY
    let copy = copies?.get(copies.idFromName(COPY))
    return copy &&
      remembered(timedCopy(copy), toldTo(copies!), env.CLOCK ?? system)
  }

  /** The copy for a single Store, separate from the app's other Stores. */
  let appCopyOf = (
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
  let handover = (
    env: Copies,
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

  return { copyOf, appCopyOf, handover }
}
