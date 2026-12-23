// A release made again as itself by the toolkit serving it now (@yaks/platform/compiler-toolkit),
// in the kernel, asked by the directory's alarm (jobs.ts `inKernel`), which
// holds the call for the time a compile and a release take. A page's own
// request ends some 30 s after it is answered, which they outlast, leaving the
// release's fence behind. So a page served from a release whose toolkit has
// moved on asks for its remake (apps.ts `refresh`): a wake row of the
// directory's, one per release, named for it, which the remake sweep does when
// its alarm fires it (jobs.ts `remake`).
//
// Its compile is yaks.app's to pay for, never the space's (@yaks/platform/app-compiler
// `Payer`): the person did not ask for it and gains only our fix. A deploy
// getting there first is the remake not needed, and a deploy under way (the
// app's fence held, before the remake starts or while it waits on it) leaves
// the release to it; if that release still serves, its next page asks again.
// Anything else is a failure of ours, which the sweep reports (wake.ts
// `reporting`).
//
// A deploy restarts the directory or the kernel, and the remake under way dies
// holding the release's fence, which would hold the person's edits and the
// remake's own next run until it is five minutes old (versions.ts `waiting`).
// So a run draws its fence and keeps it on the row before taking it, and the
// next run (wake.ts `resumed`, `reporting`) lifts exactly that one. A run
// still going after its caller died commits nothing: its fence is gone.
import { line } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import { copyOf } from '@yaks/platform/directory-copy'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { recompileRelease } from '@yaks/platform/app-rerelease'
import { releaseHost } from './release-host.ts'
import { drawn } from '@yaks/platform/release-record'

/** What a remake remakes: an app, and the release of it to make again; and
 * the fence its last run took. */
export type Remake = { app: string; source: string; fence?: string | null }

let rowOf = (job: Remake) => derivedEid(`remake ${job.source}`)

let EXPECTED = ['stale', 'conflict']

/** Ask for the release at `source` to be made again. The row is named for the
 * release: one waiting or under way is left as it stands, and one that fired
 * and left the release serving (a deploy held its fence, or the remake
 * failed) is woken again. */
export let ask = async (env: Env, job: Remake) => {
  let eid = rowOf(job)
  let graph = meta(env)
  let [held] = await graph.query(line`.entity.eid=${eid}&?wake&?sweep`) as {
    wake?: { at?: string | null }
    sweep?: { began?: string | null }
  }[]
  if (held?.wake?.at || held?.sweep?.began) return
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
export let remade = async (env: Env, job: Remake) => {
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })
  let fence = drawn()
  // Another release's: the app moved on, or a deploy holds its fence. A fence
  // this run or its dead last run drew is the remake's own.
  let theirs = (at: Awaited<ReturnType<typeof dir.appAt>>) =>
    !at || at.app.source != job.source ||
    (!!at.app.fence && at.app.fence != job.fence && at.app.fence != fence)
  let at = await dir.appAt(job.app)
  if (theirs(at)) return
  await meta(env).apply([{
    entity: { eid: rowOf(job) },
    release_remake: { fence },
  }], KERNEL)
  try {
    await recompileRelease(
      releaseHost({ env, dir, person: '' }),
      at!.space,
      at!.app,
      {
        left: job.fence,
        take: fence,
        behind: async (source) =>
          await (await import('@yaks/platform/compiler-toolkit'))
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
