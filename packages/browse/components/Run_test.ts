import { equal, test } from '@yaks/testing'
import '../testing.ts'
import { providers, spawnOf } from './Run.tsx'

test('a local task run is native, its model and provider left to the subscriptions', async () => {
  let { session, changes } = await spawnOf({ task: 'task', prompt: 'Fix it' })
  equal(changes.find((c) => c.name == 'using')?.comp, {
    grade: 'strong',
    work: 'code',
  })
  equal(changes.find((c) => c.name == 'claim')?.comp, { session })
  equal(changes.some((c) => c.name == 'native'), true)
})

test('a task run with a selected model keeps that offering', async () => {
  let before = providers.value
  providers.value = [{
    name: 'codex',
    eid: 'provider',
    models: ['sol'],
    eids: { sol: 'model' },
  }]
  try {
    let { changes } = await spawnOf({
      task: 'task',
      provider: 'codex',
      model: 'sol',
      effort: 'high',
    })
    equal(changes.find((c) => c.name == 'using')?.comp, {
      provider: 'provider',
      model: 'model',
      effort: 'high',
    })
  } finally {
    providers.value = before
  }
})
