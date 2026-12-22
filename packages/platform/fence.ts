// Which directory writes raise the serving fence (directory-copy.ts in
// workers/yak). A write commits only once the serving copy has fenced its
// copied answers, unless nothing it writes is read by an authorization a
// copied answer gives. Each word says which it is where it is declared, with
// the `fence` keyword; a word that says nothing fences, so a new word is
// always safe and at worst costs its writes a fence.
//
// - `none`: no authorization reads it: a use receipt, a listing's order or
//   test mark, an archetype descriptor.
// - `own`: a row only the directory's own work reads, such as an effect's
//   run or a sign-in code. Neither it nor the stamps on its entity fence.
// - `hold`: what a hold on a space's budget commits. The directory's own
//   transaction refuses a spend past the budget, so no refusal reads a copied
//   balance: a copy that has not heard of it shows a slightly older one.
// - `keep`: it fences, and withdraws nobody's access: a cost, a letter, a
//   title. While the directory is paused under its fence, the copy may answer
//   from before it (serving-copy.ts). Under any other fence the copy drops
//   what it answered before, so a seat, grant or session withdrawn by a write
//   nobody confirmed admits nobody. `hold` withdraws nothing either.

import type { Bundle, Comp } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { PROVENANCE } from '@yaks/graph/provenance'
import type { Keywords, Vocab } from '@yaks/vocab'

/** The URI a vocabulary file declares under `$vocabulary` to use `fence`. */
export let FENCE_URI = 'https://yak.sh/vocab/fence'

/** The `fence` keyword, ready to register with `loadVocab`. */
export let fenceKeywords: Keywords = {
  uri: FENCE_URI,
  comp: ['fence'],
  doc: {
    $defs: {
      fence: {
        description:
          'How a directory write of this component is fenced against the serving copy: "none" when no authorization reads it, "own" for a row only the directory\'s own work reads (its stamps raise none either), "hold" for what a hold on a space\'s budget commits, "keep" when it fences but can withdraw nobody\'s access, so answers from before it may stand while the directory is paused. Left out, it fences and no earlier answer stands.',
        enum: ['none', 'own', 'hold', 'keep'],
      },
    },
  },
}

/** How a vocabulary's words fence a directory write. */
export type Fences = {
  /** Whether a write of `bundles` raises no fence; in a budget hold, with
   * `held`. A delete always fences: see `unheld`. */
  unfenced(bundles: Bundle[], held?: boolean): boolean
  /** Whether a write of `bundles` can withdraw nobody's access, so the copy
   * may stand on its answers from before it. A delete may withdraw some. */
  keeps(bundles: Bundle[]): boolean
  /** Whether entities as they stand hold nothing an authorization reads, so
   * deleting them raises no fence. */
  unheld(rows: Bundle[]): boolean
  /** Whether a write is a hold on a space's budget: a held spend, written
   * with nothing a hold does not commit. */
  hold(bundles: Bundle[]): boolean
}

let STAMPS = new Set(PROVENANCE)

/**
 * The fences `vocab`'s words declare.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * import { fenceKeywords, fences } from '@yaks/platform/fence'
 * let f = fences(loadVocab([{
 *   $defs: {
 *     used: { component: true, fence: 'none' },
 *     effect: { component: true, fence: 'own' },
 *     spend: { component: true, fence: 'hold' },
 *     cost: { component: true, fence: 'keep' },
 *     member: { component: true },
 *   },
 * }], [fenceKeywords]))
 * let row = (eid: string, rest: object) => ({ entity: { eid }, ...rest })
 * equal([
 *   f.unfenced([row('a', { used: {} })]),
 *   f.unfenced([row('a', { member: {} })]),
 *   f.unfenced([row('r', { effect: {}, updated: {} })]),
 *   f.unfenced([row('a', { used: {}, updated: {} })]),
 *   f.unfenced([row('s', { spend: { held: true } })]),
 *   f.unfenced([row('s', { spend: { held: true } })], true),
 *   f.hold([row('s', { spend: { held: true } })]),
 *   f.hold([row('s', { spend: {} })]),
 *   f.unheld([row('r', { effect: {}, created: {} })]),
 *   f.unfenced([row('a', { cost: {} })]),
 *   f.keeps([row('a', { cost: {}, used: {}, updated: {} })]),
 *   f.keeps([row('a', { cost: {}, member: {} })]),
 *   f.keeps([row('a', { $delete: true })]),
 * ], [
 *   ...[true, false, true, false, false, true, true, false, true],
 *   ...[false, true, false, false],
 * ])
 * ```
 */
export let fences = (vocab: Vocab): Fences => {
  let classOf = (name: string) => vocab.comp(name)?.keywords.fence
  let free = (name: string, held = false) => {
    let c = classOf(name)
    return c == 'none' || c == 'own' || held && c == 'hold'
  }
  // Content can belong to a published skill. Only a new receipt's body is
  // ledger bookkeeping; the guard prevents this from editing an existing row.
  let receipt = (b: Bundle) =>
    classOf('result') == 'own' &&
    (b.result as Comp | undefined)?.call != null &&
    b.$was?.entity?.eid === null
  let unfenced = (bundles: Bundle[], held = false) => {
    let own = new Set(
      bundles.filter((b) => comps(b).some(([n]) => classOf(n) == 'own'))
        .map((b) => b.entity.eid),
    )
    return bundles.every((b) =>
      !dead(b) &&
      comps(b).every(([name]) =>
        free(name, held) ||
        name == 'content' && receipt(b) ||
        STAMPS.has(name) && (held || own.has(b.entity.eid))
      )
    )
  }
  return {
    unfenced,
    keeps: (bundles) =>
      bundles.every((b) =>
        !dead(b) &&
        comps(b).every(([name]) =>
          free(name, true) || classOf(name) == 'keep' || STAMPS.has(name)
        )
      ),
    unheld: (rows) =>
      rows.every((b) =>
        comps(b).every(([name]) => free(name) || STAMPS.has(name))
      ),
    hold: (bundles) =>
      bundles.some((b) => (b.spend as { held?: unknown } | undefined)?.held) &&
      bundles.every((b) =>
        !b.spend || (b.spend as { held?: unknown }).held === true
      ) &&
      unfenced(bundles, true),
  }
}

type FencePhase = 'queued' | 'copy begin' | 'regional fence' | 'write'
type FenceStage = {
  phase: FencePhase
  at: number
  end?: number
  revision?: number
}

export type FenceActivity = {
  turn: number
  entry: string
  write: string
  stages: FenceStage[]
  step: (phase: FencePhase, revision?: number) => void
  end: () => void
}

let turn = 0

/** A bounded label made of declared words, without IDs or property values. */
export let fenceWrite = (vocab: Vocab, bundles: Bundle[]): string => {
  let names = new Set<string>()
  for (let bundle of bundles.slice(0, 8)) {
    if (dead(bundle)) names.add('$delete')
    else {
      for (let [name] of comps(bundle)) {
        if (vocab.comp(name)) names.add(name)
      }
    }
    if (names.size >= 8) break
  }
  let words = [...names].slice(0, 8).join(', ').slice(0, 120)
  return words ? `apply ${words}` : 'apply'
}

/** A directory turn and the work it did before committing or leaving. */
export let fenceActivity = (
  entry: string,
  write: string,
  now: () => number,
): FenceActivity => {
  let stage: FenceStage = { phase: 'queued', at: now() }
  let stages = [stage]
  return {
    turn: ++turn,
    entry,
    write,
    stages,
    step: (phase: FencePhase, revision?: number) => {
      let at = now()
      stage.end = at
      stages.push(stage = { phase, at, revision })
    },
    end: () => void (stage.end ??= now()),
  }
}

type Blocker = Pick<FenceActivity, 'turn' | 'entry' | 'write'> & {
  phase: FencePhase
  at: number
  revision?: number
  ms: number
}

export type FenceWaits = {
  longest: () => Blocker[]
  total: () => number
  /** A write of this request's own, whose phases `spent` counts. */
  mine: (activity: FenceActivity) => void
  /** The time spent in `phase`, by this request's own writes and by the
   * turns it waited behind. */
  spent: (phase: FencePhase) => number
  observe: () => {
    behind: (owner: FenceActivity | undefined) => void
    end: () => void
  }
}

/** The longest observed stretches a writer spent behind activities at the head.
 * Clip phase times to the wait so work before it or after release adds none. */
export let fenceWaits = (now: () => number): FenceWaits => {
  let longest: Blocker[] = []
  let total = 0
  let behind = new Map<FencePhase, number>()
  let mine: FenceActivity[] = []
  return {
    longest: () => longest,
    total: () => total,
    mine: (activity) => void mine.push(activity),
    spent: (phase) =>
      mine.flatMap((a) => a.stages).reduce(
        (sum, s) => s.phase == phase ? sum + (s.end ?? now()) - s.at : sum,
        behind.get(phase) ?? 0,
      ),
    observe: () => {
      let ahead: FenceActivity | undefined, from = now()
      let end = (to: number) => {
        if (!ahead) return
        let { turn, entry, write, stages } = ahead
        for (let { phase, revision, at, end } of stages) {
          let ms = Math.min(to, end ?? to) - Math.max(from, at)
          if (ms <= 0) continue
          total += ms
          behind.set(phase, (behind.get(phase) ?? 0) + ms)
          longest.push({ turn, entry, write, phase, at, revision, ms })
        }
        longest.sort((a, b) => b.ms - a.ms)
        if (longest.length > 4) longest.length = 4
      }
      return {
        behind: (owner: FenceActivity | undefined) => {
          let at = now()
          end(at)
          ahead = owner
          from = at
        },
        end: () => end(now()),
      }
    },
  }
}
