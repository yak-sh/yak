import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

export type TurnPart = {
  turn: string
  phase: string
  at: string
  ms: number
  name?: string
  model?: string
  first?: number
  last?: number
  cache?: 'warm' | 'cold'
  cached?: number
  uncached?: number
  budget?: number
  space?: string
  session?: string
  commit?: string
  stages?: string
}

/** A stable part id lets the tracker receive the same measurement again. */
export let turnPart = (part: TurnPart, key: string = part.phase): Bundle => ({
  entity: { eid: derivedEid(`operator-turn|${part.turn}|${key}`) },
  turn_part: part,
})
