import { isAddress, websiteAddress } from './media-file.js'

export let uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let dayAt = (at, zone) =>
  new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'short',
    timeZone: zone,
  }).format(new Date(at))

export let pastEvent = (event, now) =>
  event.ends
    ? event.ends <= now
    : dayAt(event.starts, event.zone) < dayAt(now, event.zone)

export let ready = (row) => {
  let event = row.lovedfirst_event
  return !!(row.fundraiser_page?.title &&
    (event
      ? event.starts && event.zone && event.place
      : row.lovedfirst_campaign?.goal_cents > 0))
}

export let groups = (rows, now) => {
  let byStart = (a, b) =>
    a.lovedfirst_event.starts.localeCompare(b.lovedfirst_event.starts)
  let events = rows.filter((row) => ready(row) && row.lovedfirst_event)
  return {
    upcoming: events.filter((row) => !pastEvent(row.lovedfirst_event, now))
      .sort(byStart),
    past: events.filter((row) => pastEvent(row.lovedfirst_event, now)).sort((
      a,
      b,
    ) => byStart(b, a)),
    campaigns: rows.filter((row) => ready(row) && row.lovedfirst_campaign),
  }
}

let text = (s) =>
  s.replaceAll('\\', '\\\\').replaceAll(/\r\n|\r|\n/g, '\\n')
    .replaceAll(',', '\\,').replaceAll(';', '\\;')

let utc = (s) => new Date(s).toISOString().replace(/[-:]|\.\d{3}/g, '')
let fold = (line) => {
  let lines = ['']
  let bytes = 0
  let encoder = new TextEncoder()
  for (let char of line) {
    let size = encoder.encode(char).length
    if (bytes + size > 75) {
      lines.push(' ')
      bytes = 1
    }
    lines[lines.length - 1] += char
    bytes += size
  }
  return lines.join('\r\n')
}

export let calendar = (row, address, at) => {
  let { title, body } = row.fundraiser_page
  let { starts, ends, place } = row.lovedfirst_event
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Loved First//Events//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    'UID:' + row.entity.eid + '@' + address.hostname,
    'DTSTAMP:' + utc(at),
    'DTSTART:' + utc(starts),
    ...(ends ? ['DTEND:' + utc(ends)] : []),
    'SUMMARY:' + text(title),
    'LOCATION:' + text(place),
    'DESCRIPTION:' + text(body ?? ''),
    'URL:' + address.href,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(fold).join('\r\n')
}

export let picture = ({ lovedfirst_media: media } = {}) => {
  if (media?.kind !== 'Photo') return null
  let src = /^[0-9a-f]{64}$/.test(media.admin_blob ?? '')
    ? '../website-admin/gallery-media/' + media.admin_blob
    : isAddress(websiteAddress(media))
    ? 'api/blob/' + websiteAddress(media) + '?width=960'
    : /^media\/[a-z0-9-]+\.(?:webp|png|jpe?g)$/i.test(media.asset ?? '')
    ? media.asset
    : ''
  return src
    ? { src, alt: media.alt ?? '', caption: media.caption ?? '' }
    : null
}
