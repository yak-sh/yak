import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Graph, graph, mint } from '@yaks/graph'
import { readTrash, restoreTrash } from '@yaks/graph/trash'
import { loadVocab, pick } from '@yaks/vocab'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { docDoc, docs } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges, linking } from '@yaks/edge'
import { kernel, kernelDoc } from '@yaks/kernel'
import { projectDoc, projects } from '@yaks/project'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { plugins as stamping } from '@yaks/provenance/graph'
import { reachDoc } from '@yaks/reach/vocab'
import type { Member } from '@yaks/reach'
import { taskDoc } from './comp.ts'
import { unlanded } from './move.ts'
import { tasks } from './plugin.ts'
import { runs } from './tools.ts'

let words = [
  docDoc,
  edgeDoc,
  pick(kernelDoc, [
    'entity',
    'comment',
    'cites',
    'completed',
    'cancelled',
    'decided',
    'proposed',
  ]),
  provenanceDoc,
  taskDoc,
  projectDoc,
  reachDoc,
  {
    $defs: {
      person: { component: true, type: 'object', properties: {} },
      email: {
        component: true,
        type: 'object',
        properties: { address: { type: 'string' } },
      },
    },
  },
]
let local = {
  $defs: {
    extra: { component: true, type: 'object', properties: {} },
    design: { component: true, type: 'object', properties: {} },
    public_work: {
      component: true,
      type: 'object',
      properties: { operator: { type: 'string' }, title: { type: 'string' } },
    },
  },
} as const
let vocab = loadVocab(words, [edgeKeywords])
let withLocal = loadVocab([...words, local], [edgeKeywords])

let fresh = (vocab: Graph['vocab']): Graph => {
  let g = graph({
    storage: ram(vocab, { number: true }),
    vocab,
    plugins: [
      docs(),
      kernel(),
      ...stamping({ vocab }),
      edges(vocab),
      tasks(),
      projects(vocab),
    ],
  })
  g.install()
  return g
}

// A box holding three tasks in a chain (`c` waits on `b` waits on `a`), their
// comments, and `d`, which stays and waits on `c`; and a space's store with
// its project and Jeff under an eid of its own.
let world = async (extras = false) => {
  let box = fresh(withLocal), space = fresh(extras ? withLocal : vocab)
  // Minted, as real people are: the space does not hold them, and keeps them
  // as written.
  let jeff = mint(), sam = mint(), there = mint()
  let person = (eid: string): Bundle => ({
    entity: { eid },
    person: {},
    email: { address: 'jeff@example.com' },
  })
  await box.apply([
    person(jeff),
    { entity: { eid: sam }, person: {} },
    { entity: { eid: 'home' }, project: {} },
  ])
  let task = (eid: string, more: Bundle | object = {}): Bundle => ({
    entity: { eid },
    task: {},
    doc: { title: `Task ${eid}` },
    filed: { project: 'home', priority: 2 },
    ...more,
  })
  let rows = [
    task('a', {
      completed: {},
      filed: { project: 'home', priority: 1, assignee: jeff },
    }),
    task('b', { filed: { project: 'home', assignee: sam } }),
    task('c'),
    task('d'),
    { entity: { eid: 'said-a' }, comment: { target: 'a' }, doc: { body: 'a' } },
    { entity: { eid: 'said-b' }, comment: { target: 'b' }, doc: { body: 'b' } },
    ...[['b', 'a'], ['c', 'b'], ['d', 'c']].flatMap(([from, to]) =>
      linking(from, 'requires', [to])
    ),
  ]
  await box.apply(rows.map((b) => ({ ...b, $actor: { by: jeff } })))
  await space.apply([
    person(there),
    { entity: { eid: 'space' }, project: {}, doc: { title: 'jeff' } },
  ])
  let wrote = { count: 0, most: 0 }
  let member: Member = {
    at: 'yaks.app',
    read: async (q) => await space.read(whole(q)),
    apply: async (bundles, check) => {
      if (!check) wrote.count++
      wrote.most = Math.max(wrote.most, bundles.length)
      return await space.apply(bundles, { trusted: true, stamp: false, check })
    },
    vocab: () =>
      Promise.resolve({
        $defs: Object.assign({}, ...space.vocab.docs.map((d) => d.$defs)),
      }),
  }
  let opened: string[] = []
  let tools = runs({
    remotes: {
      'yaks.app': (to) => {
        opened.push(to)
        return Promise.resolve({
          space: 'jeff',
          id: 'space',
          app: 'recipes',
          project: 'space',
          member,
        })
      },
    },
  })
  // One call as the runner lands it: the rows it answers are applied here.
  let move = async (args: Record<string, unknown>, mark = true) => {
    let made = await tools.task_move!(
      {
        entity: { eid: 'call' },
        call: { args: { to: 'jeff/recipes', ...args } },
      },
      box,
    ) as Bundle[]
    let rows = made.filter((b) => b.entity.eid != '$said')
    if (mark && rows.length) await box.apply(rows)
    return String(
      (made.find((b) => b.entity.eid == '$said')!.content as { body: string })
        .body,
    )
  }
  let all = async (g: Graph) =>
    new Map((await g.read('.entity&*')).map((b) => [b.entity.eid, b]))
  let burn = async (args: Record<string, unknown> = {}) => {
    let [said] = await tools.task_burn!({
      entity: { eid: 'call' },
      call: { args: { days: 2, projects: ['home'], person: jeff, ...args } },
    }, box) as Bundle[]
    return String((said.content as { body: string }).body)
  }
  return { box, space, move, all, there, wrote, burn, member, opened }
}

let ABC = { tasks: ['a', 'b', 'c'] }
let [moves, again, checks, undoes, held, cut, large, burns, silent] =
  await Promise.all(
    Array.from({ length: 9 }, () => world()),
  )

test('tasks go with their stamps, comments and links, and stay here as moved', async () => {
  let { box, space, move, all, there: known } = moves
  let before = await all(box)
  await move(ABC)
  let [there, here] = [await all(space), await all(box)]

  let a = there.get('a')!, was = before.get('a')!
  equal(
    [a.doc, a.created, a.completed, a.filed],
    [was.doc, was.created, was.completed, {
      project: 'space',
      domain: 'recipes',
      priority: 1,
      assignee: known,
    }],
  )
  equal(there.get('b')!.filed, { project: 'space', domain: 'recipes' })
  equal(there.get('said-b')!.comment, before.get('said-b')!.comment)
  equal(
    (await space.read('.edge&.requires&*'))
      .map((e) => Object.values(e.edge as object).slice(0, 2).join('>')).sort(),
    ['b>a', 'c>b'],
  )

  let left = here.get('a')!
  equal(
    ['task', 'doc', 'completed'].filter((c) => left[c]),
    [],
  )
  equal(left.filed, was.filed)
  equal(left.moved, {
    host: 'yaks.app',
    space: 'jeff',
    into: 'space',
    app: 'recipes',
    num: a.entity.num,
  })
  equal(left.entity.num, was.entity.num)
  equal([here.has('said-a'), here.has('said-b')], [false, false])
  equal((await box.read('.edge&.requires&*')).length, 3)
  equal(here.get('d'), before.get('d'))
})

let skipped = await world()
await skipped.box.apply([
  { entity: { eid: 'a' }, design: {} },
  { entity: { eid: 'said-b' }, extra: {} },
])

test('a task and its comments stay whole when the destination lacks a component', async () => {
  let { box, space, move, all } = skipped
  let before = await all(box)
  let check = await move({ ...ABC, check: true })
  let said = await move(ABC)
  equal(check.slice('Would move'.length), said.slice('Moved'.length))
  equal(said.includes('cannot send design'), true)
  equal(said.includes('(extra)'), true)
  let [here, there] = [await all(box), await all(space)]
  for (let eid of ['a', 'b', 'said-a', 'said-b']) {
    equal(here.get(eid), before.get(eid))
    equal(there.has(eid), false)
  }
  equal(!!there.get('c')?.task, true)
  equal(!!here.get('c')?.moved, true)
})

let marked = await world(true)
let publicWork = { operator: 'printbound', title: 'Review a cover' }
await marked.box.apply([
  { entity: { eid: 'a' }, design: {}, public_work: publicWork },
])

test('the task carries its design mark and reviewed title when the destination holds them', async () => {
  let { box, space, move } = marked
  await move({ tasks: ['a'] })
  let [there] = await space.get(['a'])
  let [here] = await box.get(['a'])
  equal([there.design, there.public_work], [{}, publicWork])
  equal(!!here.moved, true)
})

test('a second run changes nothing', async () => {
  let { box, space, move, all } = again
  await move(ABC)
  let before = [await all(box), await all(space)]
  await move(ABC)
  equal([await all(box), await all(space)], before)
})

test('check says what would move and writes nothing', async () => {
  let { box, space, move, all } = checks
  let before = [await all(box), await all(space)]
  let said = await move({ ...ABC, check: true })
  equal([await all(box), await all(space)], before)
  equal(said.split('\n')[0].includes('3 tasks, 2 comments and 2 edges'), true)
})

test('restoring the deletion brings the box rows back', async () => {
  let { box, move, all } = undoes
  let before = await all(box)
  await move(ABC)
  await restoreTrash(box, await readTrash(box, ['a', 'b', 'c', 'said-a']))
  await box.apply(['a', 'b', 'c'].map((eid) => ({
    entity: { eid },
    moved: null,
  })))
  let after = await all(box)
  let data = (b?: Bundle) => [b?.doc, b?.task, b?.filed, b?.completed]
  for (let eid of ['a', 'b', 'c', 'said-a', 'said-b']) {
    equal(data(after.get(eid)), data(before.get(eid)))
  }
})

test('a task somebody is on refuses the whole move', async () => {
  let { box, space, move, all } = held
  await box.apply([{ entity: { eid: 'b' }, started: {} }])
  let before = await all(space)
  await throws(() => move(ABC), 'Somebody is on')
  equal(await all(space), before)
})

test('rows already there are only marked here', async () => {
  let { box, move, wrote } = cut
  // Written there, and cut off before the box marked them.
  await move(ABC, false)
  await move(ABC)
  equal(wrote.count, 1)
  equal((await box.read('.moved')).length, 3)
})

test('a large move is checked and sent in pages, its links across them kept', async () => {
  let { box, space, move, wrote } = large
  let eids = Array.from({ length: 250 }, mint)
  await box.apply([
    ...eids.map((eid) => ({ entity: { eid }, task: {}, doc: { title: eid } })),
    ...eids.map((eid) => ({
      entity: { eid: mint() },
      comment: { target: eid },
      doc: { body: 'said' },
    })),
    ...linking(eids[0], 'requires', [eids[249]]),
  ])
  let said = await move({ tasks: eids, check: true })
  equal(
    said.split('\n')[0].includes('250 tasks, 250 comments and 1 edge'),
    true,
  )
  equal([wrote.count, (await space.read('.task')).length], [0, 0])
  await move({ tasks: eids })
  equal([wrote.count, wrote.most], [3, 200])
  equal((await space.read('.task')).length, 250)
  equal((await space.read('.comment')).length, 250)
  equal((await space.read('.edge&.requires')).length, 1)
  equal((await box.read('.moved')).length, 250)
})

test('moving tasks leaves the burn-down as it was, and it follows them there', async () => {
  let { space, move, burn } = burns
  let [before, all] = [await burn(), await burn({ projects: [] })]
  equal(before.includes('3 filed, 0 done and 0 cancelled, with 3 open'), true)
  equal(before.includes('1 new and 1 finished'), true)
  await move(ABC)
  equal([await burn(), await burn({ projects: [] })], [before, all])
  equal((await burn({ projects: ['other'] })).includes(' 0 filed'), true)
  await space.apply([{ entity: { eid: 'b' }, completed: {} }])
  equal((await burn()).includes('3 filed, 1 done'), true)
})

test('a burn-down opens a space by its entity, not its address', async () => {
  let { move, burn, opened } = await world()
  await move(ABC)
  await burn()
  equal(opened.at(-1), 'space')
})

test('a burn-down names a place that does not answer', async () => {
  let { move, burn, member } = silent
  await move(ABC)
  member.read = () => Promise.reject(new Error('503'))
  let said = await burn()
  equal(said.includes('yaks.app/jeff did not answer, so the 3 tasks'), true)
  equal(said.includes('1 filed'), true)
})

test('a handle the destination wrote out as the whole id has landed', () => {
  let [eid, other] = [mint(), mint()]
  let said = (id: string): Bundle => ({
    entity: { eid: 'a' },
    doc: { body: `Set up as ${id} there.` },
  })
  let handle = `#${eid.replaceAll('-', '').slice(0, 10)}`
  equal(unlanded(said(handle), said(eid)), [])
  equal(unlanded(said(handle), said(other)), ['doc.body'])
})
