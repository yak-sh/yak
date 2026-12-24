// The tool an agent can call here: the module exported as
// `@yaks/effects/tools`, holding the implementation behind the `effect_check`
// declaration in ./vocab.json. One tool, and it is a check — a tool whose verb
// is `check`, which is all a "doctor" command is (@yaks/tools ./check.ts).
//
// The pool is written for exactly this. ./pool.ts retries a run that did not
// complete, backing off between attempts, and when its last attempt is spent
// marks the row `failed` with the error beside it and leaves it for a person.
// Nothing in that sequence tells the person. This does.
//
// The other half is a row that never got that far: a run is written pending
// by the commit that owes it, so a row that has been waiting since long before
// it came due, with no claim a worker renews, means nobody is working the
// pool — no process serves the effects role, or none of them handles that
// effect. That failure is invisible from every other angle: the writes
// commit, the graph looks normal, the mail just never goes out.
//
// And the person it tells can act: `effect_retry` puts failed runs back to
// pending for the pool to work again, `effect_drop` deletes the ones whose work
// no one owes any more. Both write the pool's own way — a trusted batch guarded
// by the state they read — so a run a worker has since touched is left alone.
//
// A graph with no `effect` component keeps no pool, which is a legitimate
// configuration (effects run where they were committed, nothing written down)
// and not a fault — the check reports that and finds nothing.

import { type Clock, system } from '@yaks/fp'
import { and, eq, list } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { addressed, argsOf, who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import { token } from '@yaks/graph/sha256'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import type { Finding } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import { checked } from '@yaks/tools/check'
import { said } from '@yaks/tools/result'
import { effectsIn, type Vocab } from '@yaks/vocab'
import { effectRetry } from './enqueue.ts'
import { EFFECT } from './pool.ts'
import { firstPending } from './ready.ts'

/** What configuration this package's check accepts. */
export type Options = {
  /** how long a run may sit pending past its due instant before that means
   * nothing is working them, in minutes (default 10) */
  minutes?: number
  /** how many of the failed runs to name (default 5) */
  sample?: number
}

let MINUTES = 10
let SAMPLE = 5

let comp = (b: Bundle) => b[EFFECT] as Comp | undefined

// A few names, and how many more there were: a list of six hundred stuck rows
// is not more actionable than a list of five.
let some = (rows: Bundle[], id: (b: Bundle) => string, sample: number) => {
  let shown = rows.slice(0, sample).map(id).join(', ')
  let rest = rows.length - Math.min(rows.length, sample)
  return `${shown}${rest > 0 ? `, and ${rest} more` : ''}`
}

// A run is a person's to settle when it spent its attempts, or when it waits
// for a handler no plugin declares any more, which no process will ever run.
// Retrying either kind of run only strands it again unless its handler exists.
let dead = (vocab: Vocab) => {
  let declared = new Set(effectsIn(vocab.docs).map((e) => e.name))
  let state = (b: Bundle) => comp(b)?.state
  let known = (b: Bundle) => declared.has(String(comp(b)?.handler))
  let orphan = (b: Bundle) => state(b) == 'pending' && !known(b)
  return {
    orphan,
    retry: (b: Bundle) => state(b) == 'failed' && known(b),
    drop: (b: Bundle) => state(b) == 'failed' || orphan(b),
  }
}

// The runs a handler name or a single run's id points at, among those `owed`.
let named = async (
  graph: Pick<Graph, 'read' | 'get' | 'address'>,
  of: string,
  owed: (b: Bundle) => boolean,
) => {
  // Done runs are left out by the query: a handler's history can be long.
  let byHandler = (await graph.read(and(
    eq(`${EFFECT}.handler`, of),
    eq(`${EFFECT}.state`, list('failed', 'pending')),
  ))).filter(owed)
  if (byHandler.length) return byHandler
  let [eid] = await addressed(graph, [of])
  let [row] = await graph.get([eid])
  return row && owed(row) ? [row] : []
}

/**
 * The write that retries (failed runs back to pending with a fresh allowance)
 * or drops (failed runs, and pending ones no handler is declared for, deleted)
 * the runs `of` names: a handler, or one run's id. Each change is guarded by
 * the state read, so a run a worker has since touched is left alone. Empty
 * when `of` names none. What `effect_retry` and `effect_drop` apply, and what
 * a host without those tools applies the same way (yaks.app's
 * `store_effect_retry`).
 */
export let settling = async (
  graph: Pick<Graph, 'read' | 'get' | 'address'>,
  vocab: Vocab,
  act: 'retry' | 'drop',
  of: string,
  now: number = Date.now(),
): Promise<Bundle[]> => {
  let rows = await named(graph, of, dead(vocab)[act])
  return rows.map((b) => {
    let state = String(comp(b)?.state)
    return act == 'retry' ? effectRetry(b.entity.eid, state, now) : {
      entity: { eid: b.entity.eid },
      $delete: true,
      $was: { [EFFECT]: { state: token(state) } },
    }
  })
}

/** The graph's words, and the clock its pool keeps (default: the runtime's). */
export type Kept = { vocab: Vocab; clock?: Pick<Clock, 'now'> }

// Settle the runs named by the call, and say how many.
let settle = (
  host: Kept,
  act: 'retry' | 'drop',
  done: string,
): Runs[string] =>
async (call, graph) => {
  let of = String(argsOf(call).of)
  let now = (host.clock ?? system).now()
  let bundles = await settling(graph, host.vocab, act, of, now)
  if (!bundles.length) {
    throw new CallError('refused', `${of} names no effect run to ${act}`)
  }
  await graph.apply(signed(bundles, who(call)), { trusted: true })
  return [said(call, `${done} ${bundles.length} run(s) of ${of}`)]
}

/** The implementation behind the tool ./vocab.json declares. */
export let runs = (
  host: Kept,
  options: Options = {},
): Runs => {
  let settles = dead(host.vocab)
  let ordered = new Set(
    effectsIn(host.vocab.docs).filter((e) => e.fifo).map((e) => e.name),
  )
  return {
    effect_retry: settle(host, 'retry', 'retried'),
    effect_drop: settle(host, 'drop', 'dropped'),
    effect_check: async (call, graph) => {
      let about = 'every effect run reached an end somebody would hear about'
      if (!host.vocab.comp(EFFECT)) {
        // Not a fault: an application that runs its effects where it commits
        // them loads no `effect` component, so there is nothing written down to
        // fall behind on.
        return checked(call.entity.eid, about, [])
      }
      let id = human(host.vocab)
      let sample = options.sample ?? SAMPLE
      let cutoff = Date.now() - (options.minutes ?? MINUTES) * 60_000
      let failed = await graph.read(and(eq(`${EFFECT}.state`, 'failed')))
      let pending = await graph.read(and(eq(`${EFFECT}.state`, 'pending')))
      let first = new Set(
        await Promise.all(
          [...ordered].map(async (name) =>
            (await firstPending(graph, name))?.entity.eid
          ),
        ),
      )
      let orphans = pending.filter(settles.orphan)
      let overdue = pending.filter((b) => !settles.orphan(b))
        .filter((b) => {
          // Since when it has been waiting: a failure that reported is owed its
          // next run at `next`, not at the instant the run was first written
          // down — a backoff is not a symptom. A claim its worker still renews
          // is a run in progress, however long ago it was owed: a transcript's
          // run lasts as long as the transcript does.
          let row = comp(b)
          let at = Date.parse(String(row?.next ?? row?.at ?? ''))
          let held = Date.parse(String(row?.lease_expiry ?? '')) > Date.now()
          let due = !ordered.has(String(row?.handler)) ||
            first.has(b.entity.eid)
          return due && !isNaN(at) && at < cutoff && !held
        })
      let stuck = overdue.filter((b) => !comp(b)?.waiting)
      let blocked = overdue.filter((b) => comp(b)?.waiting)
      let found: Finding[] = []
      if (failed.length) {
        found.push({
          level: 'fail',
          text:
            `${failed.length} effect run(s) spent their attempts and were ` +
            `left for a person: ${some(failed, id, sample)}; ` +
            '`yak effect retry <handler>` puts them back to the pool, ' +
            '`yak effect drop <handler>` deletes what no one owes',
        })
      }
      if (orphans.length) {
        found.push({
          level: 'warn',
          text:
            `${orphans.length} effect run(s) wait for a handler no plugin ` +
            `declares, so nothing will ever work them: ` +
            `${some(orphans, id, sample)}; \`yak effect drop <handler>\` ` +
            'deletes them',
        })
      }
      if (stuck.length) {
        found.push({
          level: 'warn',
          text:
            `${stuck.length} effect run(s) have been pending since before ` +
            `${new Date(cutoff).toISOString()} — nothing is working them: ` +
            `${some(stuck, id, sample)}`,
        })
      }
      if (blocked.length) {
        found.push({
          level: 'warn',
          text:
            `${blocked.length} effect run(s) last deferred for a dependency: ` +
            some(blocked, (b) => `${id(b)} (${comp(b)?.waiting})`, sample),
        })
      }
      return checked(call.entity.eid, about, found)
    },
  }
}
