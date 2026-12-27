// A board read beside another graph: task graphs each behind @yaks/mcp's own
// door, asked through the host's `remote`, and nothing opens a socket.
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { edgeKeywords, edges } from '@yaks/edge'
import { kernel, kernelKeywords } from '@yaks/kernel'
import { loadTools } from '@yaks/graph/tools'
import { mcp } from '@yaks/mcp'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { homeOf } from '@yaks/reach/home'
import { type Lending, runs as boards } from '@yaks/project/tools'
import { projects } from '@yaks/project'
import { extend } from '@yaks/project/graph'
import { projectDoc } from '@yaks/project/vocab'
import { tasks } from '@yaks/task'
import { runs as taskRuns } from '@yaks/task/tools'
import { taskDoc } from '@yaks/task/vocab'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { team } from '../task/testing.ts'
import { called } from './member.ts'
import { remote } from './remote.ts'
import { doorUrl, rpc } from './rpc.ts'

// A door records each call, so a graph behind one holds the tool words too.
let vocab = loadVocab(
  [...team.docs, toolsDoc],
  [edgeKeywords, kernelKeywords],
)
// The queue's order is SQL (@yaks/project/graph), so each graph is SQLite.
let taskGraph = () => {
  let store = storage(open(':memory:'), vocab, {
    extend: extend(),
    number: true,
  })
  store.install()
  return graph({
    vocab,
    storage: store,
    plugins: [kernel(), edges(vocab), tasks(), projects(vocab)],
  })
}

let id = () => crypto.randomUUID()
let task = (title: string, assignee: string, priority: number) => ({
  entity: { eid: id() },
  task: {},
  doc: { title },
  filed: { assignee, priority },
})

// The person is one eid here and another on the far graph.
let here = id(), there = id()
let far = taskGraph()
await far.apply([
  { entity: { eid: there }, person: {} },
  task('Answer Pat', there, 1),
  task('Someone else’s', id(), 0),
])

type Door = (request: Request) => Response | Promise<Response>
let doors: Record<string, Door> = {
  'far.test': mcp({
    graph: far,
    tools: loadTools(taskDoc, taskRuns()),
    authenticate: () => ({ by: there }),
  }),
  'gone.test': () => new Response('down', { status: 503 }),
}

let board = id()
let box = taskGraph()
await box.apply([
  { entity: { eid: here }, person: {} },
  task('Sign the lease', here, 2),
  {
    entity: { eid: board },
    board: {
      query: `.filed.assignee=${here}&.task.status=open,wip&.order=queue`,
      hosts: [
        {
          host: 'far.test',
          query: '.filed.assignee=me&.task.status=open,wip&.order=queue',
        },
        { host: 'gone.test' },
      ],
    },
  },
])

let lent: Lending = {
  vocab,
  remote: (name, args, options) =>
    remote(name, args, {
      ...options,
      credential: () => Promise.resolve(null),
      fetch: (r) => doors[new URL(r.url).host](r),
    }),
}
let door = mcp({ graph: box, tools: loadTools(projectDoc, boards(lent)) })
let read = async (args: Record<string, unknown>) => {
  let ask = rpc({ url: doorUrl('box.test'), fetch: (r) => door(r) })
  let rows = await called(ask, 'board_read', args) as Bundle[]
  return {
    titles: rows.filter((b) => b.task)
      .map((b) => [(b.doc as Comp).title, homeOf(b)]),
    said: String(
      (rows.find((b) => b.entity.eid == '$said')?.content as Comp)?.body ?? '',
    ),
  }
}

test('a board lists its own rows and a host’s as one queue, each home named', async () => {
  let { titles, said } = await read({ board })
  equal(titles, [['Answer Pat', 'far.test'], ['Sign the lease', undefined]])
  ok(said.startsWith('gone.test did not answer:'), said)
})

test('each graph gives up to the limit, and a longer list is named', async () => {
  await far.apply([task('Call the bank', there, 3)])
  let { titles, said } = await read({ board, limit: 1 })
  equal(titles, [['Answer Pat', 'far.test'], ['Sign the lease', undefined]])
  ok(said.includes('More than 1 rows in far.test.'), said)
})
