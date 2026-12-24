// A task's `request`, on a composed graph as yak.sh runs one: every task of the
// call cites the person's words where they were said, or as a memory when they
// were said nowhere here.
import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { compose } from '@yaks/cli/host'
import { answerOf, toolEid } from '@yaks/tools'

let open = async (person?: string) => {
  let yak = await compose({
    db: ':memory:',
    numbers: false,
    ...person ? { person } : {},
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/edge',
      '@yaks/doc',
      '@yaks/task',
      '@yaks/memory',
      '@yaks/persona',
    ],
  }, ['graph'])
  await yak.graph.apply([
    { entity: { eid: 'ada' }, person: {}, doc: { title: 'Ada' } },
    { entity: { eid: 'bot' }, doc: { title: 'an agent' } },
    { entity: { eid: 'line' }, task: {}, doc: { title: 'The line' } },
  ])
  let call = async (name: string, args: Comp) => {
    await yak.runner.ensure([name])
    let id = mint()
    return answerOf(
      await yak.runner.call({
        entity: { eid: id },
        call: { to: toolEid(name), args },
        $actor: { by: 'bot' },
      }),
      id,
    )
  }
  let cited = async (): Promise<[string, string][]> =>
    (await yak.graph.read('.cites&.edge&*')).map((b) => {
      let { from, to } = b.edge as { from: string; to: string }
      return [from, to]
    })
  return { yak, call, cited }
}

let tasksOf = (rows: Bundle[]) =>
  rows.filter((b) => b.task).map((b) => b.entity.eid).sort()

test('every task of a batch cites the words where the person said them', async () => {
  let { yak, call, cited } = await open('ada')
  try {
    await yak.graph.apply([{
      entity: { eid: 'hers' },
      comment: { target: 'line' },
      doc: { body: 'Please put a map on the farm page' },
      $actor: { by: 'ada' },
    }])
    let made = await call('task_new', {
      tasks: [{ title: 'Draw a map' }, { title: 'Show the map' }],
      request: 'put a map on the farm page',
    })
    let links = await cited()
    equal(links.map(([from]) => from).sort(), tasksOf(made))
    equal(links.map(([, to]) => to), ['hers', 'hers'])
  } finally {
    await yak.close()
  }
})

test('words said nowhere here are kept once as the person’s, and cited', async () => {
  let { yak, call, cited } = await open('ada')
  try {
    let request = 'Can the farm say hello?'
    await call('task_update', { task: 'line', title: 'Say hello', request })
    let [[from, to]] = await cited()
    equal(from, 'line')
    let [kept] = await yak.graph.get([to])
    equal((kept.doc as Comp).body, request)
    equal((kept.feedback as Comp).by, 'ada')
  } finally {
    await yak.close()
  }
})

test('a preview keeps nothing', async () => {
  let { yak, call, cited } = await open('ada')
  try {
    await call('task_new', {
      title: 'A map',
      request: 'Add a map',
      check: true,
    })
    equal(await cited(), [])
    equal(await yak.graph.read('.memory'), [])
  } finally {
    await yak.close()
  }
})

test('a graph that names no person writes the task and says so', async () => {
  let { yak, call, cited } = await open()
  try {
    let made = await call('task_new', { title: 'A map', request: 'Add a map' })
    equal(tasksOf(made).length, 1)
    equal(await cited(), [])
    equal(JSON.stringify(made).includes('was not kept'), true)
  } finally {
    await yak.close()
  }
})
