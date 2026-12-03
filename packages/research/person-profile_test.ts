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
import {
  personMedia,
  recordEvents,
  relatedRecords,
  watchPersonFaces,
} from './ancestry/person-records.js'

const figure = {
  eid: 'focus',
  name: 'Parent A',
  born: 'c. 1852',
  doc: { body: 'A biographical note.' },
}
const parent = { eid: 'parent', name: 'Parent B', died: '1912' }
const spouse = { eid: 'spouse', name: 'Other Parent', born: '1854' }
const child = { eid: 'child', name: 'Child', born: '1879', died: '1960' }
const sibling = { eid: 'sibling', name: 'Sibling' }
const people = [figure, parent, spouse, child, sibling]

const options = {
  name: (p: { name: string }) => p.name,
  avatar: (p: { eid: string }) => '<span data-portrait="' + p.eid + '"></span>',
  people: (id: string) => people.find((p) => p.eid === id),
  parentsOf: (id: string) =>
    id === figure.eid ? [parent] : id === child.eid ? [figure, spouse] : [],
  childrenOf: (id: string) =>
    id === parent.eid ? [figure, sibling] : id === figure.eid ? [child] : [],
  partnersOf: () => [spouse],
  parentAssertion: () => ({ decision: 'accepted' }),
  marriageOf: () => ({ married: '1877', decision: 'provisional' }),
  decisionOf: (link: { decision: string }) => link.decision,
  relationshipPath: () => ({ label: 'great-grandparent', provisional: true }),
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
  ok(reading.includes('class="Profile_WithLink" href="#map?person=spouse"'))
  ok(reading.includes('href="#map?person=sibling"'))
  ok(!reading.toLowerCase().includes('provisional'))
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
    {
      eid: 'f',
      subject: figure.eid,
      kind: 'Died',
      date: '1910',
      certainty: 'Disputed',
    },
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
  equal(model.recorded.length, 5)
  equal(personHistory({ eid: 'sparse' }, [], []).timeline, [])
})

test('the person keeps tagged photos, identified crops and linked records together', () => {
  let photos = [
    { eid: 'photo', image: 'photo-file', doc: { title: 'Summer holiday' } },
    {
      eid: 'second',
      face_blob: 'second-file',
      image: 'second-image',
      doc: { title: 'Garden' },
    },
  ]
  let photoLinks = [{ subject: figure.eid, photo: 'photo' }]
  let media = personMedia(
    { ...figure, portraitPhoto: 'photo' },
    photos,
    photoLinks,
    [
      { face: { photo: 'second-file' }, portrait: { artifact: 'second-crop' } },
      { face: { photo: 'photo' }, portrait: { artifact: 'first-crop' } },
    ],
    figure.name,
  )
  let sources = [{
    eid: 'index',
    doc: {
      title: 'Marriage index',
      body:
        'Indexed fields (as transcribed by Ancestry):\n- SelfName: Child\n- Father: Parent A\n- SelfMarriageDate: 1902\n- SelfMarriagePlace: Alder',
    },
  }]
  let archive = relatedRecords(figure.eid, {
    photos,
    photoLinks,
    sources,
    relations: [],
    events: [],
    evidence: [],
    documents: [
      {
        eid: 'letter',
        date: '1897',
        kind: 'Letter',
        doc: { title: 'Family letter' },
      },
      { eid: 'page', part_of: 'letter' },
      {
        eid: 'census',
        date: '1880',
        kind: 'Census',
        doc: { title: 'Alder census' },
      },
    ],
    documentLinks: [
      { document: 'page', subject: figure.eid, role: 'Recipient' },
      { document: 'census', subject: figure.eid, role: 'Household member' },
    ],
    facts: [{ eid: 'claim', subject: figure.eid }],
    factCitations: [{ fact: 'claim', record: 'index' }],
  })
  equal([...archive.annotationIds].sort(), ['census', 'letter', 'page'])
  let render = (research: boolean) =>
    renderPersonProfile(figure, {
      ...options,
      archive,
      media,
      research,
      cropUrl: (src: string) => '/blob/' + src,
      photoHref: (id: string) => '#map?photo=' + id,
      image: (row: { image: string }) => row.image,
      recordHref: (view: string, id: string) => '#' + view + '?id=' + id,
      recordEvents: () => recordEvents(archive, figure.name, [child.name]),
    })
  let reading = render(false)
  ok(reading.includes('class="Profile_PortraitImage" src="/blob/first-crop"'))
  ok(reading.includes('href="#map?photo=second"'))
  ok(reading.includes('Family letter') && reading.includes('Marriage index'))
  ok(reading.includes('Child married in Alder in 1902'))
  ok(reading.includes('Census'))
  let research = render(true)
  ok(
    !research.includes('Summer holiday') && !research.includes('Family letter'),
  )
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

test('face profiles accept cached rows and discard deliveries from a previous person', async () => {
  type Deliver = (rows: Array<{ face: { photo: string } }>) => void
  let deliveries: Deliver[] = []
  let redrawn = 0
  let stopped = 0
  let faces = watchPersonFaces(
    (query: string, deliver: Deliver) => {
      let photo = query.split(/[=&]/)[1]
      deliveries.push(deliver)
      deliver([{ face: { photo } }])
      return Object.assign(() => stopped++, { ready: Promise.resolve() })
    },
    () => redrawn++,
    (error: unknown) => {
      throw error
    },
  )
  equal(faces.read('first'), [{ face: { photo: 'first' } }])
  equal(faces.read('second'), [{ face: { photo: 'second' } }])
  deliveries[0]([{ face: { photo: 'late' } }])
  equal(faces.read('second'), [{ face: { photo: 'second' } }])
  await Promise.resolve()
  equal(redrawn, 1)
  faces.clear()
  equal(stopped, 2)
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
