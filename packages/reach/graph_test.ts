// A tool handed the old id of a task that moved is refused with where it went
// and the command that calls the same tool there.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal, test } from '@yaks/testing'
import { resolveReferences } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { plugins } from './graph.ts'
import { reachDoc } from './vocab.ts'

let eid = 'a3f19c02-4b00-4000-8000-000000000001'
let vocab = loadVocab([taskDoc, reachDoc])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: plugins({}, { as: 'ada' }),
})
await g.apply([{
  entity: { eid },
  moved: { host: 'yaks.app', space: 'home', app: 'recipes', num: 45 },
}])

test('a tool refused a moved task says how to call it where the task went', async () => {
  let said = await resolveReferences(
    {
      noun: 'session',
      verb: 'spawn',
      inputSchema: { properties: { task: { type: 'string', ref: 'task' } } },
    },
    { task: eid },
    g,
  ).then(() => '', (error) => String(error.message))
  equal(said.includes('(home/recipes)'), true)
  equal(
    said.includes(
      `\`yak --host yaks.app --as ada session spawn ${eid} --space home\``,
    ),
    true,
  )
})
