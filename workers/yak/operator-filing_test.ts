// The Operator names an app it files work on as every other tool does, by its
// address, and the work is kept on the space's project under the app.
import { receive } from '@yaks/operator/operator-receive'
import { drain } from '@yaks/operator/operator-drain'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { declared } from './testing.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { operating } from './operator-lent.ts'
import { handleChannels } from './channels-host.ts'

test('the Operator files a task and a decision it made on an app by its address', async () => {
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
          }, {
            kind: 'call',
            id: crypto.randomUUID(),
            name: 'decision_record',
            args: JSON.stringify({
              question: 'How do recipes print?',
              choices: [
                { label: 'Cards', description: 'One recipe to a card' },
                { label: 'Pages', description: 'One recipe to a page' },
              ],
              chose: 'Cards',
              why: 'A card fits the recipe box',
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
  for (let title of ['Print recipes', 'How do recipes print?']) {
    let rows = await store.g.read(line`.task&.doc.title=${title}&*`)
    equal(
      rows.map((b) => {
        let { project, domain } = b.filed as Comp
        return { project, domain }
      }),
      [{ project: space, domain: 'recipes' }],
    )
  }
})
