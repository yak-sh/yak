// Each Sunday's sermon, from the church's YouTube channel. The channel's
// public feed (its newest 15 uploads, no key or connection needed) is read
// every Saturday, and a sermon row is written for each upload the site does
// not have yet, matched by its video id. A row someone corrected is left alone.
//
// A Sunday stream is listed days before it goes live, so its feed date is
// when it was scheduled, not when it was preached. Its public watch page
// names the broadcast's start, scheduled or past, and that dates the row, in
// the church's own time zone.

/** The channel's feed, then its live streams and all its uploads as
 * playlists (UULV and UU are the channel id with its UC swapped), tried in
 * turn when the channel feed fails. */
export let feeds = (channel: string) => [
  `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`,
  `https://www.youtube.com/feeds/videos.xml?playlist_id=UULV${
    channel.slice(2)
  }`,
  `https://www.youtube.com/feeds/videos.xml?playlist_id=UU${channel.slice(2)}`,
]

/** The channel id a channel's own page names. */
export let pageChannel = (html: string) =>
  html.match(/"(?:externalId|channelId)":"(UC[\w-]{22})"/)?.[1] ??
    html.match(/youtube\.com\/channel\/(UC[\w-]{22})/)?.[1]

export type Video = {
  id: string
  title: string
  published: string
  description: string
  views?: number
  /** When the broadcast starts or started, from its watch page. */
  start?: string
}

export type Row = {
  entity?: { eid: string }
  doc: { title: string; body?: string }
  sermon: { preached: string; speaker?: string; series?: string; video: string }
}

let decoded = (s: string) =>
  s.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (_, e: string) =>
      e[0] == '#'
        ? String.fromCodePoint(
          e[1] == 'x' || e[1] == 'X' ? parseInt(e.slice(2), 16) : +e.slice(1),
        )
        : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<
          string,
          string
        >)[e.toLowerCase()],
  )

let tag = (xml: string, name: string) =>
  decoded(
    xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '',
  ).trim()

/** The uploads an Atom feed lists, newest first. */
export let videos = (xml: string): Video[] =>
  [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: tag(e, 'yt:videoId'),
    title: tag(e, 'title'),
    published: tag(e, 'published'),
    description: tag(e, 'media:description'),
    views: Number(e.match(/<media:statistics views="(\d+)"/)?.[1] ?? NaN),
  })).filter((v) => v.id)

/** When a stream's watch page says its broadcast starts or started. */
export let start = (html: string) => {
  let at = html.match(
    /"liveBroadcastDetails":\{[^}]*"startTimestamp":"([^"]+)"/,
  )
    ?.[1]
  let scheduled = html.match(/"scheduledStartTime":"(\d+)"/)?.[1]
  return at ??
    (scheduled ? new Date(+scheduled * 1000).toISOString() : undefined)
}

/** The video ids a channel's streams page lists, newest first. */
export let pageIds = (html: string) => [
  ...new Set([...html.matchAll(/"videoId":"([\w-]{11})"/g)].map((m) => m[1])),
]

let meta = (html: string, key: string) =>
  decoded(
    html.match(
      new RegExp(`<meta (?:property|name|itemprop)="${key}" content="([^"]*)"`),
    )?.[1] ?? '',
  ).trim()

/** An upload as its watch page tells it, for when the feed cannot be read. */
export let fromWatch = (id: string, html: string): Video | undefined => {
  let title = meta(html, 'og:title') || meta(html, 'title')
  let published = meta(html, 'datePublished') ||
    html.match(/"publishDate":"([^"]+)"/)?.[1] || ''
  if (!title || !published) return
  let views = html.match(/"viewCount":"(\d+)"/)?.[1]
  return {
    id,
    title,
    published,
    description: meta(html, 'og:description') || meta(html, 'description'),
    ...(views ? { views: +views } : {}),
    ...(start(html) ? { start: start(html) } : {}),
  }
}

/** The video id a recording's address names, whichever form it takes. */
export let videoId = (url: string) =>
  url.match(/(?:[?&]v=|\/live\/|youtu\.be\/|\/shorts\/)([\w-]{11})/)?.[1]

let day = (at: Date, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at)

let weekday = (date: string) => new Date(date + 'T12:00:00Z').getUTCDay()
let plus = (date: string, days: number) =>
  new Date(Date.parse(date + 'T12:00:00Z') + days * 864e5).toISOString()
    .slice(0, 10)

/** The Sunday a livestream is preached: the church-time day its broadcast
 * starts, when its watch page says. Without one, a stream still waiting to go
 * live (no views yet) is the Sunday on or after the day it was listed, and
 * anything else the day it went up, or the Sunday before when past midnight.
 * Midweek is not a Sunday service, and has none. */
export let preached = (
  v: Pick<Video, 'published' | 'start' | 'views'>,
  zone = 'UTC',
) => {
  if (v.start) {
    let date = day(new Date(v.start), zone)
    return weekday(date) == 0 ? date : undefined
  }
  let date = day(new Date(v.published), zone)
  if (v.views === 0) return plus(date, (7 - weekday(date)) % 7)
  if (weekday(date) == 0) return date
  if (weekday(date) == 1) return plus(date, -1)
}

/** The feed's uploads the site has no row for yet. */
export let missing = (feed: Video[], rows: Row[]) => {
  let have = new Set(rows.map((r) => videoId(r.sermon.video)))
  return feed.filter((v) => !have.has(v.id))
}

/** "Series (pt. 2) - Title" names its series; a title alone has none. */
export let titled = (title: string) => {
  let [, series, rest] = title.match(/^(.+?)\s+[-–—]\s+(.+)$/) ?? []
  series = series?.replace(/\s*\((?:pt|part)\.?\s*\d+\)\s*$/i, '')
  return !series || /^guest speaker$/i.test(series)
    ? { title }
    : { title: rest, series }
}

/** Who preached: a speaker the site already knows, named in the title or
 * description, else one the description introduces as a pastor or guest
 * speaker, else whoever preaches most. */
export let speaker = (video: Video, known: string[]) => {
  let words = video.title + '\n' + video.description
  return known.find((name) => words.includes(name)) ??
    words.match(
      /(?:[Gg]uest [Ss]peaker|[Pp]astor)\s+(?:-\s+)?([A-Z][a-z]+(?: [A-Z][a-z]+)+)/,
    )?.[1] ??
    mode(known)
}

let mode = (names: string[]) => {
  let n = new Map<string, number>()
  for (let name of names) n.set(name, (n.get(name) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** The sermon rows to add for the feed's uploads the site does not have. */
export let arrivals = (feed: Video[], rows: Row[], zone = 'UTC'): Row[] => {
  let speakers = rows.flatMap((r) => r.sermon.speaker ?? [])
  return missing(feed, rows).flatMap((v) => {
    let sunday = preached(v, zone)
    if (!sunday) return []
    let { title, series } = titled(v.title)
    let by = speaker(v, speakers)
    return [{
      doc: { title, ...(v.description ? { body: v.description } : {}) },
      sermon: {
        preached: sunday,
        ...(by ? { speaker: by } : {}),
        ...(series ? { series } : {}),
        video: `https://www.youtube.com/watch?v=${v.id}`,
      },
    }]
  })
}
