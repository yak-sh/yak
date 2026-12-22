/** A durable fair measurement queue: work survives a cron window or a busy box
 * without restarting from the first suite. */
import type { Outcome } from './monitor.ts'
export type Job = { suite: string; due: number }
export type Queue = { jobs: Job[]; screened: Record<string, number> }
/** Owe each suite not checked in the last hour, once, oldest first. A suite no
 * longer on the list is owed nothing, whatever an earlier tick left queued. */
export let enqueue = (q: Queue, suites: string[], now: number) => {
  q.jobs = q.jobs.filter((j) => suites.includes(j.suite))
  for (let suite of suites) {
    if (
      !q.jobs.some((j) => j.suite == suite) &&
      now - (q.screened[suite] ?? -Infinity) >= 3_600_000
    ) {
      q.jobs.push({ suite, due: now })
    }
  }
  q.jobs.sort((a, b) => a.due - b.due)
}
/** Check each owed suite once a tick, while the window lasts. A busy lock stops
 * the tick, since every suite shares it. A check its machine was too loaded for
 * stays owed, behind the others, so it holds none of them up. An interrupted job
 * remains at the head because persistence precedes work. */
export let drain = async (q: Queue, io: {
  now: () => number
  deadline: number
  save: () => Promise<void>
  check: (job: Job) => Promise<Outcome['verdict']>
}) => {
  await io.save()
  for (let job of [...q.jobs]) {
    if (io.now() >= io.deadline) return
    let verdict = await io.check(job)
    if (verdict == 'deferred') return
    q.jobs.splice(q.jobs.indexOf(job), 1)
    if (verdict == 'loaded') q.jobs.push({ ...job, due: io.now() })
    else q.screened[job.suite] = io.now()
    await io.save()
  }
}
