// Triage from the tracker summary, without reading occurrences on each pass.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { human, short } from '@yaks/id'
import { operatorOf } from '@yaks/session'

import { minuteRate } from '@yaks/tracker'

// The rate an incident starts at.
let INCIDENT = 10

/// failedBuild({ entity: { eid: 'b' }, bug: { fault: 'build failed:yak:build command: E1' } }) -> 'yak'
/// failedBuild({ entity: { eid: 'b' }, bug: { fault: 'the build failed' } }) -> undefined
/** The Worker whose failed production build a bug is, by the fault
 * @yaks/cloudflare/build-events files it under. */
export let failedBuild = (row: Bundle): string | undefined =>
  /^build failed:([\w-]+):/.exec(
    String((row.bug as Comp | undefined)?.fault ?? ''),
  )?.[1]

/** Hits a minute. A failed production build is an incident from its first
 * report: it is reported once a push, and nothing deploys until it is fixed. */
export let rate = (row: Bundle, now: number): number =>
  Math.max(
    minuteRate((row.bug as Comp | undefined)?.minutes, now),
    failedBuild(row) ? INCIDENT : 0,
  )

export let urgent = (rate: number): boolean => rate >= INCIDENT
export let priority = (rate: number): number =>
  urgent(rate) ? 0 : rate >= 5 ? 0.5 : 1

/**
 * Who a bug hurts, for the order bugs take fixers in: 0 a yaks.app customer,
 * 1 yaks.app, 2 only this box, such as a bench. A Worker's code runs from
 * `/bundle`; any other path names a machine of ours.
 *
 * ```ts
 * import { hurts } from './pressure.ts'
 * import { equal } from '@yaks/testing'
 *
 * let bug = (bug: Record<string, unknown>) => ({ entity: { eid: 'b' }, bug })
 * equal(hurts(bug({ account: 'person' })), 0)
 * equal(hurts(bug({ account: 'test', spot: 'file:///bundle/entry.js:1' })), 1)
 * equal(hurts(bug({ spot: 'chunk.js:1' })), 1)
 * equal(hurts(bug({ spot: 'file:///home/me/code/bench/monitor.ts:189' })), 2)
 * ```
 */
export let hurts = (row: Bundle, box = false): number => {
  let { account, waited, spot } = row.bug as Comp
  if (account == 'person' || Number(waited ?? 0) > 0) return 0
  return box ||
      /^(?:file:\/\/)?\/(?!bundle\/)|^ext:deno/.test(String(spot ?? ''))
    ? 2
    : 1
}

/** The store's own failures aren't suitable for a small-model trial. The
 * fault wording also covers builds where a source location isn't available. */
export let storeFailure = (row: Bundle): boolean => {
  let { spot, fault } = row.bug as Comp
  let { title } = (row.doc ?? {}) as Comp
  return /(?:^|\/)packages\/(?:sqlite|store)\//i.test(String(spot ?? '')) ||
    /\b(?:store (?:guarded )?write failed|a versioned write outside a unit of the store|a write went async inside a transaction)\b/i
      .test(`${fault ?? ''}\n${title ?? ''}`)
}

/** One notice per opening, even after a restart or a second tracker replay.
 * If no operator can hear now, leave it for the project's next operator. */
export let incidentKnock = async (
  g: Graph,
  bug: Bundle,
  task: Bundle,
  home: string | undefined,
  pace: number,
  read: string,
  work: string,
): Promise<Bundle[]> => {
  let filed = (task.filed as Comp | undefined)?.project
  let project = home || String(filed ?? '')
  if (!project || !g.vocab.comp('knock')) return []
  let opening = (bug.regressed as Comp | undefined)?.at
  let eid = identityEid('heal_incident', [
    work,
    String(opening ?? ''),
  ])
  // The document is the receipt, independent of delivery marks or routing.
  if ((await g.get([eid], ['doc'])).some((row) => row.doc)) return []
  let target = await operatorOf(g, project) ?? project
  let worker = failedBuild(bug)
  return [{
    entity: { eid },
    $was: { doc: { title: null } },
    knock: { target, about: task.entity.eid },
    ...(g.vocab.comp('routine') ? { routine: null } : {}),
    doc: {
      title: '',
      body: `Unattended bug ${short(bug.entity.eid)}: ${
        worker
          ? `the production build of ${worker} failed, so what lands on ` +
            'main may not deploy until it is fixed.'
          : `${Math.round(pace)} capped hits/min over the last five minutes.`
      }\n\n` +
        `Work: ${human(g.vocab)(task)}. Read the bug with \`${read}\`.`,
    },
  }]
}
