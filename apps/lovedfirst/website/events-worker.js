import shell from './events.html' with { type: 'text' }
import {
  calendar,
  groups,
  pastEvent,
  picture,
  ready,
  uuid,
} from './event-data.js'
import {
  checkout,
  detail,
  esc,
  eventHero,
  link,
  listing,
  receiptOnly,
} from './events-view.js'

let quiet = { 'cache-control': 'no-store' }
let read = async (env, q) => {
  let response = await env.APP.fetch('/query?' + new URLSearchParams({ q }))
  if (!response.ok) throw new Error('The event store could not answer.')
  return response.json()
}

let kept = '&?fundraiser_page&?lovedfirst_event&?lovedfirst_campaign'
let published = '.fundraiser_published&(.lovedfirst_event|.lovedfirst_campaign)'
let list = (env) => read(env, published + kept + '&.limit=1000')
let find = async (env, id) =>
  (await read(env, '.entity.eid=' + id + '&' + published + kept))[0]

let pictures = async (env, ids) => {
  if (!ids.length) return new Map()
  let rows = await read(
    env,
    '.entity.eid=' + [...new Set(ids)].join(',') + '&.lovedfirst_media',
  )
  return new Map(
    rows.map((row) => [row.entity.eid, picture(row)]).filter(([, photo]) =>
      photo
    ),
  )
}
let relations = (env, ids, flyers = false) =>
  ids.length
    ? read(
      env,
      '.lovedfirst_event_photo.event=' + ids.join(',') +
        '&.lovedfirst_event_photo' + (flyers ? '&.facebook_flyer' : '') +
        '&.limit=1000',
    )
    : []

let listingPhotos = async (env, events) => {
  let links = await relations(env, events.map(({ entity }) => entity.eid))
  let images = await pictures(
    env,
    links.map((row) => row.lovedfirst_event_photo.media),
  )
  let covers = new Map()
  for (let row of links) {
    let { event, media } = row.lovedfirst_event_photo
    if (!covers.has(event) && images.has(media)) {
      covers.set(event, images.get(media))
    }
  }
  return covers
}

let confirmed = (eid, test) =>
  '.fundraiser_purchase.page=' + eid + '&.fundraiser_confirmed' +
  '&.fundraiser_purchase.test=' + test
let purchased = (eid, test) =>
  '.fundraiser_purchase.offer=' + eid + '&.fundraiser_confirmed' +
  '&.fundraiser_purchase.test=' + test

let available = async (env, { entity, fundraiser_offer: offer }) => ({
  ...offer,
  id: entity.eid,
  ...(offer.capacity == null ? {} : {
    remaining: Math.max(
      0,
      offer.capacity -
        (await read(env, purchased(entity.eid, !!offer.test) + '&.count'))
          .count,
    ),
  }),
})

let offers = async (env, page, at) => {
  let rows = await read(
    env,
    '.fundraiser_offer.page=' + page +
      '&.fundraiser_offer&.limit=100',
  )
  return Promise.all(
    rows
      .filter((row) =>
        !row.fundraiser_offer.closes || row.fundraiser_offer.closes > at
      )
      .map((row) => available(env, row)),
  )
}

let campaign = async (env, row, at) => {
  let id = row.entity.eid
  let filter = confirmed(id, false)
  let names = row.lovedfirst_campaign.show_names
    ? await read(
      env,
      filter +
        '&.fundraiser_purchase.public_name&.fields=fundraiser_purchase.public_name&.limit=80' +
        (at ? '&.after=' + at : ''),
    )
    : []
  let { tally } = await read(
    env,
    filter + '&.tally=fundraiser_purchase.price_cents',
  )
  return {
    raised: Object.entries(tally).reduce(
      (sum, [cents, count]) => sum + Number(cents) * count,
      0,
    ),
    names: names.map(({ fundraiser_purchase }) =>
      fundraiser_purchase.public_name
    ),
    moreNames: names.length === 80
      ? link(row) + '?names=' + names.at(-1).entity.eid
      : '',
  }
}

let frame = (
  site,
  content,
  { title, intro, image, address, description, back, backCopy, map } = {},
) => {
  let html = map
    ? shell
    : shell.replace('<script type="module" src="places.ts"></script>', '')
  if (title) {
    html = html.replace(
      /<title data-copy="events.pageTitle">[^<]*<\/title>/,
      () => `<title>${esc(title)}</title>`,
    )
      .replace(
        /<h1 data-copy="nav.events">[^<]*<\/h1>/,
        () => `<h1>${esc(title)}</h1>`,
      )
  }
  let head = image
    ? `
    <meta property="og:type" content="website">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:image" content="${esc(image)}">
    <meta property="og:url" content="${esc(address)}">
    <meta property="og:description" content="${esc(description)}">
    <meta name="twitter:title" content="${esc(title)}">
    <meta name="twitter:card" content="summary_large_image">`
    : '<meta property="og:title" data-copy-content="events.pageTitle"><meta name="twitter:title" data-copy-content="events.pageTitle">'
  return new Response(
    html
      .replace('<!--event-base-->', () => `<base href="${esc(site.href)}">`)
      .replace('<!--event-head-->', () => head)
      .replace('<!--event-intro-->', () => intro || '')
      .replace(
        '<!--event-back-->',
        () =>
          back
            ? `<a class="anchor Events_Back" href="${back}" data-copy="events.${
              backCopy || 'back'
            }"></a>`
            : '',
      )
      .replace('<!--event-content-->', () => content),
    { headers: { ...quiet, 'content-type': 'text/html;charset=utf-8' } },
  )
}

let absent = () => new Response(null, { status: 410, headers: quiet })

let open = async (env, url, site, id, part, item, at) => {
  let closed = () =>
    part === 'pay'
      ? frame(site, receiptOnly(item), { back: 'events' })
      : absent()
  let row = await find(env, id)
  if (!row || !ready(row)) return closed()
  let event = row.lovedfirst_event
  let address = new URL(link(row), site)
  if (part === 'calendar.ics') {
    if (!event) return absent()
    return new Response(calendar(row, address, at), {
      headers: {
        ...quiet,
        'content-type': 'text/calendar;charset=utf-8',
        'content-disposition': 'attachment; filename="loved-first-event.ics"',
      },
    })
  }
  let title = row.fundraiser_page.title
  let past = event ? pastEvent(event, at) : false
  let links = await relations(env, [id], !past)
  let media = links.map((one) => one.lovedfirst_event_photo.media)
  let [images, choices, progress] = await Promise.all([
    pictures(env, [...media, ...(event?.share ? [event.share] : [])]),
    past ? [] : offers(env, id, at),
    row.lovedfirst_campaign
      ? campaign(
        env,
        row,
        uuid.test(url.searchParams.get('names') ?? '') &&
          url.searchParams.get('names'),
      )
      : {},
  ])
  let photos = media.map((key) => images.get(key)).filter(Boolean)
  let image = new URL(
    images.get(event?.share)?.src || photos[0]?.src || 'media/logo.png',
    site,
  )
  let view = {
    title,
    intro: eventHero(row),
    image,
    address,
    description: (row.fundraiser_page.body ?? '').slice(0, 180),
    back: 'events',
  }
  if (part === 'pay') {
    let offer = choices.find((choice) => choice.id === item)
    // An already held checkout can still show its receipt when the last item sells.
    if (!offer) return closed()
    return frame(site, checkout(row, offer), {
      ...view,
      back: link(row),
      backCopy: 'backDetail',
    })
  }
  return frame(
    site,
    detail({ row, offers: choices, photos, past, ...progress }),
    {
      ...view,
      map: Number.isFinite(event?.latitude) &&
        Number.isFinite(event?.longitude),
    },
  )
}

export let events = async (request, env) => {
  if (!['GET', 'HEAD'].includes(request.method)) return null
  let url = new URL(request.url)
  let route = url.pathname.match(
    /^(.*\/)events(?:\.html)?(?:\/([^/]+)(?:\/(calendar\.ics|pay)(?:\/([^/]+))?)?)?\/?$/,
  )
  if (!route) return null
  let [, root, id, part, item] = route
  let site = new URL(root, url)
  let now = new Date().toISOString()
  if (id) {
    if (!uuid.test(id) || part === 'pay' && !uuid.test(item ?? '')) {
      return absent()
    }
    return open(env, url, site, id, part, item, now)
  }
  let all = groups(await list(env), now)
  return frame(site, listing(all, await listingPhotos(env, all.past)))
}
