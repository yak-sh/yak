/**
 * What an ad network says of the ads it ran for a site, in one shape for
 * every network, so the admin's Funnel (./admin-funnel-view.ts) sets what an
 * ad cost beside what the people it sent did here. An ad is joined to the
 * funnel's counts by the campaign its link's tags name
 * (./platform-arrival.ts `campaign`).
 *
 * @module
 */

/** One ad as its network reports it. */
export type Ad = {
  /** the network's own id for it */
  id: string
  /** the ad group it runs in, by the name the network has for it */
  group: string
  /** what it says */
  words: string
  /** its picture's address, where it has one */
  picture?: string
  /** where a click on it leads */
  link?: string
  /** the campaign the funnel counts its visitors under: its link's
   * `source/medium/campaign`, or '' for a link that names none */
  campaign: string
  /** its link's `utm_content`, which tells it from the others of its
   * campaign */
  content?: string
  /** whether the network is showing it now */
  running: boolean
  /** when it began to run, and when it is set to stop */
  from?: string
  until?: string
  /** what it did on each UTC day from the day `from`, oldest first: dollars
   * spent, times shown and clicks on its link */
  days: { from: string; spend: number[]; views: number[]; clicks: number[] }
}

/** One network's ads, and when it was asked. */
export type AdReport = {
  /** the source its links name: `x`, `meta`, `google` */
  network: string
  /** what a person calls it: `X` */
  title: string
  /** when the network answered these numbers */
  at?: string
  ads: Ad[]
  /** why it could not be read, in a sentence, where it could not; `ads` are
   * then the last ones read, or none */
  failed?: string
}

/** What an ad spent, was shown and was clicked from the day of `since`. */
export let adTotals = (
  ad: Ad,
  since: string,
): { spend: number; views: number; clicks: number } => {
  let skip = Math.max(
    0,
    Math.round(
      (Date.parse(since.slice(0, 10)) - Date.parse(ad.days.from)) / 86_400_000,
    ),
  )
  let sum = (all: number[]) => all.slice(skip).reduce((a, b) => a + b, 0)
  return {
    spend: sum(ad.days.spend),
    views: sum(ad.days.views),
    clicks: sum(ad.days.clicks),
  }
}
