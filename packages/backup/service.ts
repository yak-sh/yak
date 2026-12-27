// Records a GitHub witness's head in this host's graph. Whoever holds the
// witness's write key can rewind its branch, and a rewound branch can look
// whole on its own; it can't change what was recorded here.
//
// A head is recorded only when its history contains the one recorded before
// it and its erasure number is no lower. Otherwise the last good record stays
// and the tracker hears of it, once for as long as this process runs.

import { failing, type Outage } from '@yaks/effects/outage'
import { sleep } from '@yaks/fp'
import type { Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Host } from '@yaks/host'
import { command } from '@yaks/process/command'
import { type GitHub, github, type Standing } from './github.ts'

/** The witness to follow. */
export type Followed = GitHub & { ledger: string }

/** What a config sets for this plugin. */
export type Options = {
  /** the witness to follow; with none there is nothing to run */
  witness?: Followed
  /** a GitHub token that can read the repository's contents (default: the
   * token of this machine's `gh` sign-in) */
  key?: string
  /** milliseconds between reads (default ten minutes) */
  every?: number
  /** how GitHub is reached (default the runtime's `fetch`) */
  fetch?: typeof fetch
}

/** The last head recorded for a witness. */
export type Record = Followed & { head: string; through: number }

let EVERY = 10 * 60_000
/** How long GitHub may go unread before it is reported, in ms. */
let UNREAD = 60 * 60_000

/** The entity a witness's record is kept on. */
export let witnessEid = (
  { repository, branch, ledger }: Followed,
): string => identityEid('backup_witness', [repository, branch, ledger])

/**
 * What a branch lost since the last record, or undefined.
 *
 * ```ts
 * import { lost } from '@yaks/backup/service'
 * import { equal } from '@yaks/testing'
 * let last = { head: 'a', through: 4 }
 * equal(lost(undefined, { head: 'a', through: 0, holds: true }), undefined)
 * equal(lost(last, { head: 'b', through: 5, holds: true }), undefined)
 * equal(
 *   lost(last, { head: 'b', through: 3, holds: true }),
 *   'its last erasure went from 4 to 3',
 * )
 * ```
 */
export let lost = (
  last: Pick<Record, 'head' | 'through'> | undefined,
  { head, through = 0, holds }: Standing,
): string | undefined => {
  if (!last) return
  if (!head) return 'its branch is gone'
  if (!holds) return `its history no longer contains ${last.head}`
  if (through < last.through) {
    return `its last erasure went from ${last.through} to ${through}`
  }
}

/** Read a witness once and record its head. Answers what the branch lost, in
 * which case the record is left as it was. */
export let follow = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  { repository, branch, ledger }: Followed,
  standing: ReturnType<typeof github>['standing'],
): Promise<string | undefined> => {
  let eid = witnessEid({ repository, branch, ledger })
  let [row] = await graph.get([eid], ['backup_witness'])
  let last = row?.backup_witness as (Comp & Record) | undefined
  let now = await standing(ledger, last?.head)
  let loss = lost(last, now)
  if (loss) return loss
  let { head, through } = now
  if (last?.head == head && last?.through == through) return
  await graph.apply([{
    entity: { eid },
    backup_witness: { repository, branch, ledger, head, through },
  }])
}

let signedIn = async () => {
  let { success, code, stdout } = await command('gh', {
    args: ['auth', 'token'],
    stdout: 'piped',
    stderr: 'null',
    signal: AbortSignal.timeout(15_000),
  }).output()
  let key = new TextDecoder().decode(stdout).trim()
  if (!success || !key) {
    throw new Error(`gh gave no GitHub token (exit ${code})`)
  }
  return key
}

/** Follow the configured witness while this host holds the role. */
export let service = async (
  host: Pick<Host, 'graph' | 'report'>,
  options: Options,
  signal: AbortSignal,
): Promise<void> => {
  let { witness } = options
  if (!witness) return
  let { standing } = github(witness, {
    key: () => options.key ?? signedIn(),
    fetch: options.fetch,
  })
  let report = async (error: unknown, step: string) => {
    let tags = {
      package: '@yaks/backup',
      step,
      repository: witness.repository,
      branch: witness.branch,
    }
    if (host.report) {
      await host.report(error, { fault: `backup-witness:${step}`, tags })
    } else console.error(tags, error)
  }
  let told: string | undefined
  let outage: Outage | undefined
  while (!signal.aborted) {
    try {
      let loss = await follow(host.graph, witness, standing)
      outage = undefined
      if (loss && loss != told) {
        await report(
          new Error(`The backup witness was rewound or altered: ${loss}`),
          'rewound',
        )
      }
      told = loss
    } catch (error) {
      if (signal.aborted) return
      let next = failing(outage, Date.now(), { limit: UNREAD })
      outage = next.outage
      if (next.stayed != null) await report(error, 'read')
    }
    await sleep(options.every ?? EVERY, signal)
  }
}
