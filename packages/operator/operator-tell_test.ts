import { equal, test, throws } from '@yaks/testing'
import type { Reply } from '@yaks/mcp/stream'
import { line } from '@yaks/query'
import { operatorMemory } from './testing.ts'
import { agentTell } from './operator-tell.ts'

let ada = '00000000-0000-4000-8000-00000000ada0'

let told = async (live = 0) => {
  let { g } = operatorMemory()
  await g.apply([{ entity: { eid: ada }, person: {} }], { trusted: true })
  let owed: Reply[] = []
  let tool = agentTell(
    g,
    ada,
    (r) => (owed.push(r), Promise.resolve({ live, names: ['Claude'] })),
  )
  return {
    g,
    owed,
    say: async (args: Record<string, unknown>) =>
      String(await tool.run!(args, undefined as never)),
    words: () => g.read(line`.agent_words.person=${ada}&*`),
    memories: () => g.read(line`.memory&*`),
  }
}

test('agent_tell keeps the words once and owes them to the agent', async () => {
  let { owed, say, words, memories } = await told(2)
  let said = await say({ agent: 'Claude', words: 'Blue now', app: 'recipes' })
  equal(said.includes('2 conversation(s)'), true)
  let [row] = await words()
  equal((row.agent_words as { app: string }).app, 'recipes')
  equal((row.content as { body: string }).body, 'Blue now')
  let [memory] = await memories()
  equal((memory.memory as { about: string }).about, 'recipes')
  equal((memory.operator_memory as { person: string }).person, ada)
  equal([owed[0].agent, owed[0].id, owed[0].live], [
    'Claude',
    row.entity.eid,
    true,
  ])
  equal(owed[0].line.includes('Blue now'), true)
})

test('agent_tell without an app saves no memory', async () => {
  let { say, memories } = await told()
  let said = await say({ agent: 'Claud', words: 'Hi' })
  equal(said.includes('did call lately: Claude'), true)
  equal(await memories(), [])
  await throws(() => say({ agent: 'Claude', words: ' ' }))
})
