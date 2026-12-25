// A release made again as itself by the toolkit serving it now
// (@yaks/esbuild/compiler-toolkit). A page served from a release whose toolkit
// has moved on asks for its remake (apps.ts `refresh`): a wake row of the
// directory's, one per release, named for it. yak-build takes the run it owes
// (@yaks/release/effects `remake_release`) and asks this kernel to make the
// release (facets/kernel-worker.ts `Remakes`), which holds the keys one needs.
//
// Its compile is yaks.app's to pay for, never the space's (@yaks/esbuild/app-compiler
// `Payer`): the person did not ask for it and gains only our fix. A deploy
// getting there first is the remake not needed, and a deploy under way (the
// app's fence held, before the remake starts or while it waits on it) leaves
// the release to it; if that release still serves, its next page asks again.
// Anything else is a failure of ours, which the run reports.
//
// A deploy can cut a remake off holding the release's fence, which would hold
// the person's edits and the remake's own next run until it is five minutes
// old (versions.ts `waiting`). So a run draws its fence and keeps it on the row
// before taking it, and the next run lifts exactly that one. A run still going
// after its caller died commits nothing: its fence is gone.
import type { Directory } from '@yaks/directory/directory'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { CallError } from '@yaks/tools/errors'
import { type Ended, ended } from '@yaks/workerd/ended'
import type { Releasing } from './app-release.ts'
import { recompileRelease } from './app-rerelease.ts'
import type { Remake } from './effects.ts'
import { drawn } from './release-record.ts'
import type { stale } from './stale.ts'

/** What a host lends the making of a release again. */
export type RemakeHost<E> = {
  /** the directory's rows, where a remake is owed */
  rows: (env: E) => Meta
  directory: (env: E) => Directory
  releasing: (env: E, dir: Directory) => Releasing
  /** whether a failure is a service that could not answer for now */
  waits: (error: unknown) => boolean
}

/** Releases made again by the toolkit serving them now. */
export type Remakes<E> = {
  ask: (env: E, job: Remake) => Promise<void>
  remade: (env: E, job: Remake) => Promise<void>
  answering: (env: E, job: Remake) => Promise<Ended>
}

let rowOf = (job: Remake) => derivedEid(`remake ${job.source}`)

let owed = (eid: string) =>
  line`.effect.handler=remake_release&.effect.state=pending&.effect.target=${eid}&.limit=1`

let EXPECTED = ['stale', 'conflict']

/** Remakes over a host's directory and releases. */
export let remaking = <E extends Parameters<typeof stale>[0]>(
  host: RemakeHost<E>,
): Remakes<E> => {
  /** Ask for the release at `source` to be made again. The row is named for the
   * release: one waiting or owed a run is left as it stands, and one that fired
   * and left the release serving (a deploy held its fence, or the remake
   * failed) is woken again. */
  let ask = async (env: E, job: Remake) => {
    let eid = rowOf(job)
    let graph = host.rows(env)
    let [held] = await graph.query(line`.entity.eid=${eid}&?wake`) as {
      wake?: { at?: string | null }
    }[]
    if (held?.wake?.at) return
    if (held && (await graph.query(owed(eid))).length) return
    await graph.apply([{
      entity: { eid },
      wake: {
        at: new Date().toISOString(),
        note: 'Compile this release again with the toolkit serving it now',
      },
      sweep: { kind: 'remake' },
      release_remake: job,
    }], KERNEL)
  }

  /** Make the release again, unless the app serves another one by now, or the
   * toolkit making it is the one it was compiled with (tools.ts
   * `recompileRelease`). */
  let remade = async (env: E, job: Remake) => {
    let dir = host.directory(env)
    let fence = drawn()
    // Another release's: the app moved on, or a deploy holds its fence. A fence
    // this run or its dead last run drew is the remake's own.
    let theirs = (at: Awaited<ReturnType<typeof dir.appAt>>) =>
      !at || at.app.source != job.source ||
      (!!at.app.fence && at.app.fence != job.fence && at.app.fence != fence)
    let at = await dir.appAt(job.app)
    if (theirs(at)) return
    await host.rows(env).apply([{
      entity: { eid: rowOf(job) },
      release_remake: { fence },
    }], KERNEL)
    try {
      await recompileRelease(
        host.releasing(env, dir),
        at!.space,
        at!.app,
        {
          left: job.fence,
          take: fence,
          behind: async (source) =>
            await (await import('./stale.ts'))
              .stale(env, source),
        },
      )
    } catch (e) {
      if (e instanceof CallError && EXPECTED.includes(e.code)) return
      // The fence wait's refusal (versions.ts `waiting`): a deploy took it.
      if (e instanceof CallError && theirs(await dir.appAt(job.app))) return
      throw e
    }
  }

  /** {@link remade} for a caller in another Worker, its failure answered. */
  let answering = (env: E, job: Remake): Promise<Ended> =>
    ended(() => remade(env, job), host.waits)

  return { ask, remade, answering }
}
