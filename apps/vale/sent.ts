// What a hero's fight asks of a body another page writes: where a creature is
// pulled or pushed to, and the help an ally is given. The page that owns the
// body does it, once, and says so in its own fight's `ticks`; a page that takes
// the creature over reads those and does not do it again.
import { type Help, helps } from './ability-effects.ts'

/** A creature moved in one life. It is told where to, not how far, so doing
 * it again leaves the creature there. */
export type Move = {
  id: string
  foe: string
  life: number
  x: number
  z: number
  at: number
  until: number
}

export type Aid = {
  id: string
  to: string
  name: string
  until: number
  effects: Help[]
}

/** How long the other page has to hear of one, in ms: longer than a sleeping
 * page keeps its creatures (play.ts `ASLEEP`), so the next page still does it. */
export let HEARD = 5000

let words = (a: Record<string, unknown>, keys: string[]) =>
  keys.every((k) => typeof a?.[k] == 'string')
let numbers = (a: Record<string, unknown>, keys: string[]) =>
  keys.every((k) => Number.isFinite(a?.[k]))

export let moves = (value: unknown): Move[] =>
  Array.isArray(value)
    ? value.filter((m) =>
      words(m, ['id', 'foe']) && numbers(m, ['life', 'x', 'z', 'at', 'until'])
    )
    : []

export let aids = (value: unknown): Aid[] =>
  Array.isArray(value)
    ? value.filter((a) =>
      words(a, ['id', 'to', 'name']) && numbers(a, ['until']) &&
      Array.isArray(a.effects)
    ).map((a) => ({ ...a, effects: a.effects.filter(helps) }))
    : []
