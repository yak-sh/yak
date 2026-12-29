/**
 * X's ads as an {@link AdReport}: what X's own MCP server
 * (@yaks/connections x-ads.json) answers for an ads account's ads, their
 * words, pictures and links, and what each spent, was shown and was clicked
 * hour by hour over the last week, added up by UTC day. X answers a week at
 * most in one call. Meta's and Google's readers answer the same shape.
 *
 * @module
 */
import type { Ad, AdReport } from './ad-report.ts'

/** Where X's ads server answers (@yaks/connections x-ads.json `mcp`). */
export let SERVER = 'https://ads-api.x.com/mcp'

/** Calls one of the server's tools, and answers what it said, as JSON. */
export type AdsCall = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>

type Listed<T> = { data?: T[] }
type Promoted = {
  id: string
  line_item_id: string
  tweet_id: string
  entity_status?: string
}
type Group = {
  id: string
  name?: string
  entity_status?: string
  start_time?: string
  end_time?: string
}
type Post = {
  id_str?: string
  tweet_id?: string
  full_text?: string
  text?: string
  card_uri?: string
}
type Card = {
  card_uri: string
  components?: {
    type: string
    media_key?: string
    media_metadata?: Record<string, { url?: string }>
    destination?: { url?: string }
  }[]
}
type Stats = {
  id: string
  id_data?: { metrics?: Record<string, (number | null)[] | null> }[]
}

let HOUR = 3_600_000
let DAY = 24 * HOUR
let ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

/**
 * The campaign the funnel counts a link's visitors under, and its
 * `utm_content`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { tagged } from '@yaks/visits/x-ads'
 * assertEquals(
 *   tagged('https://yaks.app/games?utm_source=x&utm_medium=cpc&utm_campaign=games&utm_content=build'),
 *   { campaign: 'x/cpc/games', content: 'build' },
 * )
 * assertEquals(tagged('https://yaks.app/'), { campaign: '' })
 * ```
 */
export let tagged = (link = ''): { campaign: string; content?: string } => {
  let q = URL.parse(link)?.searchParams
  let parts = ['utm_source', 'utm_medium', 'utm_campaign'].map((k) =>
    q?.get(k) ?? ''
  )
  let content = q?.get('utm_content')
  return {
    campaign: parts.some(Boolean) ? parts.join('/') : '',
    ...content ? { content } : {},
  }
}

/**
 * Hourly numbers from the hour `from`, added up by UTC day from the day of
 * `from`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { daily } from '@yaks/visits/x-ads'
 * let from = Date.parse('2026-12-28T22:00:00Z')
 * assertEquals(daily([1, 2, 4, null], from), [3, 4])
 * ```
 */
export let daily = (
  hours: (number | null)[] | null | undefined,
  from: number,
): number[] => {
  let first = Date.parse(ymd(from))
  let out: number[] = []
  ;(hours ?? []).forEach((n, i) => {
    let at = Math.floor((from + i * HOUR - first) / DAY)
    out[at] = (out[at] ?? 0) + (n ?? 0)
  })
  return Array.from(out, (n) => n ?? 0)
}

/** The ads of the first ads account the server reaches, over the week to
 * `now`. */
export let xAds = async (
  call: AdsCall,
  now: number = Date.now(),
): Promise<AdReport> => {
  let report = { network: 'x', title: 'X', at: new Date(now).toISOString() }
  let accounts = await call('list_ads_accounts', {}) as Listed<{ id: string }>
  let account_id = accounts.data?.[0]?.id
  if (!account_id) return { ...report, ads: [] }
  let [promoted, groups, cards] = await Promise.all([
    call('list_promoted_posts', { account_id }) as Promise<Listed<Promoted>>,
    call('list_line_items', { account_id }) as Promise<Listed<Group>>,
    call('list_cards', { account_id }) as Promise<Listed<Card>>,
  ])
  let ads = (promoted.data ?? []).slice(0, 20)
  if (!ads.length) return { ...report, ads: [] }
  let end = Math.ceil(now / HOUR) * HOUR
  let start = end - 7 * DAY
  let [posts, stats] = await Promise.all([
    call('list_account_posts', {
      account_id,
      tweet_type: 'PUBLISHED',
      tweet_ids: ads.map((a) => a.tweet_id).join(','),
    }) as Promise<Listed<Post>>,
    call('get_account_stats', {
      account_id,
      entity: 'PROMOTED_TWEET',
      entity_ids: ads.map((a) => a.id).join(','),
      granularity: 'HOUR',
      metric_groups: 'ENGAGEMENT,BILLING',
      placement: 'ALL_ON_TWITTER',
      start_time: new Date(start).toISOString().replace('.000', ''),
      end_time: new Date(end).toISOString().replace('.000', ''),
    }) as Promise<Listed<Stats>>,
  ])
  let from = ymd(start)
  return {
    ...report,
    ads: ads.map((a): Ad => {
      let group = groups.data?.find((g) => g.id == a.line_item_id)
      let post = posts.data?.find((p) => (p.id_str ?? p.tweet_id) == a.tweet_id)
      let parts = cards.data?.find((c) => c.card_uri == post?.card_uri)
        ?.components ?? []
      let media = parts.find((c) => c.media_metadata)
      let link = parts.find((c) => c.destination?.url)?.destination?.url
      let m = stats.data?.find((s) => s.id == a.id)?.id_data?.[0]?.metrics ?? {}
      return {
        id: a.id,
        group: group?.name ?? a.line_item_id,
        words: post?.full_text ?? post?.text ?? '',
        picture: media?.media_metadata?.[media.media_key ?? '']?.url,
        link,
        ...tagged(link),
        running: a.entity_status == 'ACTIVE' &&
          group?.entity_status == 'ACTIVE',
        from: group?.start_time,
        until: group?.end_time,
        days: {
          from,
          spend: daily(m.billed_charge_local_micro, start).map((n) => n / 1e6),
          views: daily(m.impressions, start),
          clicks: daily(m.link_clicks, start),
        },
      }
    }),
  }
}
