import { hashOf, missing } from './facebook-plan.js'
import { at, query, row } from './facebook-store.js'

let label = (s) =>
  s?.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''

let localTime = (at, timeZone) => {
  let parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at).map(({ type, value }) => [type, value]),
  )
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour +
    ':' + parts.minute
}

let instant = (date, time, zone) => {
  if (!date || !time || !zone) return
  let wall = date + 'T' + time
  let utc = Date.parse(wall + 'Z')
  let offsets = new Set([-86400000, 0, 86400000].map((delta) => {
    let probe = utc + delta
    return Date.parse(localTime(probe, zone) + 'Z') - probe
  }))
  let valid = [...offsets].map((offset) => utc - offset).filter((at) =>
    localTime(at, zone) === wall
  )
  if (valid.length === 1) return new Date(valid[0]).toISOString()
}

let shared = (existing, observed) =>
  Object.fromEntries(
    Object.entries(observed).filter(([key, value]) =>
      value != null && value !== '' &&
      (existing?.[key] == null || existing[key] === '')
    ),
  )

let draftEvent = (e, flyer) => ({
  starts: instant(e.date, e.time, e.zone),
  ends: instant(e.end_date || e.date, e.end_time, e.zone),
  zone: e.zone,
  place: e.place,
  latitude: e.latitude,
  longitude: e.longitude,
  share: flyer,
})

let forRecord = (held, e, flyer, now) => {
  let campaign = e.kind === 'campaign'
  let part = campaign ? 'lovedfirst_campaign' : 'lovedfirst_event'
  let observed = campaign ? { goal_cents: e.goal } : draftEvent(e, flyer)
  let details = { ...held?.[part], ...shared(held?.[part], observed) }
  let pending = Array.isArray(held?.facebook_event?.missing) &&
    held.facebook_event.missing.length > 0
  let current = held?.facebook_event
  let local = details.starts && details.zone
    ? localTime(Date.parse(details.starts), details.zone)
    : ''
  let proposal = {
    ...e,
    title: held?.fundraiser_page?.title || current?.title || e.title,
    date: local.slice(0, 10) || current?.date || e.date,
    time: local.slice(11) || current?.time || e.time,
    zone: details.zone || current?.zone || e.zone,
    place: details.place || current?.place || e.place,
    price: current?.price ?? e.price,
    raised: current?.raised || e.raised,
  }
  let needs = missing(proposal)
  if (campaign && details.goal_cents == null) needs.push('fundraising goal')
  if (!campaign) {
    if (!details.starts) needs.push('unambiguous start time')
  }
  if (e.unclear) needs.push(e.unclear)
  let body = [
    e.description,
    proposal.raised,
    proposal.price == null
      ? ''
      : proposal.price === 0
      ? 'Free'
      : 'Listed price ' +
        new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
          .format(proposal.price / 100),
  ].filter(Boolean).join('\n\n')

  return {
    fundraiser_page: held?.fundraiser_page
      ? shared(held.fundraiser_page, { title: e.title.slice(0, 160), body })
      : { title: e.title.slice(0, 160), body },
    [part]: shared(held?.[part], observed),
    facebook_event: {
      ...shared(current, {
        kind: e.kind,
        title: e.title,
        date: e.date,
        time: e.time,
        zone: e.zone,
        place: e.place,
        price: e.price,
        raised: e.raised,
        flyer,
      }),
      missing: needs,
    },
    ...(!held || pending) && !needs.length &&
        !held?.facebook_event?.editor_hidden
      ? { fundraiser_published: { at: now } }
      : {},
  }
}

let matches = (row, e) => {
  if (!e.title || label(row.fundraiser_page.title) !== label(e.title)) {
    return false
  }
  if (
    (e.kind === 'campaign') !==
      !!(row.lovedfirst_campaign || row.facebook_event?.kind === 'campaign')
  ) return false
  let starts = row.lovedfirst_event?.starts
  let day = starts
    ? localTime(Date.parse(starts), row.lovedfirst_event.zone).slice(0, 10)
    : row.facebook_event?.date
  return !day || !e.date || day === e.date
}

export let projectEvents = async (app, source, events, images, uses) => {
  if (!events.length) return []
  let [site, links] = await Promise.all([
    query(
      app,
      '.fundraiser_page&?lovedfirst_event&?lovedfirst_campaign&?facebook_event&.limit=1000',
    ),
    query(
      app,
      at('facebook_event_link.source', source) + '&.fields=facebook_event_link',
    ),
  ])
  let linked = new Map(
    links.map((
      { facebook_event_link },
    ) => [facebook_event_link.key, facebook_event_link.event]),
  )
  let rows = [], added = new Set(), now = new Date().toISOString()
  for (let e of events) {
    let key = e.kind + ':' + label(e.title) + ':' +
      (e.kind === 'campaign' ? '' : e.date)
    if (added.has(key)) continue
    added.add(key)
    let candidates = site.filter((row) => matches(row, e))
    let held = linked.has(key)
      ? site.find((r) => r.entity.eid === linked.get(key))
      : undefined
    if (!held && candidates.length === 1) held = candidates[0]
    if (candidates.length > 1 && !held) {
      e = {
        ...e,
        unclear:
          'More than one existing event has this title. Select the intended event.',
      }
    }
    let eid = held?.entity.eid ?? '$event' + added.size
    let blob = e.flyer ? hashOf(images[e.flyer - 1]) : undefined
    let flyer = blob
      ? uses.find((u) => !u.withheld && u.blob === blob)?.media
      : undefined
    let projection = forRecord(held, e, flyer, now)
    rows.push(row(eid, {
      ...projection,
      ...(!held
        ? {
          $was: { facebook_event_key: { key: null } },
          facebook_event_key: {
            key: e.title && (e.date || e.kind === 'campaign')
              ? key
              : source + ':' + added.size,
          },
        }
        : {}),
    }))
    if (!linked.has(key)) {
      rows.push(row('$eventLink' + added.size, {
        facebook_event_link: { source, event: eid, key },
      }))
    }
    if (flyer) {
      rows.push(row('$flyer' + added.size, {
        facebook_flyer: { event: eid, media: flyer },
        lovedfirst_event_photo: { event: eid, media: flyer },
      }))
    }
  }
  return rows
}
