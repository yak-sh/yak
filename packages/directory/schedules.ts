// The directory's own schedules, seeded by one start-up run a release: each
// domain's calendar job, tagged with the sweep that does it (sweep-vocab.ts),
// the wrap pass brought forward to the release's moment, since a release owes
// every app worker its wrapper (@yaks/release/rewrap), and the toolkit pass,
// since a release that changed a toolkit package owes apps its compile
// (@yaks/release/effects `keep_toolkit`). One run and one write for all of
// them, where a run each would cost the release its pool bookkeeping five
// times over.
import { DAILY as GIT } from '@yaks/git/effects'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Wake } from '@yaks/wake/seed'
import { EVERY as KILLS } from './kills.ts'
import { DAILY as TRASH } from './trash.ts'

/** The directory's wrap row, and the daily pass it is seeded with. */
export let ROW: string = 'yak-wrap'
export let WRAP_DAILY: string = '10 5 * * *'

/** The write that brings the wrap pass forward to `now`, for the wrap row as
 * the directory holds it: none where someone paused it (an explicit
 * `at: null`) or it is not there. */
export let forward = (
  row: Bundle | undefined,
  now: number,
): Bundle[] =>
  (row?.wake as { at?: string | null } | undefined)?.at
    ? [{ entity: { eid: ROW }, wake: { at: new Date(now).toISOString() } }]
    : []

/** What the directory is born holding: a schedule for each sweep. */
export let schedules: Wake[] = [{
  entity: { eid: derivedEid('domain renewal sweep') },
  wake: { every: '@daily', note: 'Prepare annual domain renewals' },
  sweep: { kind: 'domains' },
}, {
  entity: { eid: derivedEid('domain zone sweep') },
  wake: {
    every: '@hourly',
    note: 'Finish connected domains and put away ones never switched',
  },
  sweep: { kind: 'domain_zones' },
}, {
  entity: { eid: derivedEid('live domain sweep') },
  wake: { every: '@weekly', note: 'Look at the domains that are live' },
  sweep: { kind: 'live_domains' },
}, {
  entity: { eid: 'yak-git' },
  wake: { every: GIT, note: 'Commit yaks.app deploys nothing has committed' },
  sweep: { kind: 'git' },
}, {
  entity: { eid: derivedEid('gallery request reminders') },
  wake: {
    every: '@daily',
    note: 'Send gallery requests still waiting back to their reviewer',
  },
  sweep: { kind: 'gallery' },
}, {
  entity: { eid: 'yak-kills' },
  wake: { every: KILLS, note: 'Report what the runtime killed for its limits' },
  sweep: { kind: 'kills' },
}, {
  entity: { eid: derivedEid('store alarm check') },
  wake: {
    every: '@hourly',
    note: 'Wake stores that lost the alarm their work waits on',
  },
  sweep: { kind: 'alarms' },
}, {
  // Nothing is copied until `BACKUP` says so (./nightly-backup.ts).
  entity: { eid: derivedEid('nightly backup') },
  wake: { every: '@daily', note: "Back up every app's store and files" },
  sweep: { kind: 'backup' },
}, {
  entity: { eid: 'yak-meter' },
  wake: { every: '@hourly', note: 'Read yaks.app usage for this month' },
  sweep: { kind: 'meter' },
}, {
  entity: { eid: 'yak-refusals' },
  wake: {
    every: '@hourly',
    note: "Report the hour's tool refusals to Shep",
  },
  sweep: { kind: 'refusals' },
}, {
  entity: { eid: 'yak-replays' },
  wake: {
    every: '@daily',
    note: 'Forget page views recorded for replay 90 days ago',
  },
  sweep: { kind: 'replays' },
}, {
  // Trials of the Plus plan begun, paused, resumed and written about
  // (trial.ts, D-476): nothing until `TRIALS` says when they began.
  entity: { eid: 'yak-plan-trial' },
  wake: { every: '@hourly', note: 'Keep yaks.app trials of the Plus plan' },
  sweep: { kind: 'plan_trial' },
}, {
  entity: { eid: 'yak-trash' },
  wake: { every: TRASH, note: 'Collect expired yaks.app trash' },
  sweep: { kind: 'trash' },
}, {
  entity: { eid: derivedEid('git object collection') },
  wake: {
    every: '@daily',
    note: 'Remove the Git objects erased apps and spaces leave',
  },
  sweep: { kind: 'git_collect' },
}, {
  entity: { eid: ROW },
  wake: {
    every: WRAP_DAILY,
    note: "Put this release's wrapper on app workers",
  },
  sweep: { kind: 'wrap' },
}]

/** The one-shot row that keeps a release's toolkit compiled (@yaks/release/effects
 * `keep_toolkit`), written at each release's start-up. */
export let toolkit = (now: number): Wake => ({
  entity: { eid: derivedEid('toolkit pass') },
  wake: {
    at: new Date(now).toISOString(),
    note: "Compile this release's toolkit packages before a deploy needs them",
  },
  sweep: { kind: 'toolkit' },
})
