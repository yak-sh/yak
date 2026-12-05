// The platform's own schedules: the rows the directory is born holding. There
// is no heartbeat over any of it — every store arms its Durable Object alarm
// for the earliest wake it owes and fires them itself (graph.ts `tick`), so
// what is left here is the seeding, the job tag those rows wear, where a
// failed job is written down, and what becomes of a job its object died under.
//
// A job runs in the object that fired it, and a deploy or the runtime moving
// the object (@yaks/durable-object `moved`) takes that instance away wherever
// the job is: what its catches meet is no defect, and the occurrence is spent
// (@yaks/wake runs an effect at most once). So a run is marked on its own row while it lasts
// (`sweep.began`), and the next incarnation's alarm reads a mark older than
// itself as a run that died and fires the job again (`resumed`, graph.ts
// `alarm`). Every job here is a sweep that can run twice.
//
// A reset is expected — each deploy resets every object twice, and so does a
// `wrangler tail` starting — so a run it kills is not a failure: the run after
// it finishes. The failure is a job that never does, so a death is reported
// only once no run has finished for `STUCK` since the first one of the streak
// began (`sweep.since`) and since the code now running was deployed, and every
// death after that says so again. A burst of deploys longer than `STUCK` kills
// every run in it, and the run after the last one is what finishes.
//
// A run has its own limit besides: the runtime ends an alarm at fifteen
// minutes of wall time (exceededWallTime), and a day's sweep can hold more
// work than that, every erasure waiting on its purge (@yaks/workerd/purge).
// So a run is handed `spent`, true once it has gone `STEP`, and a job with
// more to do
// checks it between one piece of work and the next, stops, and answers
// `MORE`: its row fires again at once, and the next run goes on from what
// this one left (T-440).
//
// A run Cloudflare could not answer for now (@yaks/cloudflare/api `Unavailable`:
// its own failure, through every resend), or a service could not (@yaks/graph
// `unheard`: a phone provider's `Unsent`, or the compiler with no container
// free, esbuild.ts `asked`), is the same: no fault of the job's, and the next
// run does what it could not. A recurring job's next run is its next instant;
// a one-shot's is armed on its row, sooner after a short streak and later
// after a long one (`backoff`). It is a line in the log and the streak goes
// on; once no run has finished for `STUCK`, the outage is reported once
// (`sweep.reported`), with the failure as its cause. Any other failure is
// reported at once.
//
// Seeds are insert-once: a restart must not rewind `at`, erase `fired`, or
// undo a schedule someone deliberately paused. A new recurring seed starts
// at its first calendar instant at or after the moment it was discovered.
import type { Bundle, Graph } from '@yaks/graph'
import { Stale, unheard } from '@yaks/graph/errors'
import { next, span } from '@yaks/wake'
import type { Env } from './env.ts'
import { KERNEL, meta } from './meta.ts'
import { defect } from './defects.ts'
import { BucketUnavailable } from '@yaks/blob'
import { Unavailable } from '@yaks/cloudflare/api'
import { opaque } from '@yaks/durable-object/resets'
import type { Wake as Schedule } from '@yaks/wake'

/** A directory schedule row, with the tags its job matches. */
export type Wake = Bundle & { wake: Schedule }

/** The job a directory wake asks its plugin to do when `fired` is written. */
export { sweepDoc } from '@yaks/platform/sweep-vocab'

// A missing row as it is first written: at its first instant, unless it says
// its own, and only if nobody wrote it first.
let sown = (row: Wake, now: number): Bundle => {
  let every = row.wake.every
  let at = row.wake.at !== undefined
    ? row.wake.at
    : every
    ? next(every, span(every) == null ? now - 1 : now)
    : null
  return { ...row, $was: { entity: { num: null } }, wake: { ...row.wake, at } }
}

/** Seed missing schedule rows without resetting a wake already held: one
 * read and one write for all of them, and a row at a time only when another
 * writer seeded one first. */
export let seeded = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  rows: Wake[],
  now: number,
): Promise<void> => {
  let held = new Set(
    (await graph.get(rows.map((row) => row.entity.eid)))
      .filter((b) => !b.tombstone).map((b) => b.entity.eid),
  )
  let missing = rows.filter((row) => !held.has(row.entity.eid))
    .map((row) => sown(row, now))
  if (!missing.length) return
  try {
    await graph.apply(missing)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    // A concurrent heartbeat seeded a row first. Its occurrence wins, and
    // each other row is still seeded.
    for (let row of missing) {
      try {
        await graph.apply([row])
      } catch (error) {
        if (!(error instanceof Stale)) throw error
      }
    }
  }
}

// Job failures and refused wake writes share the platform's exception log.
let reported = (job: string, error: unknown): void =>
  defect(error, { request: `wake ${job}` })

/** The wake row a job fired from, as its rule is handed it. */
export type Fired = {
  entity: { eid: string }
  sweep?: unknown
  wake?: unknown
}

let jobOf = (row: Fired) =>
  (row.sweep as { kind?: string } | undefined)?.kind ?? row.entity.eid

type Marks = Record<string, string | null>

/** Where a job's failure is written down: the directory's exception log. */
export type Report = (job: string, error: unknown) => Promise<unknown>

/** What a job's run answers when it stopped at {@link STEP} with more to do:
 * its row fires again at once. */
export let MORE = Symbol('more')

let recurring = (row: Fired) => {
  let wake = row.wake as Partial<Schedule> | undefined
  return !!(wake?.every || wake?.while?.length)
}
// A recurrence without an instant is paused. A one-shot's own firing cleared
// its `at` (@yaks/wake `ring`), so a run it owes is still owed.
let paused = (row: Fired) =>
  recurring(row) && (row.wake as Partial<Schedule>).at == null

/** How long a one-shot job waits before its next run, after a streak of
 * unanswered runs that has lasted `lasted`: as long again, from half a
 * minute to five, so a container starting is waited out in a few runs and
 * an outage costs one run in five minutes. */
export let backoff = (lasted: number): number =>
  Math.min(Math.max(lasted, 30_000), 5 * 60_000)
let again = (row: Fired) =>
  paused(row) ? {} : { wake: { at: new Date().toISOString() } }

/** Run a platform job with its row marked begun until it ends, and keep a
 * failure in the directory's exception log; one Cloudflare could not answer
 * only once no run has finished for {@link STUCK}. The run is handed `spent`,
 * true once it has gone {@link STEP}, and one that answers {@link MORE}
 * fires its row again. A one-shot's row is spent once its run finishes, and
 * deleted: a remake's (remake.ts) is one per release, and every alarm reads
 * the rows still standing (`resumed`). Asked again, it comes back. */
export let reporting = async (
  env: Env,
  row: Fired,
  run: (spent: () => boolean) => Promise<unknown>,
  now = () => Date.now(),
  report: Report = (job, error) => Promise.resolve(reported(job, error)),
): Promise<undefined> => {
  let job = jobOf(row)
  let began = new Date(now()).toISOString()
  let mark = (sweep: Marks, more = false) =>
    meta(env).apply(
      [{ entity: row.entity, sweep, ...(more ? again(row) : {}) }],
      KERNEL,
    )
  await mark({ began })
  let ended: Marks = { began: null, since: null, reported: null }
  let more = false, finished = false
  let retry: string | undefined
  try {
    more = await run(() => now() - Date.parse(began) >= STEP) === MORE
    finished = !more
  } catch (error) {
    if (
      !(error instanceof Unavailable) &&
      !(error instanceof BucketUnavailable) && !unheard(error)
    ) {
      await report(job, error)
      throw error
    }
    ended = await unanswered(row, began, error, now(), report)
    if (!recurring(row)) {
      retry = new Date(now() + backoff(now() - Date.parse(ended.since!)))
        .toISOString()
    }
  } finally {
    await (retry
      ? meta(env).apply(
        [{ entity: row.entity, sweep: ended, wake: { at: retry } }],
        KERNEL,
      )
      : finished && !recurring(row)
      ? meta(env).apply([{ entity: row.entity, $delete: true }], KERNEL)
      : mark(ended, more)).catch((e) => report(job, e))
  }
}

// A run Cloudflare could not answer: the streak it continues, reported once
// it has lasted STUCK, and a line in the log until then.
let unanswered = async (
  row: Fired,
  began: string,
  error: unknown,
  now: number,
  report: Report,
): Promise<Marks> => {
  let job = jobOf(row)
  let sweep = (row.sweep ?? {}) as {
    since?: string | null
    reported?: string | null
  }
  let since = sweep.since ?? began
  let told = sweep.reported ?? null
  if (!told && now - Date.parse(since) >= STUCK) {
    told = new Date(now).toISOString()
    await report(
      job,
      new Error(
        `wake ${job}: no run has finished since ${since}; ` +
          `the run begun ${began} was not answered`,
        { cause: error },
      ),
    )
  } else {
    console.warn(
      `wake ${job}: ${
        error instanceof Error ? error.message : String(error)
      }; the next run tries again`,
    )
  }
  return { began: null, since, reported: told }
}

/** How long a job may go without a run finishing before that is reported,
 * whether its runs died or Cloudflare could not answer them: longer than a
 * burst of deploys, shorter than anyone waits for a sweep. */
export let STUCK = 15 * 60_000

/** What a store does with each wake its tick left refused: the failure to
 * report now, or null for one that waits. The runtime failing a firing in its
 * own words (@yaks/durable-object `opaque`), through every resend, is what a
 * deploy moving an object does for a while, the directory's serving copy
 * included, and the tick comes back for the wake a minute on: so it is a line
 * in the log until the wake has been refused for {@link STUCK}, and then
 * reported once, with the failure as its cause. Any other refusal is reported
 * at once. A streak is this incarnation's, held in memory, since the write
 * that would keep it is what the runtime refuses; a wake that fires ends its
 * own. */
export let refusals = () => {
  let streaks = new Map<string, { since: number; told: boolean }>()
  return {
    fired: (wake: string) => void streaks.delete(wake),
    refused: (wake: string, error: unknown, now: number): unknown => {
      if (!opaque(error)) return error
      let streak = streaks.get(wake) ?? { since: now, told: false }
      streaks.set(wake, streak)
      let since = new Date(streak.since).toISOString()
      if (streak.told || now - streak.since < STUCK) {
        console.warn(
          `wake ${wake}: refused since ${since}: ${error.message}; ` +
            'the next tick tries again',
        )
        return null
      }
      streak.told = true
      return new Error(
        `wake ${wake}: the runtime has refused its firing since ${since}`,
        { cause: error },
      )
    },
  }
}

/** How long a run goes before a job with more to do stops and fires again:
 * well inside the runtime's fifteen minutes for an alarm. */
export let STEP = 10 * 60_000

/** The jobs an object died in the middle of: a run marked begun before this
 * incarnation was `born`, which only a dead one could have left. Each is
 * fired again, unless its recurrence was paused, and reported once no run has
 * finished for `STUCK`, counted from the code's own `deployed` instant when
 * that is later; a run this incarnation began is still going and is left
 * alone. */
export let resumed = async (
  graph: Pick<Graph, 'read' | 'apply'>,
  born: number,
  report: (job: string, error: Error) => Promise<unknown>,
  deployed: number | null = null,
): Promise<void> => {
  for (let row of await graph.read('.sweep&?wake')) {
    let sweep = row.sweep as { began?: string | null; since?: string | null }
    let began = sweep.began
    if (!began || Date.parse(began) >= born) continue
    let since = sweep.since ?? began
    let job = jobOf(row as Fired)
    if (born - Math.max(Date.parse(since), deployed ?? 0) >= STUCK) {
      await report(
        job,
        new Error(
          `wake ${job}: no run has finished since ${since}; ` +
            `the run begun ${began} died unfinished`,
        ),
      )
    }
    await graph.apply([{
      entity: row.entity,
      sweep: { began: null, since },
      ...again(row as Fired),
    }])
  }
}
