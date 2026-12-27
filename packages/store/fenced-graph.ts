// The graph hooks and the `apply` a store whose answers are copied writes
// under. A write commits only under a serving fence, which the host raises on
// its copy, unless nothing it commits is read by an authorization a copied
// answer gives (./fencing.ts).
//
// A directory write is tried under no fence when what it names raises none,
// and run again under a fence when it commits what does (`Unraised`): a rule
// can write more than its request names, such as the directory index's marks
// on a receipt's app and space. A word declared with no `fence` then costs
// that write a fence, never the write itself. So the receipts each hour's
// first use writes, and the runs the directory's effects leave, hold back no
// serving check.
//
// A request a plugin decides inside the write carries none of the rows it
// writes until it runs, so what it will decide is foreseen first, by a read
// of committed state outside any transaction (@yaks/graph `foreseen`). One
// foreseen to name what a copied line does takes its fence before it writes.
// Trying it under no fence instead would cost the fence a wait: a transaction
// rolled back still holds the object's output until storage confirms the
// commit it opened, the fence's `begin` included (workerd `transactionSync`
// notes a write before its savepoint). A request that always withdraws or
// gives access (the host's `decides`) fences from the start.
//
// A write that says only what is stored commits nothing (@yaks/graph
// `unchanged`), so it raises no fence either: it is foreseen the same way, and
// its transaction finds out if a write since has made it a change.
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type ServingCopyDoor,
  Unfenced,
} from '@yaks/durable-object/directory-copy'
import { after, isPromise } from '@yaks/fp'
import {
  type ApplyOpts,
  type Bundle,
  type Eid,
  foreseen,
  type Graph,
  type Plugin,
  REQUESTS,
} from '@yaks/graph'
import { comps, dead, TOMBSTONE } from '@yaks/graph/bundle'
import { hook } from '@yaks/graph/plugin'
import { doomed } from '@yaks/graph/read'
import type { Vocab } from '@yaks/vocab'
import { fences, fenceWords, fenceWrite } from './fencing.ts'

/** The revision of a write that holds no fence and commits nothing a copy
 * must hear of: a dry run, or a store with no copy. */
export let NONE = -1
// A write no authorization reads.
let UNREAD = -2
// A hold on a space's budget: a `held` spend the directory's own transaction
// refuses past the budget, and what that rule commits with it, or the hourly
// meter's readings and month turns (./fencing.ts `hold`).
let HOLD = -3

/** What the writes under way in one object are fenced by. */
export type FenceScope = {
  /** the revision an `apply` commits under, or why it holds none */
  write: AsyncLocalStorage<number>
  /** the revision a synchronous batch of writes shares */
  batch: AsyncLocalStorage<number>
  /** the fences raised for writes foreseen to withdraw nobody's access, under
   * which the copy may stand on earlier answers (./fencing.ts `keeps`). Kept
   * by the object, not by a graph: a write that waited for its fence while the
   * store composed again commits through the graph that stands by then. */
  keeping: Set<number>
  /** the revision the work running now commits under */
  at: () => number | undefined
}

export let fenceScope = (): FenceScope => {
  let write = new AsyncLocalStorage<number>()
  let batch = new AsyncLocalStorage<number>()
  return {
    write,
    batch,
    keeping: new Set(),
    at: () => batch.getStore() ?? write.getStore(),
  }
}

type Written = Bundle[] | Promise<Bundle[]>

/** A store's hooks and its fenced `apply`: `run` is the write itself. */
export type FencedGraph = {
  plugin: Plugin
  apply: (
    graph: Graph,
    bundles: Bundle[],
    opts: ApplyOpts | undefined,
    run: () => Written,
  ) => Written
}

type Host = {
  scope: FenceScope
  /** the copy to fence, where the store has one */
  copy: () => ServingCopyDoor | undefined
  /** runs `write` in its turn, once `copy` stands fenced at its revision;
   * `standing` where it can withdraw nobody's access */
  fenced: (
    copy: ServingCopyDoor,
    write: (revision: number) => Written,
    name: string,
    standing?: boolean,
  ) => Promise<Bundle[]>
  /** the revision the store holds committed */
  committed: () => number
}

/** A write raised no serving fence and committed what a copied line names.
 * Nothing of it was written. */
class Unraised extends Error {}

// `write`, else `fence` when it committed nothing for want of a fence.
let refenced = (write: () => Written, fence: () => Promise<Bundle[]>) => {
  let raise = (e: unknown) =>
    e instanceof Unraised ? fence() : Promise.reject(e)
  try {
    let out = write()
    return isPromise(out) ? out.catch(raise) : out
  } catch (e) {
    if (e instanceof Unraised) return fence()
    throw e
  }
}

// `guess`, or `otherwise` where it fails. Answered at once where storage is,
// so writes take their turns in the order they came.
let guessed = (
  guess: () => boolean | Promise<boolean>,
  otherwise: boolean,
): boolean | Promise<boolean> => {
  try {
    let out = guess()
    return isPromise(out) ? out.catch(() => otherwise) : out
  } catch {
    return otherwise
  }
}

let CORE = new Set<string>(REQUESTS)
// Whether a plugin decides a request of this batch inside the write.
let deciding = (bundles: Bundle[]) =>
  bundles.some((b) => Object.keys(b).some((k) => k[0] == '$' && !CORE.has(k)))

// The entities a batch deletes.
let killed = (bundles: Bundle[]): Eid[] => [
  ...new Set(bundles.filter(dead).map((b) => b.entity.eid)),
]

/** An app store's: every write is fenced once the store has a copy. */
export let appFence = (
  vocab: Vocab,
  host: Host & {
    /** keeps the revision, in the commit's own transaction */
    commit: (revision: number) => void
  },
): FencedGraph => {
  let { scope, copy, committed } = host
  return {
    plugin: {
      name: 'yak/app-serving-fence',
      hooks: {
        commit: (bundles) => {
          if (!copy() || scope.batch.getStore() != null) return bundles
          let at = scope.write.getStore()
          if (at === NONE) return bundles
          if (at == null) {
            throw new Unraised('App write needs its serving fence')
          }
          if (at <= committed()) throw new Unfenced('App write')
          host.commit(at)
          return bundles
        },
      },
    },
    apply: (_graph, bundles, opts, run) => {
      if (opts?.branch != null || scope.batch.getStore() != null) return run()
      // A dry run rolls back before its commit, so it takes no fence; its
      // commit hooks still run when a plugin can't rehearse it.
      if (opts?.check) return scope.write.run(NONE, run)
      let fenced = () => {
        let door = copy()
        if (!door) return Promise.resolve(run())
        return host.fenced(
          door,
          (at) => scope.write.run(at, run),
          fenceWrite(vocab, bundles),
        )
      }
      return copy() ? fenced() : refenced(run, fenced)
    },
  }
}

/** The directory's: a write is fenced by what its words declare. */
export let directoryFence = (
  vocab: Vocab,
  host: Host & {
    /** the requests that fence from the start, whatever they decide */
    decides: readonly string[]
    /** keeps the revision and the words written under it, in the commit's own
     * transaction, and lets the fence's turn go */
    commit: (revision: number, words: string[]) => void
  },
): FencedGraph => {
  let { scope } = host, { keeping } = scope
  let words = fences(vocab)
  // The entities an UNREAD write deletes, by its transaction, once read in it
  // to hold nothing an authorization reads.
  let unheld = new WeakMap<object, Set<Eid>>()
  let decided = (bundles: Bundle[]) =>
    bundles.some((b) => host.decides.some((request) => request in b))
  // Whether a write raises no fence (in a budget hold, with `held`), by what
  // its words declare.
  let unfenced = (bundles: Bundle[], held?: boolean) =>
    !decided(bundles) && words.unfenced(bundles, held)

  let plugin: Plugin = {
    name: 'yak/serving-fence',
    hooks: {
      // What an UNREAD write deletes, cascades included, is read while it
      // stands.
      precondition: hook(
        ['$delete', TOMBSTONE],
        (bundles, tx, _err, context) => {
          let at = context?.transaction, gone = killed(bundles)
          if (!at || !gone.length || scope.write.getStore() !== UNREAD) {
            return bundles
          }
          return after(
            doomed(tx, vocab, gone),
            (all) =>
              after(tx.get(all), (rows) => {
                if (words.unheld(rows)) unheld.set(at, new Set(all))
                return bundles
              }),
          )
        },
      ),
      commit: (bundles, _tx, _err, context) => {
        // A mover's retired vocabulary has its own graph, sharing these hooks
        // and the synchronous batch's serving fence.
        let revision = scope.at()
        if (revision === NONE) return bundles
        if (revision === HOLD && unfenced(bundles, true)) return bundles
        if (revision === UNREAD || revision === HOLD) {
          let read = context?.transaction && unheld.get(context.transaction)
          let rest = bundles.filter((b) => !read?.has(b.entity.eid))
          if (unfenced(rest)) return bundles
          let named = rest.flatMap((b) =>
            dead(b) ? ['$delete'] : comps(b).map(([n]) => n)
          )
          throw new Unraised(`An unfenced write committed ${named}`)
        }
        if (revision == null || revision < host.committed()) {
          throw new Unfenced()
        }
        // A rule can write more than its request named. What may withdraw
        // access commits only once the copy has dropped its earlier answers.
        if (keeping.has(revision) && !words.keeps(bundles)) {
          throw new Unraised(
            'A write that may withdraw access kept earlier answers',
          )
        }
        host.commit(revision, fenceWords(vocab, bundles))
        return bundles
      },
    },
  }

  let apply: FencedGraph['apply'] = (graph, bundles, opts, run) => {
    let under = (revision: number) => scope.write.run(revision, run)
    let batch = scope.batch.getStore()
    if (batch != null) return under(batch)
    let copy = opts?.check ? undefined : host.copy()
    if (!copy) return under(NONE)
    // Effects may themselves write the directory and acquire a newer fence.
    // Only explicit synchronous mover batches reuse an epoch.
    let raise = (standing: boolean) =>
      host.fenced(
        copy,
        async (at) => {
          if (standing) keeping.add(at)
          try {
            return await under(at)
          } finally {
            keeping.delete(at)
          }
        },
        fenceWrite(vocab, bundles),
        standing,
      )
    // A write that commits more than it names may withdraw access.
    let strict = () => raise(false)
    let raised = async () =>
      !decided(bundles) && words.keeps(bundles)
        ? await refenced(() => raise(true), strict)
        : await strict()
    // Whether the write says only what is stored, as foreseen. What cannot be
    // foreseen is taken for a change.
    let still = () =>
      !decided(bundles) && guessed(
        () => after(foreseen(graph, bundles, opts?.trusted), (b) => !b.length),
        false,
      )
    let fence = () =>
      after(
        still(),
        (same) => same ? refenced(() => under(UNREAD), raised) : raised(),
      )
    // Whether what the batch's requests decide names what a copied line does,
    // as foreseen. A foresight that fails foresees nothing: the write decides
    // again, and says why.
    let names = () =>
      guessed(() =>
        after(foreseen(graph, bundles, opts?.trusted), (made) => {
          if (!unfenced(made.filter((b) => !dead(b)))) return true
          let gone = killed(made)
          return !!gone.length &&
            after(graph.get(gone), (rows) => !words.unheld(rows))
        }), false)
    // A write no authorization reads raises no fence, and one decided inside
    // raises it as foreseen. Either raises it once it turns out to.
    let unraised = () => refenced(() => under(UNREAD), strict)
    let unread = () =>
      deciding(bundles)
        ? after(names(), (raises) => raises ? strict() : unraised())
        : unraised()

    if (unfenced(bundles.filter((b) => !dead(b)))) {
      let gone = killed(bundles)
      if (!gone.length) return unread()
      return after(
        graph.get(gone),
        (rows) => words.unheld(rows) ? unread() : fence(),
      )
    }
    return words.hold(bundles) ? refenced(() => under(HOLD), strict) : fence()
  }
  return { plugin, apply }
}
