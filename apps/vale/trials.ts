import { ABILITIES } from './abilities.ts'
import { comp } from './bundle.ts'
import { ITEMS } from './items.ts'
import type { Pair } from './moves.ts'
import type { Bundle } from './net.ts'

export type Trial = {
  id: string
  title: string
  weapon: string
  pair: Pair
  skill: string
  teach: string
  change: string
}

export let TRIALS: Trial[] = [
  {
    id: 'hammer',
    title: 'Hammer · Turn the bite',
    weapon: 'hammer1',
    pair: ['brace', 'bell'],
    skill: 'heft',
    teach:
      'Wait for the red bite circle to grow, then Brace. After a block, ring Bell while the wolves are close.',
    change:
      'Undertow pulls foes toward Brace. Stand between the two flanks and pull them into Bell’s reach.',
  },
  {
    id: 'bow',
    title: 'Bow · Lead the pack',
    weapon: 'bow1',
    pair: ['stake', 'spring'],
    skill: 'steady',
    teach:
      'Plant Stake, back away and let the wolves close on the stake. Use Spring while they are over it.',
    change:
      'Briar Fence vaults away and leaves a stake at both ends. Let the flanks chase into either circle, then use Spring.',
  },
  {
    id: 'dagger',
    title: 'Daggers · Cut back',
    weapon: 'dagger1',
    pair: ['slip', 'recall'],
    skill: 'fleet',
    teach:
      'Aim through the wolves and Slip past them. Move to line up the pursuers, then Recall along the thread.',
    change:
      'Shed Skin leaves a decoy at the start of Slip. Let the flankers bunch around the decoy, then Recall through them.',
  },
]

export type Round = 'first' | 'borrow' | 'rematch'
export type Match = { trial: Trial; round: Round }
export type Trials = ReadonlySet<string>
export let NO_TRIALS: Trials = new Set()

export let stamp = ({ trial, round }: Match): string =>
  `rack:${trial.id}:${round}`

export let cleared = (rows: Bundle[]): Trials =>
  new Set(
    rows.map((r) => comp(r, 'journal')).flatMap((j) =>
      j.step == 'done' && typeof j.quest == 'string' &&
        j.quest.startsWith('rack:')
        ? [j.quest]
        : []
    ),
  )

export let won = (wins: Trials, trial: Trial, round: Round): boolean =>
  wins.has(stamp({ trial, round }))

export let rematchOf = (wins: Trials, trial: Trial): Trial | undefined =>
  TRIALS.find((other) => other.id != trial.id && won(wins, other, 'borrow'))

export let coachOf = (wins: Trials): Trial | undefined =>
  TRIALS.find((t) => won(wins, t, 'borrow')) ??
    TRIALS.find((t) => won(wins, t, 'first'))

export let available = (t: Trial): boolean =>
  !!ITEMS[t.weapon] && t.pair.every((id) => !!ABILITIES[id])
