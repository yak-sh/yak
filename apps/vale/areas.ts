// Mossvale's payload for a generic pulsing ground area.
import {
  type Anchor as GroundAnchor,
  anchors as decodeAnchors,
  type Area as GroundArea,
  areas as decode,
  planted as plant,
} from '@yaks/game'
import type { AreaEffect, Ground } from './ability-effects.ts'
export type { AreaEffect, Ground } from './ability-effects.ts'

export { following, pulse, received, within } from '@yaks/game'
export type Area = GroundArea<Ground, {
  blow: number
  max: number
  element?: string
  /** the anchor left by the same cast; using that up ends this too */
  anchor?: string
}>

/** A trap, thread end, decoy, banner, grove or fault; one with a `lure` draws creatures that
 * many metres off. One with a `wire` is that many metres wide, across `yaw`,
 * and holds each creature that crosses it for `held` ms. */
export type Anchor = GroundAnchor & {
  lure: number
  yaw: number
  wire: number
  held: number
  /** how far about it its owner's move strikes when they use it, or 0 */
  radius: number
  /** its owner has a move that cuts or runs back along the way to it */
  tied: boolean
}

/** How near its owner an anchor must be to be used, in metres. */
export let TETHER = 30

/** A guard held up, by the store's clock: a bite in this time is turned aside. */
export type Raised = { from: number; until: number }

export let raised = (value: unknown): Raised | undefined => {
  let { from, until } = (value ?? {}) as Record<string, unknown>
  return typeof from == 'number' && typeof until == 'number'
    ? { from, until }
    : undefined
}

let amount = (a: object, key: string): number => {
  let n = (a as Record<string, unknown>)[key]
  return typeof n == 'number' ? n : 0
}

export let anchors = (value: unknown): Anchor[] =>
  decodeAnchors(value).map((a) => ({
    ...a,
    lure: amount(a, 'lure'),
    yaw: amount(a, 'yaw'),
    wire: amount(a, 'wire'),
    held: amount(a, 'held'),
    radius: amount(a, 'radius'),
    tied: (a as { tied?: unknown }).tied === true,
  }))

export let areas = (value: unknown): Area[] => decode(value)

export let planted = (
  e: AreaEffect,
  source: string,
  level: string,
  name: string,
  at: { x: number; y: number; z: number },
  now: number,
  blow: number,
  max: number,
  element?: string,
): Area => plant(e, source, level, name, at, now, { blow, max, element })
