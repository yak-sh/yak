import { parseHTML } from 'linkedom'
import { equal, ok, test } from '@yaks/testing'
import {
  bindPersonView,
  personDetailsHref,
  personHistory,
  renderPersonProfile,
  viewerKin,
} from './ancestry/person-profile.js'
import { fieldPatch, fieldSpec } from './ancestry/person-fields.js'

const figure = {
  eid: 'focus',
  name: 'Parent A',
  born: 'c. 1852',
  doc: { body: 'A biographical note.' },
}
const parent = { eid: 'parent', name: 'Parent B', died: '1912' }
const spouse = { eid: 'spouse', name: 'Other Parent', born: '1854' }
const child = { eid: 'child', name: 'Child', born: '1879', died: '1960' }
const people = [figure, parent, spouse, child]

const options = {
  name: (p: { name: string }) => p.name,
  avatar: (p: { eid: string }) => '<span data-portrait="' + p.eid + '"></span>',
  people: (id: string) => people.find((p) => p.eid === id),
  parentsOf: (id: string) =>
    id === figure.eid ? [parent] : id === child.eid ? [figure, spouse] : [],
  childrenOf: () => [child],
  partnersOf: () => [spouse],
  parentAssertion: () => ({ decision: 'accepted' }),
  marriageOf: () => ({ married: '1877', decision: 'provisional' }),
  decisionOf: (link: { decision: string }) => link.decision,
  relationshipPath: () => ({ label: 'great-grandparent', provisional: false }),
  events: [],
  viewer: child.eid,
  writable: true,
  research: false,
  escape: (value: string) =>
    String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
  href: (id: string) => '#map?person=' + id,
  switchHref: '#map?profile=research',
  historyHref: undefined,
  researchContent: () =>
    '<button>Add evidence</button><button>+ Annotation</button>',
}

test('person reading shows family navigation and keeps research tools in Research', () => {
  let reading = renderPersonProfile(figure, options)
  ok(reading.includes('data-profile-field="born"'))
  ok(reading.includes('href="#map?person=child"'))
  ok(reading.includes('data-portrait="child"'))
  ok(reading.includes('1879–1960'))
  ok(reading.includes('Other parent · Other Parent'))
  ok(reading.includes('Provisional link'))
  ok(reading.includes('Your great-grandparent'))
  ok(reading.includes('href="#map?profile=research"'))
  ok(!reading.includes('Add evidence') && !reading.includes('+ Annotation'))

  let research = renderPersonProfile(figure, { ...options, research: true })
  ok(research.includes('Add evidence') && research.includes('+ Annotation'))
  ok(research.includes('id="profile-actions"'))
  ok(!research.includes('data-profile-field='))
})

test('an unchanged profile keeps its family links mounted during refresh', () => {
  let { document } = parseHTML('<main></main>')
  let host = document.querySelector('main')!
  let mount = bindPersonView(host, { clear() {}, show() {} })
  let markup = renderPersonProfile(figure, options)
  mount.show(markup, { id: figure.eid }, true)
  let card = host.querySelector('.Profile_Card')!
  mount.show(markup, { id: figure.eid }, false)
  ok(host.querySelector('.Profile_Card') === card)
  mount.show(renderPersonProfile(child, options), { id: child.eid }, true)
  ok(host.querySelector('.Profile_Card') !== card)
})

test('profile links preserve workspace context and open the requested person', () => {
  let map =
    '#map?person=focus&selected=parent&year=1860&view=connected&branches=branch&details=1'
  equal(
    personDetailsHref(map, 'parent', true),
    map + '&profile=research',
  )
  equal(
    personDetailsHref(map + '&profile=research', 'child', false, true),
    '#map?person=child&year=1860&view=connected&details=1',
  )
})

test('life events combine recorded events with known vital dates without duplicating them', () => {
  let person = { ...figure, died: '1928', birthplace: 'Alder' }
  let records = [
    { eid: 'a', subject: figure.eid, kind: 'Arrival', date: 'c. 1870' },
    {
      eid: 'b',
      subject: figure.eid,
      kind: 'Born',
      date: '1852-02-06',
      place: 'Alder',
    },
    { eid: 'c', subject: figure.eid, kind: 'Marriage', date: '1877-04-07' },
    { eid: 'd', subject: figure.eid, kind: 'Residence' },
    { eid: 'e', subject: parent.eid, kind: 'Death', date: '1912' },
  ]
  let model = personHistory(person, records, [{
    kind: 'Marriage to Other Parent',
    date: '1877',
  }])
  equal(model.timeline.map(({ kind }) => kind), [
    'Born',
    'Arrival',
    'Marriage',
    'Death',
    'Residence',
  ])
  equal(model.birth?.place, 'Alder')
  equal(model.recorded.length, 4)
  equal(personHistory({ eid: 'sparse' }, [], []).timeline, [])
})

test('kinship captions keep viewer perspective and mark provisional links', () => {
  equal(
    viewerKin({ eid: 'grand', gender: 'male' }, 'me', () => ({
      label: 'great-grandparent',
      provisional: true,
    })),
    'Your great-grandfather · provisional',
  )
  equal(viewerKin({ eid: 'me' }, 'me', () => null), 'Your profile')
  equal(viewerKin({ eid: 'unknown' }, 'me', () => null), '')
})

test('inline edits guard both name fields and preserve unrelated profile data', async () => {
  let profile = { ...figure, first: 'Anna', last: 'Alder', photo: 'portrait' }
  let spec = fieldSpec(profile, [], 'name', undefined)!
  let hash = (v: string) => Promise.resolve('hash:' + v)
  equal<Record<string, unknown> | null>(
    await fieldPatch(spec, { first: 'Anne', last: 'Alder' }, hash),
    {
      entity: { eid: profile.eid },
      ancestor_person: { first: 'Anne' },
      doc: { title: 'Anne Alder' },
      $was: { ancestor_person: { first: 'hash:Anna', last: 'hash:Alder' } },
    },
  )
  equal(await fieldPatch(spec, { first: 'Anna', last: 'Alder' }, hash), null)
  let event = {
    eid: 'event',
    subject: profile.eid,
    kind: 'Death',
    date: '1928',
    source: 'existing',
  }
  equal<Record<string, unknown> | null>(
    await fieldPatch(fieldSpec(profile, [event], 'date', event.eid)!, {
      date: '1929',
    }, hash),
    {
      entity: { eid: event.eid },
      genealogy_event: { date: '1929' },
      doc: { title: 'Death 1929' },
      $was: { genealogy_event: { date: 'hash:1928', kind: 'hash:Death' } },
    },
  )
})
