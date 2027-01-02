import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, type Graph, Stale, token } from '@yaks/graph'
import { statusOf } from './words.ts'
import { Refused } from '@yaks/graph/errors'
import { store, team, teamGraph } from './testing.ts'
import { listing, PAGE, runs } from './tools.ts'
import { line } from '@yaks/query'
import { TOLD } from '@yaks/graph/call'
import { human } from '@yaks/id'
import { edgeKeywords, link } from '@yaks/edge'
import { kernelDoc } from '@yaks/kernel'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, pick } from '@yaks/vocab'

// The runs, built the way a host builds them: a facet is a factory.
let tools = runs()

// A call, and a graph that answers a read with the query it was asked. The
// ids arrive as eids: the runner resolves what a person typed (@yaks/tools).
let asked = (args: Record<string, unknown>): [Bundle, Graph] => [
  { entity: { eid: 'c1' }, call: { args } },
  {
    vocab: team,
    read: (q: string) => [{ entity: { eid: q } }],
  } as unknown as Graph,
]

let comp = (b: Bundle, name: string) => b[name] as Comp

test('a new task is task{} plus the words, filed where the line said', async () => {
  let [said] = await tools.task_new!(
    ...asked({ title: 'ship it', project: 'p19', priority: 2 }),
  ) as Bundle[]
  assertEquals(comp(said, 'task'), {})
  assertEquals(comp(said, 'doc'), { title: 'ship it', body: 'ship it' })
  assertEquals(comp(said, 'filed'), { project: 'p19', priority: 2 })
})

test('a task nobody filed wears no filing', async () => {
  let [said] = await tools.task_new!(
    ...asked({ title: 'a microtask' }),
  ) as Bundle[]
  assertEquals(Object.keys(said).sort(), ['doc', 'entity', 'task'])
})

test('task_new keeps a request in full under a short title', async () => {
  let title = 'Print the recipes. ' + 'Use one sheet on both sides. '.repeat(8)
  let [made, filed] = await tools.task_new!(...asked({
    tasks: [
      { title },
      { title: 'Send the meal plan', body: 'Use the latest plan.' },
    ],
  })) as Bundle[]
  assertEquals(made.doc, { title: 'Print the recipes.', body: title })
  assertEquals(filed.doc, {
    title: 'Send the meal plan',
    body: 'Use the latest plan.',
  })
})

test('a listing always says .task, and open unless told otherwise', () => {
  assertEquals(
    listing(),
    '.task&.task.status=open&(!proposed|.decided.verdict=approved)&*',
  )
  assertEquals(listing('.filed.project=P-19'), '.task&.filed.project=P-19&*')
  assertEquals(listing('hobbit', 5), '.task&hobbit&.limit=5&*')
})

let relatedVocab = loadVocab([...team.docs, pick(kernelDoc, ['about'])], [
  edgeKeywords,
])
let related = graph({ vocab: relatedVocab, storage: ram(relatedVocab) })
await related.apply([
  { entity: { eid: 'dns' }, task: {}, doc: { title: 'Host DNS at Bunny' } },
  {
    entity: { eid: 'billing' },
    task: {},
    completed: {},
    doc: { title: 'Add a card to Bunny' },
  },
  {
    entity: { eid: 'other' },
    task: {},
    completed: {},
    doc: { title: 'Paste a Bunny DNS key' },
  },
  link('billing', 'about', 'dns'),
])

test('recovering related work reads the completed ask beside the open subject, without changing open-only reads', async () => {
  let list = async (args: Record<string, unknown>) => {
    let rows = await tools.task_list!({
      entity: { eid: 'c1' },
      call: { args },
    }, related) as Bundle[]
    return rows.map((row) => [row.entity.eid, !!row.completed]).sort()
  }
  assertEquals(await list({ related_to: 'dns' }), [
    ['billing', true],
    ['dns', false],
  ])
  assertEquals(await list({ related_to: 'dns', query: '.task.status=open' }), [
    ['dns', false],
  ])
  assertEquals(await list({ query: '.task.status=open&.doc.title~=Bunny' }), [
    ['dns', false],
  ])
})

test('a listing of alternatives lists only tasks', async () => {
  let { g } = teamGraph()
  await g.apply([
    { entity: { eid: 't' }, task: {}, doc: { title: 'fig' } },
    { entity: { eid: 'd' }, doc: { title: 'pear' } },
  ])
  let found = await tools.task_list!(
    { entity: { eid: 'c1' }, call: { args: { query: 'fig|pear' } } },
    g,
  ) as Bundle[]
  assertEquals(found.map((b) => b.entity.eid), ['t'])
})

let task = (() => {
  let { g } = teamGraph()
  g.apply([{ entity: { eid: 't' }, task: {}, doc: { title: 'a task' } }])
  return g.storage.read('*') as Bundle[]
})()

test('a status is the marks that mean it', async () => {
  let storage = store()
  storage.tx((tx) => tx.patch(task))
  let { g } = teamGraph(storage)
  let move = async (status: string) => {
    let [call] = asked({ task: 't', status })
    let said = await tools.task_update!(call, g) as Bundle[]
    await g.apply(said)
    return statusOf(g.vocab, (await g.get(['t']))[0])
  }
  for (let s of ['wip', 'done', 'cancelled', 'wip', 'open']) {
    assertEquals(await move(s), s)
  }
})

test('a reason alone is refused, so only a status cancels a task', async () => {
  let { g } = teamGraph()
  await g.apply([{ entity: { eid: 't' }, task: {} }])
  let update = async (args: Record<string, unknown>) =>
    g.apply(
      await tools.task_update!(...asked({ task: 't', ...args })) as Bundle[],
    )
  await assertRejects(() => update({ reason: 'x' }), Refused)
  assertEquals(statusOf(g.vocab, (await g.get(['t']))[0]), 'open')
  await update({ status: 'cancelled', reason: 'called off' })
  let [held] = await g.get(['t'])
  assertEquals(statusOf(g.vocab, held), 'cancelled')
  assertEquals(comp(held, 'cancelled').reason, 'called off')
})

test('a deadline is set by its day and cleared by null', async () => {
  let said = async (deadline: string | null) =>
    ((await tools.task_update!(
      ...asked({ task: 't', deadline }),
    )) as Bundle[])[0].deadline
  assertEquals(await said('2026-10-13'), { on: '2026-10-13' })
  assertEquals(await said(null), null)
})

test('what the line left out is left alone', async () => {
  let { g } = teamGraph()
  await g.apply([{
    entity: { eid: 't' },
    task: {},
    doc: { title: 'a task', body: 'why' },
  }])
  await g.apply(
    await tools.task_update!(
      ...asked({ task: 't', title: 'a better title' }),
    ) as Bundle[],
  )
  assertEquals(comp((await g.read('.entity.eid="t"'))[0], 'doc'), {
    title: 'a better title',
    body: 'why',
  })
})

test('a listed task guards its body and refuses a stale whole patch', async () => {
  let { g } = teamGraph()
  await g.apply([{
    entity: { eid: 't' },
    task: {},
    doc: { title: 'draft', body: 'first' },
  }])
  let [read] = await tools.task_list!(
    { entity: { eid: 'c1' }, call: { args: {} } },
    g,
  ) as Bundle[]
  let was = read.$was!.doc.body
  assertEquals(was, token('first'))
  let update = async (args: Record<string, unknown>) =>
    g.apply(
      await tools.task_update!(...asked({ task: 't', ...args })) as Bundle[],
    )
  await update({ body: 'second', was })
  let stale = await assertRejects(
    () => update({ title: 'lost', body: 'third', status: 'done', was }),
    Stale,
  )
  assertEquals(stale.current, 'second')
  let [held] = await g.get(['t'])
  assertEquals(comp(held, 'doc'), { title: 'draft', body: 'second' })
  assertEquals(statusOf(g.vocab, held), 'open')
})

test('a task body without was keeps the blind replacement behavior', async () => {
  let { g } = teamGraph()
  await g.apply([{
    entity: { eid: 't' },
    task: {},
    doc: { title: 'draft', body: 'first' },
  }])
  await g.apply(
    await tools.task_update!(
      ...asked({ task: 't', body: 'second' }),
    ) as Bundle[],
  )
  await g.apply(
    await tools.task_update!(
      ...asked({ task: 't', title: 'renamed', was: token('first') }),
    ) as Bundle[],
  )
  assertEquals(comp((await g.get(['t']))[0], 'doc'), {
    title: 'renamed',
    body: 'second',
  })
})

test('a partial task edit guards the body read while preparing its patch', async () => {
  let { g } = teamGraph()
  await g.apply([{ entity: { eid: 't' }, task: {}, doc: { body: 'before' } }])
  let patch = await tools.task_update!(
    {
      entity: { eid: 'call' },
      call: { args: { task: 't', edit: { append: ' after' } } },
    },
    g,
  ) as Bundle[]
  await g.apply([{ entity: { eid: 't' }, doc: { body: 'concurrent' } }])
  await assertRejects(async () => await g.apply(patch), Stale)
  assertEquals(comp((await g.get(['t']))[0], 'doc').body, 'concurrent')
})

test('an update can make a task wait on others', async () => {
  let { g } = teamGraph()
  await g.apply([
    { entity: { eid: 'a' }, task: {}, doc: { title: 'checkout' } },
    { entity: { eid: 'b' }, task: {}, doc: { title: 'sign up' } },
  ])
  await g.apply(
    await tools.task_update!(
      ...asked({ task: 'a', requires: ['b'] }),
    ) as Bundle[],
  )
  let [edge] = await g.read('.requires ?edge')
  assertEquals(comp(edge, 'edge'), { from: 'a', to: 'b' })
  assertEquals(comp((await g.get(['a']))[0], 'doc').title, 'checkout')
})

test('decision_new refuses a recommendation naming none of its labels, listing them', () => {
  let choices = [
    { label: 'Warm & traditional', description: 'Serif, cream' },
    { label: 'Bright', description: 'Sans, white' },
  ]
  let ask = (recommended: string) =>
    tools.decision_new!(...asked({ question: 'Which?', choices, recommended }))
  let refused = (() => {
    try {
      ask('Warm &amp; traditional')
    } catch (e) {
      return e as Refused
    }
  })()
  assertEquals(refused instanceof Refused, true)
  assertEquals(
    refused!.message,
    'Recommend one of the choices by its label: "Warm & traditional", "Bright"',
  )
  assertEquals([refused!.comp, refused!.prop], ['decision', 'recommended'])
  let [made] = ask('Warm & traditional') as Bundle[]
  assertEquals(comp(made, 'decision').recommended, 'Warm & traditional')
})

test('decision_record keeps a choice already made: the options, the pick and why, answered and done', async () => {
  let { g } = teamGraph()
  let choices = [
    { label: '3D', description: 'A lit scene and a following camera' },
    { label: '2D', description: 'A flat board seen from above' },
  ]
  let [made] = await g.apply(
    tools.decision_record!(...asked({
      question: 'How does the game look?',
      choices,
      chose: '2D',
      why: 'A board game reads best from above',
    })) as Bundle[],
  )
  let [row] = await g.get([made.entity.eid])
  assertEquals(comp(row, 'decision').choices, choices)
  assertEquals(comp(row, 'decided').choice, '2D')
  assertEquals(comp(row, 'doc').body, 'A board game reads best from above')
  assertEquals(statusOf(team, row), 'done')
})

// The graph's tasks as titles, and its links as `from relation to` by title.
let drawn = async (g: Graph) => {
  let titles = new Map(
    (await g.read('.doc ?doc')).map((
      b,
    ) => [b.entity.eid, comp(b, 'doc').title]),
  )
  let named = (eid: unknown) => titles.get(String(eid)) ?? String(eid)
  let links = await g.read('.edge ?edge ?requires ?contains')
  return links.map((b) =>
    [
      named(comp(b, 'edge').from),
      b.requires ? 'requires' : 'contains',
      named(comp(b, 'edge').to),
    ].join(' ')
  ).sort()
}

let filed = async (g: Graph, title: string) =>
  comp((await g.read(line`.doc.title=${title} ?filed`))[0], 'filed')

test('steps under a title: one task each, each requiring the one before', async () => {
  let { g } = teamGraph()
  await g.apply(
    await tools.task_new!(...asked({
      title: 'Take donations',
      priority: 2,
      domain: 'box',
      steps: ['Connect Stripe', { title: 'Verify the bank', priority: 1 }],
    })) as Bundle[],
  )
  assertEquals(await drawn(g), [
    'Take donations contains Connect Stripe',
    'Take donations contains Verify the bank',
    'Verify the bank requires Connect Stripe',
  ])
  assertEquals(await filed(g, 'Connect Stripe'), { priority: 2, domain: 'box' })
  assertEquals((await filed(g, 'Verify the bank')).priority, 1)
})

test('steps without a title go under parent, the first taking requires', async () => {
  let { g } = teamGraph()
  await g.apply([
    { entity: { eid: 'goal' }, task: {}, doc: { title: 'Launch' } },
    { entity: { eid: 'dns' }, task: {}, doc: { title: 'Pick DNS' } },
  ])
  await g.apply(
    await tools.task_new!(...asked({
      parent: 'goal',
      requires: ['dns'],
      steps: ['Point the domain', 'Check the certificate'],
    })) as Bundle[],
  )
  assertEquals(await drawn(g), [
    'Check the certificate requires Point the domain',
    'Launch contains Check the certificate',
    'Launch contains Point the domain',
    'Point the domain requires Pick DNS',
  ])
})

test('decision_new steps wait on the answer, filed like the decision', async () => {
  let { g } = teamGraph()
  await g.apply(
    tools.decision_new!(...asked({
      question: 'Which provider?',
      choices: [
        { label: 'A', description: 'one' },
        { label: 'B', description: 'two' },
      ],
      recommended: 'A',
      domain: 'box',
      steps: ['Sign up', 'Paste the key'],
    })) as Bundle[],
  )
  assertEquals(await drawn(g), [
    'Paste the key requires Sign up',
    'Sign up requires Which provider?',
  ])
  assertEquals((await filed(g, 'Paste the key')).domain, 'box')
})

// Each task a call files, and the memories it cites, by placeholder.
let citing = (bundles: Bundle[]) =>
  bundles.filter((b) => b.cites).map((b) =>
    `${comp(b, 'edge').from} cites ${comp(b, 'edge').to}`
  )

test('a task cites the words it comes from, as do its steps and a decision', async () => {
  assertEquals(
    citing(
      await tools.task_new!(...asked({
        title: 'Drop the goals page',
        from: ['m1', 'm2'],
        steps: ['Save a goals query'],
      })) as Bundle[],
    ),
    [
      '$task cites m1',
      '$task cites m2',
      '$step-1 cites m1',
      '$step-1 cites m2',
    ],
  )
  assertEquals(
    citing(
      await tools.decision_new!(...asked({
        question: 'Keep the page?',
        choices: [{ label: 'yes', description: 'keep' }, {
          label: 'no',
          description: 'drop',
        }],
        recommended: 'no',
        from: ['m1'],
      })) as Bundle[],
    ),
    ['$decision cites m1'],
  )
  assertEquals(
    citing(
      await tools.task_update!(
        { entity: { eid: 'c1' }, call: { args: { task: 't', from: ['m1'] } } },
        { get: () => [], read: () => [] } as unknown as Graph,
      ) as Bundle[],
    ),
    ['t cites m1'],
  )
})

// One long sentence with no break in it: a title that must be kept whole.
let whole =
  'Keep every word of a task title, even one that runs on well past one hundred and twenty characters, because a cut title hides what the task is'

test('task_new keeps a title whole however long it runs', async () => {
  let [made] = await tools.task_new!(...asked({ title: whole })) as Bundle[]
  assertEquals(comp(made, 'doc'), { title: whole, body: whole })
})

test('a long title with its own body keeps both whole', async () => {
  let [made] = await tools.task_new!(
    ...asked({ title: whole, body: 'Use the latest plan.' }),
  ) as Bundle[]
  assertEquals(comp(made, 'doc'), {
    title: whole,
    body: 'Use the latest plan.',
  })
})

test('a listing with no limit answers the newest page and says how many match', async () => {
  let { g } = teamGraph()
  let add = (n: number) =>
    g.apply(Array.from({ length: n }, (_, i) => ({
      entity: { eid: `n${n}-${i}` },
      task: {},
      doc: { title: `task ${i}` },
    })))
  let list = async (args: Record<string, unknown>) =>
    await tools.task_list!(
      { entity: { eid: 'c1' }, call: { args } },
      g,
    ) as Bundle[]
  await add(PAGE)
  assertEquals((await list({})).length, PAGE)
  await add(3)
  let page = await list({})
  assertEquals(page.length, PAGE + 1)
  assertEquals(
    String(comp(page.at(-1)!, 'content').body).split('.')[0],
    `${PAGE} of ${PAGE + 3} tasks`,
  )
  assertEquals((await list({ limit: 1000 })).length, PAGE + 3)
  let more = PAGE + 2
  assertEquals((await list({ query: `.task .limit=${more}` })).length, more)
})

// A task held by another session, and the words `via` is told on moving it.
let claimed = teamGraph().g
await claimed.apply([
  { entity: { eid: 'holder' }, person: { name: 'holder' } },
  { entity: { eid: 't' }, task: {}, claim: { session: 'holder' } },
  { entity: { eid: 'free' }, task: {} },
])
let moving = async (args: Record<string, unknown>, via: string) => {
  let made = await tools.task_update!({
    entity: { eid: 'call' },
    call: { args },
    created: { via },
  }, claimed) as Bundle[]
  return {
    started: made.some((b) => b.entity.eid == 't' && b.started),
    told: made.filter((b) => b.entity.eid == TOLD)
      .map((b) => comp(b, 'content').body),
  }
}

test('starting a task another session holds is written and names the holder', async () => {
  let id = human(team)
  let [t, holder] = await claimed.get(['t', 'holder'])
  assertEquals(await moving({ task: 't', status: 'wip' }, 'other'), {
    started: true,
    told: [`${id(t)} is claimed by another session, ${id(holder)}.`],
  })
})

test('a batch names the holder of each held task it starts', async () => {
  let updates = [{ task: 't' }, { task: 'free' }]
  let { told } = await moving({ status: 'wip', updates }, 'other')
  assertEquals(told.length, 1)
})

test('the holder, and an update that starts nothing, are told nothing', async () => {
  assertEquals((await moving({ task: 't', status: 'wip' }, 'holder')).told, [])
  assertEquals((await moving({ task: 't', title: 'x' }, 'other')).told, [])
})

test('a burn-down reads the open tasks and those that moved, and says them', async () => {
  let asks: string[] = []
  let rows = [{
    entity: { eid: 'a' },
    completed: { at: '2026-12-27T12:00:00Z' },
  }]
  let g = {
    vocab: team,
    read: (q: string) => (asks.push(q), rows),
    get: () => [{ entity: { eid: 'u' }, doc: { title: 'Sam' } }],
  } as unknown as Graph
  let at = () => Date.parse('2026-12-27T18:00:00Z')
  let [said] = await runs({}, {}, at).task_burn!({
    entity: { eid: 'c1' },
    call: { args: { projects: ['p1', 'p2'], person: 'u', days: 2 } },
  }, g) as Bundle[]
  assertEquals(asks.length, 2)
  assertEquals(asks.every((q) => q.includes('.filed.project=p1,p2')), true)
  assertEquals(asks[0].includes('.task.status=open,wip,snoozed'), true)
  assertEquals(
    asks[1].includes('.completed.at>"2026-12-24T18:00:00.000Z"'),
    true,
  )
  let body = String(comp(said, 'content').body)
  assertEquals(body.includes('0 filed, 1 done and 0 cancelled'), true)
  assertEquals(body.includes('Assigned to Sam, counted apart: 0 waiting'), true)
})
