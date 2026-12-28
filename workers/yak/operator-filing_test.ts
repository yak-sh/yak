// The Operator names an app it files work on as every other tool does, by its
// address, and the task is kept on the space's project under the app.
import { receive } from '@yaks/operator/operator-receive'
import { drain } from '@yaks/operator/operator-drain'
import { equal, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { declared } from './directory-fixture.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { operating } from './operator-lent.ts'
import { handleChannels } from './channels-host.ts'

test('the Operator files a task on an app by its address', async () => {
  let owner = crypto.randomUUID()
  let { env } = platform('operator-filing')
  let dir = directoryOf(env.STORE)
  let as = { 'x-yak-person': owner, 'x-yak-role': 'owner' }
  let space = await dir.mint(owner, 'home', 'Home', as)
  await dir.apply({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      app: { space, slug: 'recipes', version: 1, access: 'private' },
    }],
  }, as)
  let home = (await dir.at(space))!
  await declared(env, home, (await dir.app(home, 'recipes'))!)
  let store = operatorMemory()
  let operator = operating(
    store,
    env,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: req.items.some((i) => i.kind == 'result')
          ? [{ kind: 'assistant', text: 'Filed.' }]
          : [{
            kind: 'call',
            id: crypto.randomUUID(),
            name: 'task_new',
            args: JSON.stringify({
              title: 'Print recipes',
              project: 'home/recipes',
            }),
          }],
        cost: 0.001,
      })
    ),
  )
  handleChannels(operator, env)
  await receive(
    store,
    { space, person: owner, channel: 'chat' },
    'Remind yourself to print the recipes',
  )
  await drain(store)
  let tasks = await store.g.read('.task&.doc.title="Print recipes"&*')
  equal(
    tasks.map((b) => {
      let { project, domain } = b.filed as Comp
      return { project, domain }
    }),
    [{ project: space, domain: 'recipes' }],
  )
})
