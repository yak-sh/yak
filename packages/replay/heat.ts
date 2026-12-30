// What a list of recordings and a heatmap say of their rows, as pure
// functions the viewer (./view.ts) runs too.

/** What brought a page view's browser: the campaign its link named and which
 * of the campaign's links it was, the site that linked to the page, and the
 * app whose badge it followed. */
export type Brought = {
  campaign?: string
  content?: string
  from?: string
  app?: string
}

/** A `replay` row's own words. */
export type View = Brought & {
  view: string
  session: string
  path: string
  at: string
  until: string
  width: number
  height: number
  page: number
  depth: number
}

/** A `replay_click` row's own words. */
export type Spot = {
  path: string
  x: number
  y: number
  width: number
  at: string
}

/** Which windows a heatmap draws apart: a phone's and a wider one's. */
export type Screen = 'phone' | 'desktop'

/** Phones are narrower than this. */
export let PHONE = 768

export let screenOf = (width: number): Screen =>
  width < PHONE ? 'phone' : 'desktop'

/** The shares of page views that saw at least a quarter, half, three
 * quarters and all of the page, for a heatmap's scroll depth. */
export let reached = (
  views: Pick<View, 'depth'>[],
): { share: number; of: number }[] =>
  [0.25, 0.5, 0.75, 1].map((share) => ({
    share,
    of: views.length
      ? views.filter((v) => v.depth >= share - 0.01).length / views.length
      : 0,
  }))

/**
 * A click as it lands on a snapshot `width` wide: as far from its middle as
 * from the middle of the window it was clicked in, since a page's layout is
 * centered, and as far down.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(placed({ x: 700, y: 40, width: 1400 }, 1200), { x: 600, y: 40 })
 * ```
 */
export let placed = (
  spot: Pick<Spot, 'x' | 'y' | 'width'>,
  width: number,
): { x: number; y: number } => ({
  x: Math.round(spot.x - spot.width / 2 + width / 2),
  y: spot.y,
})
