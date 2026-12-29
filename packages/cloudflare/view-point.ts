// The Analytics Engine column layout for app visits and funnel steps.
import type { Point } from './analytics-engine.ts'

// Where the blobs land, so a query says `blob3` and a reader can see why.
export let SPACE: string = 'blob1'
export let SLUG: string = 'blob2'
export let PATH: string = 'blob3'
export let COUNTRY: string = 'blob4'
export let FROM: string = 'blob5'
export let CLIENT: string = 'blob6'
export let CAMPAIGN: string = 'blob7'
export let BUTTON: string = 'blob8'
export let VARIANT: string = 'blob9'
export let VISITOR: string = 'blob10'
export let SOURCE: string = 'blob11'
// How long a wait took, in seconds, on a step that times one.
export let SECONDS: string = 'double2'

// A blob is capped rather than trusted: a path is whatever the visitor typed,
// and 16 KB is the budget for all six of them together.
let CAP = 512

export let clipped = (
  s: string,
): string => (s.length > CAP ? s.slice(0, CAP) : s)

/** One page view, in the order Analytics Engine columns are read back in. */
export type View = {
  app: string
  space: string
  slug: string
  path: string
  country: string
  from: string
  client: string
  status: number
}

/**
 * The data point a view is written as. `blobN` is positional — Cloudflare
 * gives the columns no names — so this order is the schema, and every query in
 * this file reads it back by that order. Appending is safe; reordering is not.
 */
export let point = (v: View): Required<Point> => ({
  indexes: [v.app],
  blobs: [v.space, v.slug, v.path, v.country, v.from, v.client].map(clipped),
  doubles: [v.status],
})
