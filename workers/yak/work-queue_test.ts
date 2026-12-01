import { graph, signed } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { line, whole } from '@yaks/query'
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
  reviewLookup,
  sourcesQuery,
  submitLookup,
  type Task,
  task,
  tasksQuery,
  workSource,
} from '@yaks/workflow/work'
import { reviewWords } from '../../packages/research/ancestry-review-vocab.ts'
import { manifest } from '../../packages/research/manifest.ts'
import researchWorker from '../../packages/research/ancestry-review-worker.ts'
import { toolEid } from '@yaks/tools'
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

let ancestry = appVocab({
  packages: ['@yaks/workflow'],
  $defs: { ...manifest().$defs, ...reviewWords },
})

let research = async () => {
  let g = graph({ vocab: ancestry, storage: ram(ancestry), actor: { by: ada } })
  let id = mint()
  let source = mint()
  let upload = mint()
  let blob = 'f'.repeat(64)
  let tool = toolEid('research_review_lookup')
  await g.apply([
    { entity: { eid: ada }, person: {} },
    { ...workSource('Archive register', false), entity: { eid: source } },
    {
      entity: { eid: id },
      task: {},
      work_lookup: { source, query: 'Find Ada' },
    },
    { entity: { eid: tool }, tool: { name: 'research_review_lookup' } },
    { entity: { eid: blob }, blob: {} },
    {
      entity: { eid: upload },
      attachment: { blob, mime: 'application/pdf', name: 'Ada.pdf' },
    },
  ], { trusted: true })
  let task = async () =>
    (await g.read(
      line`.eid=${id}&.task&?work_lookup&?work_review&?completed&?claim`,
    ))[0] as Task
  let calls = () => g.read('.call')
  let add = async () =>
    g.apply(submitLookup(await task(), ada, now, 'Register, 1910', {
      attachment: upload,
      name: 'Ada.pdf',
    }))
  return { g, id, source, blob, upload, task, calls, add }
}

for (let multiple of [false, true]) {
  let printed = await research()
  test(`${multiple ? 'A multi-file' : 'A PDF'} submission links its originals before one Operator handoff`, async () => {
    let { g, id, source, upload, task, calls, add } = printed
    let stale = await task()
    let back = mint()
    if (multiple) {
      await g.apply([{
        entity: { eid: back },
        attachment: { blob: printed.blob, mime: 'image/jpeg', name: 'Ada.jpg' },
      }], { trusted: true })
      await g.apply(submitLookup(stale, ada, now, 'Register, 1910', {
        files: [
          { attachment: back, name: 'Ada.jpg' },
          { attachment: upload, name: 'Ada.pdf' },
        ],
      }))
    } else await add()
    let pending = await task()
    let attempt = pending.work_review!.attempt as string
    let evidence = pending.work_review!.evidence as string
    let history = await g.read(historyQuery(id))
    match(history.find((b) => b.entity.eid == attempt), {
      work_attempt: { outcome: 'found', source, scope: 'Register, 1910' },
      created: { by: ada },
    })
    equal(history.filter((b) => b.work_evidence).length, 1)
    match(history.find((b) => b.entity.eid == evidence), {
      work_evidence: multiple ? { source } : { attachment: upload, source },
    })
    await assertRejects(
      async () => await g.apply(submitLookup(stale, ada, now, 'Register', {})),
      Stale,
    )
    let queued = await calls()
    equal(queued.length, 1)
    let [call] = queued
    match(call, { call: { source: attempt } })

    let request = new Request('https://app.test/research/review-lookup', {
      headers: {
        'x-yak-command-call': call.entity.eid,
        'x-yak-command-source': attempt,
      },
      method: 'POST',
    })
    let sent: unknown
    let response = await researchWorker.fetch(request, {
      STORE: {
        fetch: async (path) =>
          Response.json(await g.read(whole(path.slice(6)))),
      },
      APP: {
        fetch: (path, options) => {
          equal(path, 'operator/record')
          sent = JSON.parse(String(options?.body))
          return Promise.resolve(
            Response.json({ request: mint() }, { status: 202 }),
          )
        },
      },
    })
    equal(response.status, 202)
    match(sent, {
      item: id,
      event: attempt,
      attachments: multiple ? [back, upload] : [upload],
      context: {
        attempt,
        evidence,
        leadUrl: `https://app.test/research?id=${id}`,
      },
    })
    equal((await task()).work_review, pending.work_review)
    if (multiple) {
      await g.apply([{
        entity: { eid: '$retry' },
        research_review_retry: { attempt },
      }])
      let retried = await calls()
      equal(retried.length, 2)
      let retry = retried.find((row) => row.entity.eid != call.entity.eid)
      match(retry, { call: { source: attempt } })
      equal((await task()).work_review, pending.work_review)
    }
  })
}

let missed = await research()
test('one negative result keeps the optional note and can close the same lead', async () => {
  let { g, id, task, calls } = missed
  await g.apply(submitLookup(await task(), ada, now, 'Register, 1909–1911', {
    note: ' Checked the index too. ',
  }))
  let [entry] = await g.read(historyQuery(id))
  match(entry, {
    work_attempt: { scope: 'Register, 1909–1911', outcome: 'negative' },
    doc: { body: 'Checked the index too.' },
  })
  match((await calls())[0], { call: { source: entry.entity.eid } })
  await g.apply([reviewLookup(await task(), entry.entity.eid)])
  match(await task(), { completed: { by: ada } })
})

let photographed = await research()
test('image submission queues review without waiting for PDF text', async () => {
  let { g, upload, calls, task, add } = photographed
  await g.apply([{
    entity: { eid: upload },
    attachment: { mime: 'image/jpeg', name: 'Ada.jpg' },
  }], { trusted: true })
  await add()
  match((await calls())[0], {
    call: { source: (await task()).work_review!.attempt },
  })
})
