import { docDoc } from '@yaks/doc'
import { eidOf, graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { fingerprint, offering, sit, variantOf } from './feature-run.ts'
import { dueAsks, fileMisses, keepWriting } from './feature-writing.ts'
import { featureOf } from './feature.ts'
import { grid } from './grid.ts'
import { trialDoc } from './vocab.ts'

let vocab = loadVocab([kernelDoc, trialDoc, modelDoc, docDoc, taskDoc, {
  $defs: {
    filed: {
      component: true,
      type: 'object',
      properties: { project: { type: 'string' } },
    },
  },
}])
let g = graph({ storage: ram(vocab), vocab })
await g.install()
let ask = { say: 'Only finance can see salaries.', needs: ['tool:role_set'] }
let opening = {
  instructions: 'Operator persona',
  tools: [],
  context: ['Guide'],
}
let actions = ['roles', 'overview'].map((page) => ({
  name: 'guide',
  args: { page },
  ok: true,
}))
let usage = { input_tokens: 10, output_tokens: 2 }
let features = [featureOf('tool:role_set')]
let model = eidOf(modelDoc, 'model')('fixture')
let door = (hit: boolean) => ({
  kind: 'operator' as const,
  run: () =>
    Promise.resolve({
      opening,
      actions: hit
        ? [...actions, { name: 'role_set', args: {}, ok: true }]
        : actions,
      reply: 'Done.',
      requests: 2,
      usage,
      steps: [],
    }),
})

let scripted = (hit: boolean) =>
  sit({
    door: door(hit),
    ask,
    features,
    model: () => Promise.reject('not called'),
    provider: 'test',
    name: 'fixture',
  })
let at = '2026-12-28T00:00:00.000Z'
let options = {
  door: 'operator',
  model,
  modelName: 'fixture',
  run: 1,
  hash: 'older',
  at,
}
let behavior = {
  entity: { eid: mint() },
  writing: {
    round: mint(),
    case: mint(),
    variant: mint(),
    model,
    output: { behavior: 'pass' },
  },
}

test('scripted recall attempts count on the grid with behavior attempts', async () => {
  let miss = await scripted(false)
  let hit = await scripted(true)
  let failed = await keepWriting(g, miss, opening, options)
  let passed = await keepWriting(g, hit, opening, {
    ...options,
    hash: 'latest',
    at: '2026-12-28T00:01:00.000Z',
  })
  await g.apply([behavior])
  let groups = grid({ writings: await g.read('.writing ?usage') })
  let recall = groups.find((group) => group.overall[0].runs[0].eid == failed)!
  equal(
    recall.overall.map(({ runs, graded, tokens }) => ({
      runs,
      graded,
      tokens,
    })),
    [{
      runs: [{ eid: failed, passed: false }, { eid: passed, passed: true }],
      graded: 2,
      tokens: 24,
    }],
  )
  equal(
    groups.find((group) => group.round == behavior.writing.round)?.overall[0]
      .passed,
    1,
  )
  equal(recall.cases.length, 1)
  let [kase] = await g.read('.case')
  equal(kase.case, {
    body: ask.say,
    behavior: { door: 'operator', needs: ask.needs },
  })
  let [variant] = await g.read('.variant')
  equal(variant.variant, { body: JSON.stringify(opening) })
  equal(await fingerprint(opening), miss.shown)
  let [first] = await g.read(line`.entity.eid=${failed} .writing`)
  equal((first.writing as Record<string, unknown>).trace, {
    hash: 'older',
    actions,
    pages: ['roles', 'overview'],
    requests: 2,
  })

  let asks = [ask, { say: 'Show stops on a map.', needs: [] }]
  let unchanged = (a: { say: string }, pages: readonly string[]) =>
    Promise.resolve(
      a.say == ask.say && pages.join(',') == 'roles,overview'
        ? 'latest'
        : 'new',
    )
  equal(await dueAsks(g, 'operator', model, asks, unchanged, 0), [asks[1]])
  equal(await dueAsks(g, 'connected', model, asks, unchanged, 0), asks)
  equal(
    await dueAsks(
      g,
      'operator',
      model,
      asks,
      () => Promise.resolve('changed'),
      0,
    ),
    asks,
  )

  let file = {
    door: 'operator',
    model: 'fixture',
    sitting: failed,
    project: mint(),
  }
  equal(await fileMisses(g, miss, file), ask.needs)
  equal(await fileMisses(g, miss, file), [])
  let [task] = await g.read(
    line`.recall_miss.sitting.writing.case=${kase.entity.eid} .task`,
  )
  equal(task.recall_miss, {
    feature: 'tool:role_set',
    door: 'operator',
    sitting: failed,
  })
})

test('an edited offer is kept as a variant from the unedited one', async () => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.install()
  let tool = {
    name: 'role_set',
    description: 'Define a role',
    parameters: {},
    readOnly: false,
  }
  let edits = [{ part: 'tool:role_set' }]
  let offer = await offering(
    { instructions: 'Hello', tools: [tool] },
    'upfront',
    {},
    'test',
    edits,
  )
  let sat = { ...await scripted(false), shown: offer.shown }
  await keepWriting(g, sat, offer, { ...options, door: 'connected' })
  let { whole } = offer.edited!
  let body = (tools: unknown[]) =>
    JSON.stringify({ loading: 'upfront', instructions: 'Hello', tools })
  let rows = await g.get([variantOf(offer.shown), variantOf(whole.shown)])
  equal(rows.map((b) => b.variant), [
    { body: body([]), from: variantOf(whole.shown), edits },
    { body: body([{ ...tool, deferred: false }]) },
  ])
})
