import { lentStore } from './machine.ts'
import { ledgerOf } from './visit.ts'
// The platform's own jobs, which only the directory runs: each sweep its wake
// row's kind names, and a held number's month. A platform facet's rule asks
// for one by name (@yaks/platform/lent `job`), and the directory's Store lends
// them with its bindings (graph.ts `Stored`). Each job is imported when it
// first runs, so composing a store never loads one.
//
// A heavy job runs in the kernel (`kernelJobs`), asked over the SITE binding.
// A compile holds the compiler's whole catalog and a release's files, and in
// the directory's own isolate that ran it out of memory, resetting every
// request the directory was answering (bug 5151ee22). Collecting Git objects
// holds the id of every one still needed. The directory keeps the job's row,
// its retries and its report, and holds the call open beside its alarm
// (graph.ts `#workingWakes`), so a slow job holds up no other work.
import type { Bound } from '@yaks/graph'
import { marked } from '@yaks/cloudflare/alarm-logs'
import { evicted } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'
import type { Env } from './env.ts'
import { MORE, reporting, waits } from './wake.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { idOf } from './directory.ts'
import type { Remake } from './remake.ts'

/** A platform job: the row whose rule asked for it, run with the directory's
 * bindings. */
export type Job = (env: Env, row: Bound) => Promise<undefined>

// A wrap pass that could not reach every script comes back this soon.
let AGAIN = 60_000

let props = (c: unknown): Record<string, unknown> =>
  c && typeof c == 'object' ? Object.fromEntries(Object.entries(c)) : {}

/** Import Git history from the directory's durable effect pool. */
export let gitSweep = async (
  env: Pick<Env, 'STORE' | 'BLOBS' | 'META' | 'APEX' | 'CLOCK'>,
  spent: () => boolean,
): Promise<boolean> => {
  let { backfilled, indexManifests } = await import('@yaks/git/app-source')
  let { held, gitLoan } = await import('@yaks/directory/directory-git')
  let { importDrafts } = await import('@yaks/release/written')
  let { r2RawObjects } = await import('@yaks/platform/bucket')
  let dir = held(meta(env))
  let made = await backfilled(gitLoan(lentStore(env)), dir, spent)
  if (made) console.log(`yak-git: ${made} deploys committed`)
  if (!spent()) {
    await importDrafts(
      r2RawObjects(env.BLOBS),
      gitLoan(lentStore(env))!,
      dir,
      spent,
    )
  }
  if (!spent()) {
    let kept = await indexManifests(gitLoan(lentStore(env)), dir, spent)
    if (kept) console.log(`yak-git: ${kept} commit manifests kept`)
  }
  return spent()
}

// How long the kernel walks Git objects before it answers that there is more:
// short, since the directory's other due jobs wait for it.
let WALK = 45_000
let walkSpent = () => {
  let start = Date.now()
  return () => Date.now() - start >= WALK
}

// The jobs the kernel runs, by name, each given what its row asks for. One
// that answers true has more to do.
let kernelJobs = {
  toolkit: async (env: Env) => {
    let { compiling } = await import('@yaks/platform/app-compiler')
    let { keptToolkit } = await import('@yaks/platform/hashed')
    let { appStarter } = await import('@yaks/release/app-starter')
    await keptToolkit(compiling(env), appStarter('')['package.json'])
  },
  remake: async (env: Env, asked?: Remake) => {
    let { remade } = await import('./remake.ts')
    await remade(env, asked!)
  },
  git_collect: async (env: Env) => {
    let { collectGit } = await import('@yaks/git/app-collect')
    let { held, gitLoan } = await import('@yaks/directory/directory-git')
    let loan = gitLoan(lentStore(env))
    if (!loan) return
    let now = env.CLOCK?.now() ?? Date.now()
    let done = await collectGit(
      loan,
      held(meta(env), true),
      now,
      walkSpent(),
    )
    if (done?.more) {
      console.log(`yak-git: objects: ${done.standing} found so far`)
      return true
    }
    if (done) {
      console.log(
        `yak-git: objects: ${done.standing} standing, ${done.marked} marked, ` +
          `${done.cleared} cleared, ${done.removed} removed`,
      )
    }
  },
  git_rehearse: async (env: Env) => {
    let { gitRehearsal } = await import('./sweep.ts')
    let start = Date.now()
    let { standing, going, more } = await gitRehearsal(env, walkSpent())
    if (more) {
      console.log(`yak-git: rehearsal so far: ${standing} found`)
      return true
    }
    let { commit = 0, tree = 0, blob = 0 } = going
    console.log(
      `yak-git: rehearsal: ${standing} standing, going ${commit} commits, ` +
        `${tree} trees, ${blob} blobs, in ${Date.now() - start} ms`,
    )
  },
}

/** The name of a job the kernel runs. */
export type KernelJob = keyof typeof kernelJobs

/** How a job the kernel ran ended: with nothing, or with the failure that
 * ended it. An error crossing an RPC loses its name, which says whether the
 * job is tried again (wake.ts `waits`), so it is answered as data. */
export type Ended = {
  /** it stopped with more to do, its progress kept */
  more?: boolean
  error?: { name: string; message: string; stack?: string }
}

/** Run one of those jobs here, in the kernel, for the directory that asked. Its
 * failure is the directory's to report, so it is answered and not thrown. */
export let worked = async (
  env: Env,
  name: KernelJob,
  asked?: Remake,
): Promise<Ended> => {
  try {
    return { more: await kernelJobs[name](env, asked) === true }
  } catch (e) {
    let { name, message, stack } = e instanceof Error ? e : Error(String(e))
    return { error: { name: waits(e) ? 'Unsent' : name, message, stack } }
  }
}

// Ask the kernel for one of its jobs, or run it here where no kernel is bound
// (a test). A deploy that replaces the kernel cuts the call off, and a kernel
// from before this door has no such method, since the Store's Worker goes live
// first: both are `Unsent`, and the job's next run asks again.
let inKernel = async (env: Env, name: KernelJob, asked?: Remake) => {
  if (!env.SITE?.job) return await kernelJobs[name](env, asked) === true
  let ended: Ended
  try {
    ended = await env.SITE.job(name, asked)
  } catch (e) {
    if (evicted(e) || /does not implement the method/.test(String(e))) {
      throw new Unsent(`the kernel did not run ${name}: ${e}`)
    }
    throw e
  }
  if (ended.error) {
    throw Object.assign(new Error(ended.error.message), ended.error)
  }
  return !!ended.more
}

// One step of a job whose progress is kept. The directory fires its due wakes
// in batches, so a job with more to do answers MORE and lets the others run.
let step = async (env: Env, name: KernelJob) =>
  await inKernel(env, name) ? MORE : undefined

let jobs: Record<string, Job> = {
  // The trash sweep: abandonments with no person and unreferenced file pins.
  trash: (env, row) =>
    reporting(env, row, async (spent) => {
      let { collected } = await import('./erase.ts')
      return await collected(env, new Date(row.Now.at), spent)
    }),
  // The hourly meter: each store's counts, read into the directory, every
  // model call's hold its caller died holding released (model-spend.ts
  // `expired`), and each bought number's calls charged, let go only the ways
  // its space allows, and its texts pointed here (number-upkeep.ts). The user
  // agents an ad's click left with no sign-up are dropped (arrivals.ts
  // `forgotten`).
  meter: (env, row) =>
    reporting(env, row, async () => {
      let now = new Date(row.Now.at)
      let { expired } = await import('./model-spend.ts')
      let n = await expired(env, now)
      if (n) console.log(`yak-meter: ${n} expired model holds released`)
      let { metered } = await import('./usage.ts')
      await metered(env, now)
      let { allowed, minutes, orders, pointed } = await import(
        './number-upkeep.ts'
      )
      let met = (await import('./phone-slow.ts')).tally()
      await orders(env, now, met)
      await minutes(env, now, met)
      await allowed(env, now, met)
      await pointed(env, met)
      await met.settle(env, now.getTime())
      let { expireReferences } = await import('@yaks/selling/reference-files')
      await expireReferences(env.BLOBS, now.getTime())
      let { forgotten } = await import('@yaks/visits/arrivals')
      await forgotten(ledgerOf(env), now)
    }),
  phone_release: async (env, row) => {
    let { finishRelease } = await import('./number-release.ts')
    await finishRelease(env, row.entity.eid, new Date(row.Now.at))
  },
  // Each month after the first that a space holds a number (numbers.ts
  // `number_buy`), its monthly price spent from the space's budget under
  // its texts. Never refused: the provider bills the platform for the month
  // whether or not the budget has room, so the spend counts all the same.
  lines: async (env, row) => {
    let { space, number, monthly, ordering, returned } = props(row.phone_line)
    if (!monthly || ordering || returned) return
    let { spendLine } = await import('./number-upkeep.ts')
    await spendLine(
      env,
      {
        eid: row.entity.eid,
        space: idOf(space as string),
        number: String(number),
      },
      new Date(row.Now.at),
      Number(monthly),
    )
  },
  // The trial sweep (trial.ts): trials begun and kept, and their notes sent.
  plan_trial: (env, row) =>
    reporting(env, row, async () => {
      let { trials } = await import('./trial.ts')
      let n = await trials(env, new Date(row.Now.at))
      if (n) console.log(`yak-trial: ${n} spaces`)
    }),
  // The kill sweep (kills.ts). Each run reads on from where the last one
  // finished, which the row keeps as `sweep.through`.
  kills: (env, row) =>
    reporting(env, row, async () => {
      let { swept } = await import('./kills.ts')
      let sweep = row.sweep as { through?: string | null }
      let through = await swept(env, sweep.through, Date.parse(row.Now.at))
      if (!through) return
      await meta(env).apply(
        [{ entity: row.entity, sweep: { through } }],
        KERNEL,
      )
    }),
  // The wrap pass (rewrap.ts). Scripts Cloudflare could not answer for come
  // round again with those left, and its failure goes to the wake's streak.
  wrap: (env, row) =>
    reporting(env, row, async () => {
      let { rewrapped } = await import('./rewrap.ts')
      let { rewrapped: n, failed, left, unanswered } = await rewrapped(env)
      if (n || failed || left) {
        console.log(`yak-wrap: ${n} rewrapped, ${failed} failed, ${left} left`)
      }
      if (left || unanswered) {
        await meta(env).apply([{
          entity: row.entity,
          wake: { at: new Date(Date.now() + AGAIN).toISOString() },
        }], KERNEL)
      }
      if (unanswered) throw unanswered
    }),
  // The toolkit pass, fired at each release (facets/directory-work.ts
  // `sweep_install`): the toolkit packages the kit starter names, and theirs,
  // compiled and kept before an app's deploy waits on them.
  toolkit: (env, row) => reporting(env, row, () => inKernel(env, 'toolkit')),
  // The daily pass that removes the Git objects erased apps and spaces leave
  // (@yaks/git/app-collect). One that fails is finished by the next.
  git_collect: (env, row) =>
    reporting(env, row, () => step(env, 'git_collect')),
  // The count of what that pass would remove were the trash erased now, asked
  // for by the platform's owner (sweep.ts `GIT_COLLECT`).
  git_rehearse: (env, row) =>
    reporting(env, row, () => step(env, 'git_rehearse')),
  // The remake sweep, fired by a release's remake row (remake.ts).
  remake: (env, row) =>
    reporting(env, row, () => {
      let { app, source, fence } = row.release_remake as Remake
      return inKernel(env, 'remake', { app, source, fence })
    }),
}

/** Run a platform job by name, marked in the logs with its row and, for a
 * remake, its app: a reset isolate leaves the start mark, which says what was
 * running. */
export let job = (env: Env, name: string, row: Bound): Promise<undefined> => {
  let run = () => jobs[name](env, row)
  if (!env.CF_ALARM_LOGS_TOKEN) return run()
  let { app } = props(row.release_remake)
  return marked(name, run, console.log, {
    row: row.entity.eid,
    ...app ? { app: String(app) } : {},
  })
}
