import { graph, signed } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { assertRejects } from '@std/assert'
import { equal, match, test } from '@yaks/testing'
import {
  answer,
  attempt,
  claimWork,
  evidence,
  historyQuery,
  holder,
  leaseMs,
  note,
  planLookup,
  recordLookup,
  sourcesQuery,
  type Task,
  task,
  tasksQuery,
  workSource,
} from '@yaks/workflow/work'
import { appVocab } from './vocab.ts'

let vocab = appVocab({ packages: ['@yaks/workflow'] })
let ada = mint(), bea = mint(), source = mint()
let now = Date.parse('2026-11-28T21:00:00Z')

let queue = async () => {
  let g = graph({ vocab, storage: ram(vocab), actor: { by: ada } })
  await g.apply([
    { entity: { eid: ada }, person: {} },
    { entity: { eid: bea }, person: {} },
    { entity: { eid: source }, doc: { title: 'Source' } },
    task('Check the record'),
  ])
  let read = async () => (await g.read(whole(tasksQuery)))[0] as Task
  return { g, read, id: (await read()).entity.eid }
}

let claims = await queue()
test('a stale claim cannot take work or save a handoff', async () => {
  let { g, read, id } = claims
  let initial = await read()
  let a = claimWork(initial, ada, 'take', now, { token: mint() })
  let b = claimWork(initial, bea, 'take', now, { token: mint() })
  await g.apply(a)
  await assertRejects(async () => await g.apply(b), Stale)
  let held = await read()
  equal(holder(held.claim, now), ada)

  let handoff = claimWork(held, ada, 'handoff', now, {
    body: 'Search next year.',
  })
  await g.apply(claimWork(held, ada, 'renew', now + 1, { token: mint() }))
  await assertRejects(async () => await g.apply(handoff), Stale)
  equal(await g.read(historyQuery(id)), [])

  await g.apply(claimWork(await read(), ada, 'handoff', now + 1, {
    body: 'Search next year.',
  }))
  equal(holder((await read()).claim, now + 1), null)
  let [entry] = await g.read(historyQuery(id))
  match(entry, {
    comment: { target: id },
    work_handoff: {},
    doc: { body: 'Search next year.' },
    created: { by: ada },
  })
})

let expiry = await queue()
test('expired tasks can be picked up and finished by a different collaborator', async () => {
  let { g, read } = expiry
  await g.apply(claimWork(await read(), ada, 'take', now, { token: mint() }))
  let expired = now + leaseMs
  equal(holder((await read()).claim, expired), null)
  await g.apply(
    claimWork(await read(), bea, 'take', expired, { token: mint() }),
  )
  equal(holder((await read()).claim, expired), bea)
  await g.apply(
    signed(claimWork(await read(), bea, 'finish', expired), { by: bea }),
  )
  match(await read(), { task: { status: 'done' }, completed: { by: bea } })
  equal(holder((await read()).claim, expired), null)
})

let history = await queue()
test('task history keeps negative results, evidence, questions and whole commits', async () => {
  let { g, id } = history
  let sha = 'b2a5d368d63194d5dc941165225987458aee3ba5'
  await g.apply([
    attempt(id, 'Index search', 'Nothing in the index.', {
      scope: 'Published index, 1920–1930',
      query: 'Title and date',
      outcome: 'negative',
      next: 'Check the originals.',
    }),
    evidence(id, source, 'Original', 'Found the entry.', 'Page 6'),
    note(id, 'question', 'Is the entry signed?'),
    {
      entity: { eid: sha },
      commit: {
        target: id,
        message: 'Read the index\n\nKeep the whole message.',
      },
    },
  ])
  let rows = await g.read(historyQuery(id))
  equal(rows.length, 4)
  match(rows.find((b) => b.work_attempt), {
    work_attempt: { outcome: 'negative', query: 'Title and date' },
    created: { by: ada },
  })
  match(rows.find((b) => b.work_evidence), {
    work_evidence: { source, locator: 'Page 6' },
  })
  match(rows.find((b) => b.commit), {
    entity: { eid: sha },
    commit: { message: 'Read the index\n\nKeep the whole message.' },
  })
  let question = rows.find((b) => b.work_question)!
  equal(question.completed ?? null, null)
  await g.apply(answer(id, question.entity.eid, 'It is signed.'))
  let after = await g.read(historyQuery(id))
  match(after.find((b) => b.entity.eid == question.entity.eid), {
    completed: { by: ada },
  })
  match(
    after.find((b) =>
      b.doc && (b.doc as { body?: string }).body == 'It is signed.'
    ),
    {
      comment: { target: id, reply_to: question.entity.eid },
    },
  )
  equal(after.length, 5)
})

let lookups = await queue()
test('results advance a lookup or complete its task with evidence and history', async () => {
  let { g, read, id } = lookups
  await g.apply([
    workSource('Private index', false, 'https://private.example/'),
  ])
  await g.apply([
    workSource('Public archive', true, 'https://archive.example/'),
  ])
  let [first, second] = await g.read(whole(sourcesQuery))
  let initial = await read()
  let planned = { source: first.entity.eid, query: 'Search the 1910 register' }
  await g.apply([planLookup(initial, ada, now, planned)])
  match(await read(), { work_lookup: planned })
  let current = await read()
  let patches = recordLookup(current, ada, now, {
    outcome: 'negative',
    scope: 'Register, 1909–1911',
    next: { source: second.entity.eid, query: 'Read the archived copy' },
  })
  await g.apply(patches)
  await assertRejects(async () => await g.apply(patches), Stale)
  match(await read(), {
    task: { status: 'open' },
    work_lookup: { source: second.entity.eid, query: 'Read the archived copy' },
  })
  await g.apply(recordLookup(await read(), ada, now, {
    outcome: 'found',
    scope: '1910 register',
    body: 'Transcribed entry',
    locator: 'Page 12, image 18',
    url: 'https://archive.example/image/18',
  }))
  match(await read(), { task: { status: 'done' }, completed: { by: ada } })
  let rows = await g.read(historyQuery(id))
  equal(rows.length, 3)
  match(
    rows.find((b) =>
      (b.work_attempt as { outcome?: string } | undefined)?.outcome ==
        'negative'
    ),
    {
      work_attempt: {
        source: first.entity.eid,
        scope: 'Register, 1909–1911',
        query: 'Search the 1910 register',
        next: 'Read the archived copy',
      },
    },
  )
  match(rows.find((b) => b.work_evidence), {
    work_evidence: {
      source: second.entity.eid,
      locator: 'Page 12, image 18',
      url: 'https://archive.example/image/18',
    },
    doc: { body: 'Transcribed entry' },
  })
})
