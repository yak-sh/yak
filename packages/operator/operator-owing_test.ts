// A run spawned in a space whose Operator is asleep: the spawn's write owes its
// first step before the Operator that takes it is made.
import { identityEid } from '@yaks/graph/identity'
import { seed } from '@yaks/session/seed'
import { equal, test } from '@yaks/testing'
import { owing } from './operator-owing.ts'
import { working } from './operator-work.ts'
import { operatorMemory } from './testing.ts'

let person = crypto.randomUUID(), task = crypto.randomUUID()
let store = operatorMemory()
await store.g.apply([
  { entity: { eid: person }, person: {} },
  { entity: { eid: task }, task: {}, doc: { title: 'Tune the organ' } },
  ...seed({ provider: 'openai', model: 'gpt-6-luna' }),
  {
    entity: { eid: identityEid('provider', ['openai']) },
    provider: { transport: 'http' },
  },
], { trusted: true })
let stepped: string[] = []
owing(store.fx, () => {
  // Stands for the Operator, whose own handler replaces the stand-in.
  store.fx.handle({
    session_run: (e) => void stepped.push(e.entity.eid),
  })
  return Promise.resolve()
})

test('a spawn on a sleeping space owes its run a first step', async () => {
  await working(store, { person, member: true }, 'session_spawn', {
    task,
    provider: 'openai',
    model: 'gpt-6-luna',
  })
  await store.fx.work(store.g)
  let inputs = await store.g.read('.entry&.using')
  equal(stepped, inputs.map((b) => b.entity.eid))
})
