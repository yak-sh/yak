import * as system from '@yaks/process/system'
import { command as launchCommand } from '@yaks/process/command'
// Box hosts report to a durable spool without opening the tracker graph. The
// tracker service owns admission, remote delivery and retry.

import type { Actor, Comp } from '@yaks/graph'
import { caught, type Context, spool } from '@yaks/tracker/report'
import { files } from '@yaks/tracker/file'
import { health } from '@yaks/tracker/outside'
import type { Observation } from '@yaks/outside'
import type { Config } from './config.ts'
import { blame } from './lock_holder.ts'
import { runtimeRoot, runtimeSource, runtimeStack } from './runtime.ts'

export let revision = async (): Promise<string | undefined> => {
  let pinned = runtimeRoot() ? system.env.get('YAK_RUNTIME_COMMIT') : undefined
  if (pinned) return pinned
  if (!import.meta.url.startsWith('file:')) return undefined
  try {
    let result = await launchCommand('git', {
      args: ['rev-parse', 'HEAD'],
      cwd: new URL('../../', import.meta.url),
      stdout: 'piped',
      stderr: 'null',
    }).output()
    return result.code == 0
      ? new TextDecoder().decode(result.stdout).trim()
      : undefined
  } catch {
    return undefined
  }
}

/// command(['serve', '--no-duties']) -> 'yak serve'
/// command(['graph', 'query', '.bug .order=-bug.hits']) -> 'yak graph query'
/// command(['memory', 'save', '@/tmp/body.md', '--id', 'M-1']) -> 'yak memory save'
/// command([]) -> 'yak'
/** The command a process runs, as its leading words: never an argument's
 * value, which may be anything a person typed. */
export let command = (argv: readonly string[]): string => {
  let lead = argv.slice(0, 2), stop = lead.findIndex((w) => !WORD.test(w))
  return ['yak', ...lead.slice(0, stop < 0 ? 2 : stop)].join(' ')
}
let WORD = /^[a-z][a-z-]*$/

/// scratch('file:///c/.scratch/t-1/a.ts', 'file:///c/') -> true
/// scratch('file:///c/$deno$eval.mts', 'file:///c/') -> true
/// scratch('file:///work/scripts/book.ts', 'file:///c/') -> true
/// scratch('file:///c/bin/backup-run.ts', 'file:///c/') -> false
/// scratch('file:///mine/app.ts', 'https://jsr.io/@yaks/cli/1.0.0/') -> false
/** Whether the main module is an agent's experiment rather than the product
 * the checkout at `root` ships: an eval, a script in a `.scratch/`, or a file
 * outside the checkout that imports its packages. Its failures are said on
 * stderr to the one running it and file no bug. A host run from a package
 * registry runs someone's product, so only a checkout judges. */
export let scratch = (main: string, root: string): boolean =>
  main.includes('$deno$') ||
  root.startsWith('file:') && main.startsWith('file:') &&
    (!main.startsWith(root) || main.slice(root.length).includes('.scratch/'))

/// experiment('file:///c/packages/cli/yak.ts', 'file:///run/3/', 'file:///c', 'file:///run/3') -> false
/// experiment('file:///run/3/packages/cli/yak.ts', 'file:///run/3/', 'file:///c', 'file:///run/3') -> false
/// experiment('file:///c/.scratch/a.ts', 'file:///run/3/', 'file:///c', 'file:///run/3') -> true
/// experiment('file:///work/a.ts', 'file:///run/3/', 'file:///c', 'file:///run/3') -> true
/** {@link scratch}, judged in the checkout a pinned runtime was copied from
 * (./runtime.ts): its launcher's main module is the checkout's own file while
 * this module runs from the private copy, or, relaunched, both are in the
 * copy. Either way a `yak serve` there is the product, not an experiment.
 * Outside a pinned runtime it is {@link scratch} itself. */
export let experiment = (
  main: string,
  root: string,
  from?: string,
  to?: string,
): boolean =>
  scratch(runtimeSource(main, from, to), runtimeSource(root, from, to))

let ROOT = new URL('../../', import.meta.url).href

// What a report is told about its failure, or a promise of it while the
// caller is still learning: the reporter's close waits for that too.
type Notice = Partial<Context> & { silent?: boolean }
type Told = Notice | Promise<Notice>

// Callers name their invocation; a supervisor using this spool is not a yak
// command merely because it shares the CLI's reporting boundary.
export let reporter = (
  config: Config,
  actor?: Actor,
  commit?: string | Promise<string | undefined>,
  tags: Context['tags'] = {},
): {
  (error: unknown, context?: Told): Promise<void>
  /** an outside call's observer (@yaks/outside), spooled as a report is */
  observe: (event: Observation) => void
  close: () => Promise<void>
} => {
  let file = config.tracker && !experiment(system.mainModule, ROOT)
    ? spool(files(config.tracker.spool).append)
    : undefined
  let pending = new Set<Promise<void>>()
  let watch = health()
  let observe = async (event: Observation) => {
    let rows = file
      ? watch(event, {
        environment: 'production',
        tags: { source: 'box', ...tags },
      })
      : []
    try {
      if (rows.length) await file!(rows)
    } catch (error) {
      console.error('box health report lost —', error)
    }
  }
  let keep = (delivery: Promise<void>) => {
    pending.add(delivery)
    void delivery.then(() => pending.delete(delivery))
    return delivery
  }
  let report = async (error: unknown, told: Told = {}) => {
    // First, while whoever held the lock probably still does.
    if (file) await blame(error, config.db ?? system.env.get('DB_PATH'))
    let { silent, ...context } = await told
    if (!silent) {
      try {
        if (context.level == 'warning') {
          console.warn(`${context.tags?.step ?? 'box'} warning —`, error)
        } else console.error(`${context.tags?.step ?? 'box'} failed —`, error)
      } catch { /* telemetry cannot break the caller */ }
    }
    if (!file) return
    let at = await commit
    await caught(error, {
      actor,
      commit: config.tracker?.commit ?? at,
      environment: 'production',
      ...context,
      fallback: silent ? () => {} : context.fallback,
      tags: {
        source: 'box',
        ...tags,
        ...context.tags,
      },
      sink: (rows) =>
        file(rows.map((row) => {
          let exception = row.exception as Comp | undefined
          return typeof exception?.stack == 'string'
            ? {
              ...row,
              exception: { ...exception, stack: runtimeStack(exception.stack) },
            }
            : row
        })),
    })
  }
  return Object.assign(
    (error: unknown, context?: Told) => keep(report(error, context)),
    {
      observe: (event: Observation) => void keep(observe(event)),
      close: async () => {
        while (pending.size) await Promise.all(pending)
      },
    },
  )
}
