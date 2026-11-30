import { shownIn, span, yearOf } from '../maps/timeline.ts'
import { tracksThrough } from '../maps/tracks.ts'
import { equal, test } from '@yaks/testing'
import { familyMap } from './map/ancestry.js'
import { historyMap } from './map/history.js'
import { overlayOf } from './map/model.js'
import { datedEvents } from './map/tracks.js'

let place = (
  eid: string,
  title: string,
  point?: number[],
  names?: string[],
) => ({
  entity: { eid },
  doc: { title },
  research_place: {
    longitude: point?.[0],
    latitude: point?.[1],
    recorded_as: names,
  },
})

let topic = (topic: string, subject: string) => ({
  history_topic_subject: { topic, subject },
})

let claim = (eid: string, title: string, place: string, subject: string) => ({
  entity: { eid },
  doc: { title },
  research_place_record: { place, subject, from: '1850', to: '1859' },
})

let event = (eid: string, kind: string, place: string) => ({
  entity: { eid },
  genealogy_event: {
    kind,
    place,
    date: '1852',
    subject: 'person',
    source: 'schedule',
  },
})

let files = 'https://archive.example/ancestry/api/blob/'
let corners = [[-85.53, 41.93], [-85.52, 41.93], [-85.52, 41.92], [
  -85.53,
  41.92,
]]
let scan = (eid: string) => ({
  entity: { eid },
  genealogy_document: { date: '1858', file: 'a'.repeat(64) },
  historical_map: { corners },
})

let records = {
  places: [
    place('town', 'Centreville, Michigan', [-85.529, 41.923], ['Centerville']),
    place('house', 'Smith’s house'),
    place('office', 'Law office'),
    place('county', 'St. Joseph County', [-85.523, 41.911]),
    place('orphan', 'Recorded place', [-85.1, 41.1]),
  ],
  people: [{
    entity: { eid: 'person' },
    ancestor_person: {
      first: 'Perrin',
      last: 'Smith',
      birthplace: 'Centerville',
      born: '1805',
    },
  }],
  facts: [{
    entity: { eid: 'birth' },
    ancestor_fact: {
      subject: 'person',
      field: 'birthplace',
      value: 'CENTERVILLE',
    },
  }],
  mentions: [
    claim('residence', 'Residence', 'town', 'person'),
    claim('practice', 'Law practice', 'office', 'person'),
  ],
  history: [
    {
      entity: { eid: 'founding' },
      history_event: { place: 'house', from: '1852-08-28' },
    },
    { entity: { eid: 'unknown' }, history_event: { from: '1852' } },
  ],
  organizations: [{
    entity: { eid: 'association' },
    doc: { title: 'Association with no recorded location' },
  }],
  topics: [
    { entity: { eid: 'church' }, doc: { title: 'Church' } },
    { entity: { eid: 'fur' }, doc: { title: 'Fur trade' } },
  ],
  links: [
    topic('church', 'person'),
    topic('church', 'founding'),
    topic('church', 'practice'),
    topic('fur', 'county'),
    topic('church', 'history-scan'),
  ],
  events: [
    event('marriage', 'Marriage', 'Centerville'),
    event('burial', 'Burial', 'Centerville'),
    event('other-event', 'Law practice', 'Centerville'),
  ],
  scans: [scan('family-scan'), scan('history-scan'), scan('unlinked-scan')],
  familyScans: new Set(['family-scan']),
}

let ids = (rows: { id: string }[]) => rows.map(({ id }) => id)

let entries = (groups: { entries: { id: string }[] }[]) =>
  groups.flatMap((group) => group.entries.map(({ id }) => id))

test('family layers keep births, marriages, homes, burials and their sources', () => {
  let map = familyMap({
    ...records,
    mentions: [
      ...records.mentions,
      claim('history-residence', 'Residence', 'office', 'person'),
    ],
    links: [...records.links, topic('fur', 'history-residence')],
  }, files)
  equal(ids(map.groups), ['town'])
  equal(entries(map.groups), ['residence', 'birth', 'marriage', 'burial'])
  equal(entries(shownIn(map.groups, 1805, 'birth', 2026)), ['birth'])
  equal(entries(shownIn(map.groups, 1852, 'marriage', 2026)), ['marriage'])
  equal(entries(shownIn(map.groups, 1859, 'home', 2026)), ['residence'])
  equal(entries(shownIn(map.groups, 1852, 'burial', 2026)), ['burial'])
  equal(
    map.groups[0].entries.find(({ id }: { id: string }) => id === 'marriage')
      ?.source,
    'schedule',
  )
})

test('history topics keep unlocated sites and show a shared person through a historical claim', () => {
  let people = [...records.people, { entity: { eid: 'association' } }]
  let map = historyMap({ ...records, people }, files)
  equal([...map.people.keys()], ['person'])
  let church = shownIn(map.groups, 1852, 'church', 2026)
  equal(church.map(({ id, at }) => [id, at]), [
    ['office', undefined],
    ['house', undefined],
  ])
  equal(
    church[0].entries.map((
      { id, subject }: { id: string; subject?: string },
    ) => [id, subject]),
    [[
      'practice',
      'person',
    ]],
  )
  equal(entries(church), ['practice', 'founding'])
  equal(shownIn(map.groups, null, 'fur', 2026).map(({ id }) => id), [
    'county',
  ])
  equal(entries(shownIn(map.groups, 1852, '', 2026)), [
    'practice',
    'unknown',
    'founding',
  ])
})

test('the maps select overlays independently and can use a scan with both kinds of links', () => {
  equal(ids(familyMap(records, files).overlays), ['family-scan'])
  equal(ids(historyMap(records, files).overlays), [
    'history-scan',
    'unlinked-scan',
  ])
  let both = {
    ...records,
    links: [...records.links, topic('church', 'family-scan')],
  }
  equal(ids(historyMap(both, files).overlays), [
    'family-scan',
    'history-scan',
    'unlinked-scan',
  ])
})

test('the maps preserve uncertain dates and use the archive upload door', () => {
  equal(span('1852-08-28', undefined, 2026), [1852, 1852])
  equal(span('c. 1852–1856', undefined, 2026), [1852, 1856])
  equal(span('1853', 'present', 2026), [1853, 2026])
  equal(span('before 1852', undefined, 2026), undefined)
  let overlay = overlayOf(scan('inset'), files)
  equal(overlay?.url, files + 'a'.repeat(64))
  equal(overlay?.corners, corners)
})

test('tracks accumulate a person’s dated family events in order', () => {
  let map = familyMap(records, files)
  let events = datedEvents(
    map.groups,
    map.people,
    (date: string) => yearOf(date, 2026),
  )
  let early = tracksThrough(events, 1805)
  let later = tracksThrough(events.toReversed(), 1852, new Set(['person']))
  equal(early.length, 1)
  equal(early[0].events.map(({ label }) => label), ['Birth'])
  equal(later[0].color, early[0].color)
  equal(later[0].events.map(({ label }) => label), [
    'Birth',
    'Residence',
    'Burial',
    'Marriage',
  ])
  equal(tracksThrough(events, null, new Set()), [])
})
