// A component declared `shown` is left off the entity wearing it for every
// reader below that floor, at every read shape, while the entity's other
// components read as they would.
import { type Bundle, type Comp, graph, type ReadOpts } from '@yaks/graph'
import { type Frame, subscriptions } from '@yaks/api'
import { ram } from '@yaks/ram'
import { storage as sqlite } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { memberDoc } from './comp.ts'
import { floored, memberKeywords } from './keywords.ts'
import { personal } from './personal.ts'

let text = { type: 'string' }
let vocab = loadVocab([memberDoc, {
  $defs: {
    entity: { component: true, type: 'object' },
    individual: {
      component: true,
      type: 'object',
      readers: {
        editor: '.individual.status&.individual.status!=member,attender',
      },
      properties: { first: text, status: text },
    },
    interests: {
      component: true,
      type: 'object',
      shown: 'editor',
      properties: { choices: { type: 'array', items: text } },
    },
  },
}], [memberKeywords])
let g = graph({ vocab, storage: ram(vocab) })
g.use(personal(vocab))
let ann: Bundle = {
  entity: { eid: 'ann' },
  individual: { first: 'Ann', status: 'member' },
  interests: { choices: ['a mailbox'] },
}
await g.apply([ann], { trusted: true })

let choices = (b: Bundle | undefined) =>
  (b?.interests as Comp | undefined)?.choices
// What each read shape shows: the person's first name and their choices.
let shapes = {
  query: async (o: ReadOpts) => (await g.read('.individual&?interests', o))[0],
  get: async (o: ReadOpts) => (await g.get(['ann'], undefined, o))[0],
  relay: async (o: ReadOpts) =>
    (await g.answer([ann], { ...o, patch: true }))[0],
}
let readers: [string, ReadOpts, boolean][] = [
  ['a stranger signed in', { person: 'kim' }, false],
  ['a viewer', { person: 'kim', level: 'viewer' }, false],
  ['an editor', { person: 'kim', level: 'editor' }, true],
  ['the platform itself', {}, true],
]
for (let [who, opts, sees] of readers) {
  for (let [shape, ask] of Object.entries(shapes)) {
    test(`${who} ${sees ? 'reads' : 'reads without'} interests: ${shape}`, async () => {
      let b = await ask(opts)
      equal([(b?.individual as Comp)?.first, choices(b)], [
        'Ann',
        sees ? ['a mailbox'] : undefined,
      ])
    })
  }
}

test('a reader below the floor finds nobody by what they chose', async () => {
  let found = (level: 'viewer' | 'editor') =>
    g.read('.interests.choices', { person: 'kim', level })
  equal([(await found('viewer')).length, (await found('editor')).length], [
    0,
    1,
  ])
})

// A component whose own properties say which rows keep it back.
let addresses = loadVocab([memberDoc, {
  $defs: {
    entity: { component: true, type: 'object' },
    doc: { component: true, type: 'object', properties: { title: text } },
    email: {
      component: true,
      type: 'object',
      shown: { editor: '.email.private=true' },
      properties: { address: text, private: { type: 'boolean' } },
    },
  },
}], [memberKeywords])
let at = (eid: string, email: Comp): Bundle => ({
  entity: { eid },
  doc: { title: eid },
  email: { address: `${eid}@example.com`, ...email },
})
let contacts = [
  at('kept', { private: true }),
  at('public', { private: false }),
  at('unsaid', {}),
  { entity: { eid: 'none' }, doc: { title: 'none' } },
]
for (
  let [name, storage] of [
    ['memory', ram(addresses)],
    ['SQLite', sqlite(open(':memory:'), addresses)],
  ] as const
) {
  let g = graph({ vocab: addresses, storage })
  g.use(personal(addresses))
  await g.apply(contacts, { trusted: true })
  let ids = (rows: Bundle[]) => rows.map((b) => b.entity.eid).sort()
  let guest = { person: null }, editor = { person: 'kim', level: 'editor' }
  let mailed = (rows: Bundle[]) => ids(rows.filter((b) => b.email))
  let all = ['kept', 'public', 'unsaid'], open_ = ['public', 'unsaid']

  test(`a condition keeps the component back only where it matches: ${name}`, async () => {
    let row = await g.read('.doc&?email', guest)
    equal([ids(row), mailed(row)], [[...all, 'none'].sort(), open_])
    equal(mailed(await g.get(all, undefined, guest)), open_)
    equal(ids(await g.read('.email', guest)), open_)
    equal(ids(await g.read('.email.address=kept@example.com', guest)), [])
    equal(ids(await g.read('.email', editor)), all)
  })

  test(`a pushed patch is judged by the stored row: ${name}`, async () => {
    let patch = all.map((eid) => ({
      entity: { eid },
      email: { address: 'new@example.com' },
    }))
    equal(mailed(await g.answer(patch, { ...guest, patch: true })), open_)
  })

  test(`a live visitor is sent no address its row keeps: ${name}`, async () => {
    let frames: Frame[] = []
    let subs = subscriptions(g)
    let sink = (f: Frame) => void frames.push(f)
    await subs.open(sink, 'all', '.doc&?email', guest)
    await subs.open(sink, 'one', '.email.address=late@example.com', guest)
    let late = at('late', { private: true })
    await g.apply([late], { trusted: true })
    await g.apply([{
      entity: { eid: 'late' },
      email: { address: 'later@example.com' },
    }], { trusted: true })
    subs.stop()
    let sent = JSON.stringify(frames)
    // The visitor heard of the row itself, so the silence is about its address.
    equal(sent.includes('"late"'), true)
    equal([sent.includes('late@'), sent.includes('later@')], [false, false])
    equal(sent.includes('kept@'), false)
    // Nor does what the answer covers tell a kept address from none.
    let told = frames.find((f) => f.coverage?.kept)?.coverage
    equal(told?.kept, told?.none)
    await g.apply([{ entity: { eid: 'late' }, $delete: true }], {
      trusted: true,
    })
  })
}

test('a shown condition that has no opposite is refused', () =>
  equal(
    floored({ $defs: { line: { shown: { editor: '.line.text~=x' } } } }).length,
    1,
  ))

test('shown is a floor', () =>
  equal(floored({ $defs: { line: { shown: 'all' } } }), [
    'line is shown to "all" — shown is person, viewer, editor or owner',
  ]))
