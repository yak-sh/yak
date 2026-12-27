// An entity that moved says where it went: in graph_show, and in what a browser
// and a terminal draw. It is no longer work here.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, graph } from '@yaks/graph'
import { tier } from '@yaks/graph/tools'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { plain, tree } from '@yaks/text'
import { loadVocab } from '@yaks/vocab'
import { plugins } from './graph.ts'
import { movedTo } from './moved.ts'
import { views } from './views.ts'
import { reachDoc } from './vocab.ts'

let vocab = loadVocab([kernelDoc, edgeDoc, docDoc, taskDoc, reachDoc], [
  kernelKeywords,
  edgeKeywords,
])
let eid = 'a3f19c02-4b00-4000-8000-000000000001'
let moved = { host: 'yaks.app', space: 'jeff', app: 'recipes', num: 45 }
let there = `https://yaks.app/manage/jeff/tasks?item=${eid}`

test('a task that moved is no longer work here, and graph_show says where it went', async () => {
  let g = graph({ storage: ram(vocab), vocab, plugins: plugins() })
  await g.apply([{ entity: { eid }, doc: { title: 'Fix it' }, task: {} }])
  let open = () => g.read('.task.status=open')
  assertEquals((await open()).length, 1)
  await g.apply([{ entity: { eid }, doc: null, task: null, moved }])
  assertEquals(await open(), [])

  let show = tier().find((t) => t.name == 'graph_show')!
  let [row, said] = await show.run(
    { entity: { eid: 'c' }, call: { args: { ids: [eid] } } },
    g,
  ) as Bundle[]
  assertEquals(row.moved, moved)
  // This graph numbers nothing, so the id there reads as the eid's handle.
  assertStringIncludes(
    (said.content as { body: string }).body,
    `moved to ${movedTo(row)!.label}: ${there}`,
  )
})

test('a moved entity draws as a link to it where it went', () => {
  let b = { entity: { eid, prefix: 'T', num: 123 }, moved }
  for (let view of ['Tile', 'Body']) {
    let drawn = plain(tree(views, b, view, vocab))
    assertStringIncludes(drawn, 'T-45@yaks.app (jeff/recipes)')
    assertStringIncludes(drawn, there)
  }
})
