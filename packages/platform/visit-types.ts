// An app's visits and a shared thing's ratings, as a tool's host reads them
// (./tool-reach.ts) and the pages draw them.

/** The mean of each counting space's latest stars, and how many spaces. */
export type Stars = { stars: number; count: number }

/** A day's views, or a name (a page, a site, a country) and its views. */
/** How many visits were people's, likely bots' and verified bots', and how
 * many from before visits were told apart nothing tells apart. */
export type Split = {
  people: number
  bots: number
  verified: number
  unknown: number
}

export type Day = { day: string; views: number }

export type Line = { name: string; views: number }

/** One app's views over the last `days`: people's alone, or every visit
 * where `bots`. */
export type Counted = {
  days: number
  bots: boolean
  total: number
  split: Split
  daily: Day[]
  pages: Line[]
  from: Line[]
  /** where the browsers that first came in the window came from, a source
   * a line (@yaks/visits/arrival `sourceOf`); none from a reader older
   * than first arrivals */
  arrived?: Line[]
  countries: Line[]
}

/** What an app's people are shown, and when it was counted. */
export type Stats = Counted & { at: string; arrived: Line[] }

/** One page of a browser's trail. */
export type Step = {
  at: string
  path: string
  site: string
  source: string
  country: string
}
