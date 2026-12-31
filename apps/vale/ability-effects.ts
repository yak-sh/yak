// An ability's effects are plain data shared by combat, descriptions and
// skill forms. The Store keeps their allowed shapes in the app vocabulary.

import type { AreaEffect as GroundEffect } from '@yaks/game'

/** What a hero can leave on the ground and use again. */
export type AnchorKind =
  | 'trap'
  | 'thread'
  | 'decoy'
  | 'banner'
  | 'grove'
  | 'fault'

/** What must be true of a foe struck, or, for `countered`, of the hero: that
 * a bite they turned aside left them a counter, which the cast then spends. */
export type When = 'countered' | 'bleeding' | 'slowed' | 'held'

type Direct =
  | { kind: 'damage'; scale: number; hits?: number; sure?: boolean }
  | { kind: 'bleed'; scale: number }
  | { kind: 'stun'; ms: number }
  | { kind: 'dash'; metres: number; behind?: boolean; away?: boolean }
  /** `counter` is how long a bite turned aside leaves a counter ready, in ms */
  | { kind: 'guard'; ms: number; counter?: number }
  /** Leaves an anchor where the hero stands, keeping the newest `most`; `ends`
   * leaves another where the dash stops, and `lure` draws creatures that near.
   * `wire` is strung that many metres across the way the hero faces, and the
   * same move's `stun` takes each creature that crosses it, once */
  | {
    kind: 'plant'
    mark: AnchorKind
    ms: number
    most?: number
    lure?: number
    ends?: boolean
    wire?: number
  }
  /** Uses the hero's own anchors: a blow `radius` about each, or along the line
   * to each without one; `return` runs back to the newest, `keep` leaves them, and
   * `carry` moves them, and any ground area left with them, to the hero */
  | {
    kind: 'reclaim'
    mark: AnchorKind
    radius?: number
    return?: boolean
    keep?: boolean
    carry?: boolean
  }
  | { kind: 'pull'; metres: number; when?: When }
  | { kind: 'push'; metres: number; when?: When }
  /** a further blow's worth of damage, when it holds */
  | { kind: 'bonus'; when: When; scale: number }
  | { kind: 'ward'; share: number }
  | { kind: 'heal'; share: number }
  /** ends my bleeding on each foe struck, and heals this share for each */
  | { kind: 'reap'; share: number }
  | { kind: 'renew' }
  | { kind: 'refund' }
  | { kind: 'dot'; scale: number; ms: number }
  | { kind: 'hot'; share: number; ms: number }
  | {
    kind: 'buff'
    stat: 'damage' | 'armor' | 'speed'
    share: number
    ms: number
  }
  | {
    kind: 'debuff'
    stat: 'damage' | 'armor' | 'speed'
    share: number
    ms: number
  }

export type Ground = Extract<
  Direct,
  { kind: 'damage' | 'heal' | 'dot' | 'hot' | 'buff' | 'debuff' }
>
export type AreaEffect = GroundEffect<Ground> & { kind: 'area' }
export type Effect = Direct | AreaEffect

export type Kind = Effect['kind']

/** The effects that help a hero: the caster, or the ally they chose. */
export type Help = Extract<
  Direct,
  { kind: 'heal' | 'hot' | 'buff' | 'ward' | 'guard' }
>
export let helps = (e: Effect): e is Help =>
  ['heal', 'hot', 'buff', 'ward', 'guard'].includes(e.kind)

/** At most one effect of each kind; a skill replaces that kind's whole value. */
export let changed = (effects: Effect[], edits: Effect[]): Effect[] => {
  let next = [...effects]
  for (let edit of edits) {
    let at = next.findIndex((e) => e.kind == edit.kind)
    if (at < 0) next.push(edit)
    else next[at] = edit
  }
  return next
}

export let effect = <K extends Kind>(
  effects: Effect[],
  kind: K,
): Extract<Effect, { kind: K }> | undefined =>
  effects.find((e): e is Extract<Effect, { kind: K }> => e.kind == kind)
