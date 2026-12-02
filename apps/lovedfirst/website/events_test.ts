import { equal, test } from '@yaks/testing'
import { calendar, groups, picture } from './event-data.js'
import { events } from './events-worker.js'
import { detail } from './events-view.js'

let at = '2026-06-04T12:00:00.000Z'
let page = (starts: string, ends?: string) => ({
  entity: { eid: crypto.randomUUID() },
  fundraiser_page: {
    title: 'Friends & family, plus guests',
    body: 'On the lawn\nBring a friend.',
  },
  fundraiser_published: { at },
  lovedfirst_event: {
    starts,
    ends,
    zone: 'America/Detroit',
    place: 'Town Park',
  },
})

test('events sort by local date and export the supplied times only', () => {
  let past = page('2026-06-03T17:00:00.000Z')
  let next = page('2026-06-04T15:00:00.000Z')
  let later = page('2026-06-05T15:00:00.000Z')
  equal(groups([later, past, next], at), {
    upcoming: [next, later],
    past: [past],
    campaigns: [],
  })
  let cal = calendar(next, new URL('https://example.org/events/a'), at)
  equal(cal.includes('DTSTART:20260604T150000Z\r\n'), true)
  equal(cal.includes('DTEND'), false)
  equal(cal.includes('SUMMARY:Friends & family\\, plus guests'), true)
})

test('the event page uses a share image and never exposes an unpublished event', async () => {
  let row = page('2026-06-05T15:00:00.000Z')
  let media = crypto.randomUUID()
  Object.assign(row.lovedfirst_event, { share: media })
  let read = (q: string) =>
    q.startsWith('.fundraiser_offer') || q.startsWith('.lovedfirst_event_photo')
      ? []
      : q.includes('lovedfirst_media')
      ? [{
        entity: { eid: media },
        lovedfirst_media: { kind: 'Photo', asset: 'media/share.webp' },
      }]
      : q.includes(row.entity.eid)
      ? [row]
      : []
  let env = {
    APP: {
      fetch: (path: string) =>
        Promise.resolve(
          Response.json(
            read(new URL(path, 'https://app.local').searchParams.get('q')!),
          ),
        ),
    },
    FILES: {
      fetch: () =>
        Promise.resolve(
          new Response(
            '<title data-copy="events.pageTitle">Events</title><!--event-head--><h1 data-copy="nav.events">Events</h1><!--event-intro--><!--event-content-->',
          ),
        ),
    },
  }
  let show = (id: string) =>
    events(new Request('https://example.org/events/' + id), env)
  let html = await (await show(row.entity.eid))!.text()
  equal(html.includes('<h1>Friends &amp; family, plus guests</h1>'), true)
  equal(
    html.includes(
      'property="og:image" content="https://example.org/media/share.webp"',
    ),
    true,
  )
  equal((await show(crypto.randomUUID()))!.status, 410)
})

test('uncalibrated locations use a map search and unlisted photos remain usable', () => {
  let row = page('2026-06-05T15:00:00.000Z')
  let photo = picture({
    lovedfirst_media: {
      kind: 'Photo',
      asset: 'media/photo.webp',
      display: 'Hidden',
    },
  })!
  let html = detail({
    row,
    photos: [photo],
    offers: [],
    past: true,
    names: [],
    raised: 0,
    moreNames: '',
  })
  equal(html.includes('search?query=Town%20Park'), true)
  equal(html.includes('media/photo.webp'), true)
})
