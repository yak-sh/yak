import { equal, test } from '@yaks/testing'
import { groupsOf, inYear, overlayOf, span } from './history/map/model.js'

test('the archive map groups sourced records at mapped and unresolved places', () => {
  let places = [
    {
      entity: { eid: 'town' },
      doc: { title: 'Centreville, Michigan' },
      research_place: {
        longitude: -85.529,
        latitude: 41.923,
        recorded_as: ['Centerville'],
      },
    },
    {
      entity: { eid: 'house' },
      doc: { title: 'Smith’s house' },
      research_place: { parent: 'town' },
    },
  ]
  let people = [{
    entity: { eid: 'person' },
    ancestor_person: {
      first: 'Perrin',
      last: 'Smith',
      birthplace: 'Centerville',
      born: '1805',
    },
  }]
  let facts = [{
    entity: { eid: 'birth' },
    ancestor_fact: {
      subject: 'person',
      field: 'birthplace',
      value: 'CENTERVILLE',
    },
  }]
  let mentions = [{
    entity: { eid: 'residence' },
    research_place_record: {
      place: 'town',
      subject: 'person',
      from: '1850',
      to: '1859',
    },
  }]
  let history = [
    {
      entity: { eid: 'founding' },
      history_event: { place: 'house', from: '1852-08-28' },
    },
    { entity: { eid: 'unknown' }, history_event: { from: '1852' } },
  ]
  let events = [{
    entity: { eid: 'census' },
    genealogy_event: {
      place: 'Centerville',
      date: '1850',
      subject: 'person',
      source: 'schedule',
    },
  }]

  let groups: {
    id: string
    label: string
    at?: number[]
    entries: { id: string; source?: string }[]
  }[] = groupsOf({ places, mentions, history, events, people, facts })
  equal(groups.find(({ id }) => id === 'town')?.entries.map(({ id }) => id), [
    'residence',
    'birth',
    'census',
  ])
  equal(
    groups.find(({ id }) => id === 'town')?.entries.at(-1)?.source,
    'schedule',
  )
  let filtered: typeof groups = inYear(groups, 1852, 2026)
  equal(
    filtered.map((
      { label, at, entries },
    ) => [label, at ?? null, entries.map(({ id }) => id)]),
    [
      ['Centreville, Michigan', [-85.529, 41.923], ['residence']],
      ['Place not recorded', null, ['unknown']],
      ['Smith’s house', null, ['founding']],
    ],
  )
})

test('the map preserves uncertain dates and uses the archive upload door', () => {
  equal(span('1852-08-28', undefined, 2026), [1852, 1852])
  equal(span('c. 1852–1856', undefined, 2026), [1852, 1856])
  equal(span('1853', 'present', 2026), [1853, 2026])
  equal(span('before 1852', undefined, 2026), undefined)
  let corners = [[-85.53, 41.93], [-85.52, 41.93], [-85.52, 41.92], [
    -85.53,
    41.92,
  ]]
  let overlay = overlayOf({
    entity: { eid: 'inset' },
    genealogy_document: { date: '1858', file: 'a'.repeat(64) },
    historical_map: { corners },
  }, 'https://archive.example/ancestry/api/blob/')
  equal(
    overlay?.url,
    'https://archive.example/ancestry/api/blob/' + 'a'.repeat(64),
  )
  equal(overlay?.corners, corners)
})
