import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  addressLines,
  answered,
  blocks,
  channelHome,
  channelId,
  eventRow,
  mapLink,
  named,
  onAir,
  repeats,
  telLink,
} from './lib.js'
import { arrivals, pageChannel, preached } from './sermons.ts'

let ID = 'UC' + 'a'.repeat(22)

test('the church’s details read as the pages show them', () => {
  let c = {
    name: ' Hope Chapel ',
    street: '1 Main St',
    city: 'Springfield',
    region: 'IL',
    postal: '62701',
  }
  assertEquals(named(c), 'Hope Chapel')
  assertEquals(named({}), 'Our church')
  assertEquals(addressLines(c), ['1 Main St', 'Springfield, IL 62701'])
  assertEquals(addressLines({ city: 'Springfield' }), ['Springfield'])
  assertEquals(mapLink({}), null)
  assertEquals(
    mapLink(c)?.endsWith('1%20Main%20St%2C%20Springfield%2C%20IL%2062701'),
    true,
  )
  assertEquals(telLink('(555) 010-0100'), 'tel:5550100100')
})

test('page words become headings, lists and paragraphs', () => {
  assertEquals(
    blocks('## Our story\n\nWe began\nin a barn.\n\n- Kids\n- Youth'),
    [
      { tag: 'h2', text: 'Our story' },
      { tag: 'p', text: 'We began\nin a barn.' },
      { tag: 'ul', items: ['Kids', 'Youth'] },
    ],
  )
  assertEquals(blocks('  '), [])
})

test('a YouTube channel is found from its address, handle or id', () => {
  for (
    let [typed, id, home] of [
      [
        `https://www.youtube.com/channel/${ID}`,
        ID,
        `https://www.youtube.com/channel/${ID}`,
      ],
      [
        'https://www.youtube.com/@hopechapel/streams',
        null,
        'https://www.youtube.com/@hopechapel',
      ],
      ['@hopechapel', null, 'https://www.youtube.com/@hopechapel'],
      [
        'https://youtube.com/c/HopeChapel',
        null,
        'https://www.youtube.com/c/HopeChapel',
      ],
      ['', null, null],
    ]
  ) {
    assertEquals([channelId(typed!), channelHome(typed!)], [id, home])
  }
  assertEquals(pageChannel(`{"externalId":"${ID}"}`), ID)
})

test('an event repeats weekly, every other week or on its weekday each month', () => {
  assertEquals(repeats('2026-12-12').map((r) => [r.rule, r.words]), [
    ['', 'Once'],
    ['FREQ=WEEKLY', 'Every Saturday'],
    ['FREQ=WEEKLY;INTERVAL=2', 'Every other Saturday'],
    ['FREQ=MONTHLY;BYDAY=2SA', 'The second Saturday of each month'],
  ])
  assertEquals(
    eventRow({
      title: 'Breakfast ',
      date: '2026-12-12',
      start: '07:00',
      end: '08:30',
      rule: 'FREQ=WEEKLY',
      place: '',
    }, 'America/Chicago'),
    {
      doc: { title: 'Breakfast' },
      event: {
        starts: '2026-12-12T07:00:00',
        ends: '2026-12-12T08:30:00',
        repeats: 'FREQ=WEEKLY',
        zone: 'America/Chicago',
      },
    },
  )
  assertEquals(
    eventRow({
      title: 'Fall festival',
      date: '2026-10-03',
      note: 'Bring a chair',
    }, 'UTC'),
    {
      doc: { title: 'Fall festival', body: 'Bring a chair' },
      event: { starts: '2026-10-03' },
    },
  )
})

test('a banner shows from its first day through its last', () => {
  let b = { starts: '2026-12-01', ends: '2026-12-03' }
  assertEquals(
    ['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-04'].map((d) =>
      onAir(b, d)
    ),
    [false, true, true, false],
  )
  assertEquals(onAir({}, '2026-12-01'), true)
})

test('a sign-up reads as each question and its answer, in order', () => {
  let q = (eid: string, label: string, order: number) => ({
    entity: { eid },
    question: { form: 'f', label, order },
  })
  let r = {
    registration: {
      form: 'f',
      answers: { b: ['Kids', 'Youth'], a: 'Ana', c: true, d: '' },
    },
  }
  assertEquals(
    answered(r, [
      q('b', 'Where', 2),
      q('a', 'Name', 1),
      q('c', 'Text me', 3),
      q('d', 'Note', 4),
    ]),
    [
      { label: 'Name', answer: 'Ana' },
      { label: 'Where', answer: 'Kids, Youth' },
      { label: 'Text me', answer: 'Yes' },
    ],
  )
})

test('a sermon is dated by the Sunday it is preached in church time', () => {
  // Sunday 10:30 am in Chicago is Sunday; 7 pm Saturday there is Sunday in UTC.
  assertEquals(
    preached(
      { published: '', start: '2026-12-06T16:30:00Z' },
      'America/Chicago',
    ),
    '2026-12-06',
  )
  assertEquals(
    preached(
      { published: '', start: '2026-12-06T01:00:00Z' },
      'America/Chicago',
    ),
    undefined,
  )
  assertEquals(
    preached({ published: '', start: '2026-12-06T01:00:00Z' }, 'UTC'),
    '2026-12-06',
  )
  let video = {
    id: 'abcdefghijk',
    title: 'Romans (pt. 2) - Grace',
    published: '2026-12-06T17:00:00Z',
    description: 'Pastor Sam Lee preaches.',
    start: '2026-12-06T16:30:00Z',
  }
  assertEquals(arrivals([video], [], 'America/Chicago'), [{
    doc: { title: 'Grace', body: 'Pastor Sam Lee preaches.' },
    sermon: {
      preached: '2026-12-06',
      speaker: 'Sam Lee',
      series: 'Romans',
      video: 'https://www.youtube.com/watch?v=abcdefghijk',
    },
  }])
})
