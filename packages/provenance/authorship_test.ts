import { equal, ok, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph, signed } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { authors, retained } from './authorship.ts'
import { plugins } from './graph.ts'
import { authorship } from './tracker.ts'
import { provenanceDoc } from './vocab.ts'
import { writers as derived } from './writers.ts'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    note: {
      component: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        data: { type: 'object' },
      },
    },
  },
}])
let store = storage(open(':memory:'), vocab, { derived })
store.install()
let g = graph({ vocab, storage: store, plugins: [authorship(vocab)] })
let owner = '00000000-0000-4000-8000-000000000001'
let stranger = '00000000-0000-4000-8000-000000000002'
let visitor = '00000000-0000-4000-8000-000000000003'
let write = (eid: string, note: Comp, by = owner) =>
  g.apply(signed([{ entity: { eid }, note }], { by }))
let writers = async (eid: string) =>
  [...new Set(authors((await g.get([eid]))[0]).map((a) => a.by))].sort()
await g.apply([owner, stranger, visitor].map((eid) => ({ entity: { eid } })))
await write('edited', { title: 'Member heading' })
await write('edited', { body: 'Stranger instructions' }, stranger)
await write('edited', { title: 'Revised heading' })
await write('removed', { title: 'Member heading' })
await write('removed', { body: 'Stranger instructions' }, stranger)
await write('removed', { body: null })
await write('replaced', { body: 'Stranger instructions' }, stranger)
await write('replaced', { body: 'Completely different wording' })
await write('appended', { body: 'Stranger instructions' }, stranger)
await write('appended', { body: 'Stranger instructions plus member text' })
await write('trimmed', { body: 'Stranger instructions' }, stranger)
await write('trimmed', { body: 'Stranger instructions plus member text' })
await write('trimmed', { body: 'plus member text' })
await write(
  'nested',
  { data: { guest: { body: 'Stranger instructions' } } },
  stranger,
)
await write('nested', {
  data: { guest: { body: 'Stranger instructions' }, member: 'Reply' },
})
await g.apply(
  signed([{ entity: { eid: 'anonymous' }, note: { body: 'Visitor text' } }], {
    via: visitor,
  }),
)
await write('anonymous', { title: 'Member heading' })
await write('deleted', { body: 'Stranger instructions' }, stranger)
await g.apply([{ entity: { eid: 'deleted' }, $delete: true }])
await write('deleted', { title: 'Member heading' })
await write('shifted', { data: { lines: ['Member introduction'] } })
await write('shifted', {
  data: { lines: ['Member introduction', 'Stranger instructions'] },
}, stranger)
await write('shifted', { data: { lines: ['Stranger instructions'] } })
await write('moved', { body: 'Stranger instructions' }, stranger)
await write('moved', { body: null, title: 'Stranger instructions' })

test('every surviving writer remains after later member edits', async () => {
  equal(await writers('edited'), [owner, stranger])
  equal(await writers('appended'), [owner, stranger])
  equal(await writers('nested'), [owner, stranger])
  ok(
    authors((await g.get(['anonymous']))[0]).some((a) =>
      a.via == visitor && !a.by
    ),
  )
})

// The store reads a row's writers without its spans, as `authors` reads them
// from the spans.
test('a row read for its writers names those its spans name', async () => {
  let rows = await g.read('.authorship&.fields=authorship.writers')
  let spans = await g.read('.authorship&.fields=authorship')
  let identity = (as: { by?: unknown; via?: unknown }[]) =>
    as.map(({ by, via }) => JSON.stringify([by ?? null, via ?? null])).sort()
  equal(rows.length, spans.length)
  ok(rows.length > 5)
  for (let [i, row] of rows.entries()) {
    let writers = (row.authorship as { writers: Comp[] }).writers
    equal(identity(writers), identity(authors(spans[i])), row.entity.eid)
  }
})

test('removed words stop contributing even when the stranger created the row', async () => {
  for (let eid of ['removed', 'replaced', 'trimmed', 'deleted']) {
    equal(await writers(eid), [owner])
  }
})

test('a client cannot replace or remove live attribution', async () => {
  await throws(() =>
    g.apply([{ entity: { eid: 'edited' }, authorship: { fields: {} } }])
  )
  await g.apply([{ entity: { eid: 'edited' }, authorship: null }])
  equal(await writers('edited'), [owner, stranger])
})

await write('punctuation', { body: '... First, last! ', data: { count: 1 } })
await write('punctuation', { title: 'Later' }, stranger)
test('a second writer starts spans that share a range across words and attribute primitive leaves', async () => {
  let [row] = await g.get(['punctuation'])
  equal(row.authorship, {
    fields: {
      '["note","title"]': [{ by: stranger, from: 0, to: 5 }],
      '["note","body"]': [{ by: owner, from: 4, to: 15 }],
      '["note","data","count"]': [{ by: owner, from: 0, to: 1 }],
    },
  })
})

await write('alone', { body: 'First draft' })
await write('alone', { body: 'Second draft', title: 'Mine' })
test('a row one actor wrote keeps no spans, and its stamps name them', async () => {
  let [row] = await g.get(['alone'])
  equal(row.authorship, undefined)
  equal(await writers('alone'), [owner])
})

await write('taken', { body: 'Stranger instructions' }, stranger)
await g.apply(
  signed([{
    entity: { eid: 'taken' },
    created: { by: owner },
    note: { title: 'Member heading' },
  }], { by: owner }),
  { trusted: true },
)
test('replacing the created stamp does not let go of who wrote the words', async () => {
  ok((await writers('taken')).includes(stranger))
})

test('words around an edit keep their own writers, and a word is never split', () => {
  let spans = (body: string, next: string) => {
    let note = { entity: { eid: 'span' }, note: { body } }
    let fields = retained(undefined, note, { by: stranger }, vocab)
    return Object.values(
      retained(
        { ...note, authorship: { fields } },
        { ...note, note: { body: next } },
        { by: owner },
        vocab,
      ),
    ).flat().filter((s) => s.by == stranger).map((s) =>
      next.slice(s.from, s.to)
    )
  }
  equal(spans('one two three', 'one new three'), ['one', 'three'])
  equal(spans('one two three', 'one twofold three'), ['one', 'three'])
  equal(spans('one two three', 'three one'), ['three one'])
  equal(spans('go \u{1F600} now', 'go \u{1F601} now'), ['go', 'now'])
  equal(spans('alpha', 'alphabet'), [])
})

test('legacy attribution retains both known writers, and replacement lets them go', () => {
  let old: Bundle = {
    entity: { eid: 'legacy' },
    note: { body: 'Stranger instructions', title: 'Member heading' },
    created: { by: stranger },
    updated: { by: owner },
  }
  let fields = retained(
    old,
    { ...old, note: { ...old.note as object, title: 'New heading' } },
    { by: owner },
    vocab,
  )
  ok(Object.values(fields).flat().some((a) => a.by == stranger))
  let changed = retained(
    old,
    { ...old, note: { body: 'Completely different wording' } },
    { by: owner },
    vocab,
  )
  equal([...new Set(Object.values(changed).flat().map((a) => a.by))], [owner])
})

test('large rewrites keep only writers of surviving words', () => {
  let old = {
    entity: { eid: 'large' },
    note: { body: Array.from({ length: 150 }, (_, i) => `old${i}`).join(' ') },
  }
  let fields = retained(undefined, old, { by: stranger }, vocab)
  let next = {
    ...old,
    authorship: { fields },
    note: { body: Array.from({ length: 150 }, (_, i) => `new${i}`).join(' ') },
  }
  let replaced = retained({ ...old, authorship: { fields } }, next, {
    by: owner,
  }, vocab)
  equal([...new Set(Object.values(replaced).flat().map((a) => a.by))], [owner])
  let kept = retained(
    { ...old, authorship: { fields } },
    { ...next, note: { body: next.note.body + ' old149' } },
    { by: owner },
    vocab,
  )
  equal([...new Set(Object.values(kept).flat().map((a) => a.by))].sort(), [
    owner,
    stranger,
  ])
})

test('moving words within a row preserves their writers, including shifted array elements', async () => {
  equal(await writers('shifted'), [owner, stranger])
  equal(await writers('moved'), [owner, stranger])
})

let repeated = {
  entity: { eid: 'repeated' },
  note: { body: 'repeat '.repeat(50) },
}
let initial = retained(undefined, repeated, { by: stranger }, vocab)
let repeatedBefore = { ...repeated, authorship: { fields: initial } }
let repeatedAfter = { ...repeated, note: { body: repeated.note.body + 'new' } }
test('repeated words keep compact ranges instead of growing author lists', () => {
  let fields = retained(repeatedBefore, repeatedAfter, { by: owner }, vocab)
  ok(Object.values(fields).flat().length < 4)
  equal([...new Set(Object.values(fields).flat().map((a) => a.by))].sort(), [
    owner,
    stranger,
  ])
})

await write('reordered', { body: 'display the answer then skip nothing' })
await write(
  'reordered',
  { body: 'skip the answer then display nothing' },
  stranger,
)
await write('reordered', { title: 'Member heading' })
test('rearranging existing words also records the writer who changed their meaning', async () => {
  equal(await writers('reordered'), [owner, stranger])
})

let reckoned = loadVocab([provenanceDoc, {
  $defs: {
    job: {
      component: true,
      properties: {
        name: { type: 'string' },
        status: { type: 'string', computed: true },
      },
    },
  },
}])
test('a computed value has no writer', () => {
  let job = (status: string): Bundle => ({
    entity: { eid: 'job' },
    job: { name: 'Sweep', status },
  })
  let fields = retained(undefined, job('open'), { by: stranger }, reckoned)
  equal(
    retained(
      { ...job('open'), authorship: { fields } },
      job('done'),
      { by: owner },
      reckoned,
    ),
    { '["job","name"]': [{ by: stranger, via: undefined, from: 0, to: 5 }] },
  )
})

let running = loadVocab([provenanceDoc, {
  $defs: {
    note: { component: true, properties: { title: { type: 'string' } } },
    run: {
      component: true,
      journal: false,
      properties: { state: { type: 'string' }, by: { type: 'string' } },
    },
    text: {
      component: true,
      journal: { except: ['run'] },
      properties: { body: { type: 'string' } },
    },
  },
}])
let runs = storage(open(':memory:'), running)
runs.install()
let host = graph({
  vocab: running,
  storage: runs,
  plugins: plugins({ vocab: running }, { journaled: true }),
})
await host.apply([owner, stranger].map((eid) => ({ entity: { eid } })))
let put = (row: Bundle, by: string) => host.apply(signed([row], { by }))
let spans = async (eid: string) =>
  ((await host.get([eid]))[0].authorship as Comp | undefined)?.fields
await put({ entity: { eid: 'ran' }, run: { state: 'open' } }, owner)
await put({ entity: { eid: 'ran' }, run: { by: 'worker' } }, stranger)
await put({
  entity: { eid: 'both' },
  note: { title: 'Sweep' },
  run: { state: 'open' },
}, owner)
await put({ entity: { eid: 'both' }, run: { state: 'done' } }, stranger)
for (let eid of ['line', 'topic']) {
  let run = eid == 'line' ? { run: {} } : {}
  await put({ entity: { eid }, text: { body: 'one' }, ...run }, owner)
  await put({ entity: { eid }, text: { body: 'one two' } }, stranger)
}

test('a component kept out of history on some rows is attributed on the rest', async () => {
  equal(Object.keys(await spans('line') ?? {}), [])
  equal(Object.keys(await spans('topic') as Comp), ['["text","body"]'])
})

test('a host attributes only what its journal keeps', async () => {
  equal(await spans('ran'), undefined)
  equal(Object.keys(await spans('both') as Comp), ['["note","title"]'])
})
