// An app's repair task follows whether the app has an unresolved error.
import type { Comp } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { repairStands } from './operator-repairs.ts'
import { breakTask } from './task-rows.ts'
import { operatorMemory } from './testing.ts'

let { g } = operatorMemory()
let app = crypto.randomUUID(), never = crypto.randomUUID()
let task = breakTask(app)
await g.apply([{ entity: { eid: task }, task: {}, doc: { title: 'Fix it' } }], {
  trusted: true,
})
let status = async () =>
  ((await g.get([task], ['task']))[0].task as Comp).status

test('a repair task is done with no unresolved error, and open again with one', async () => {
  let seen = []
  for (let open of [true, false, false, true]) {
    await repairStands(g, app, open)
    seen.push(await status())
  }
  equal(seen, ['open', 'done', 'done', 'open'])
})

test('an app never repaired gets no task', async () => {
  await repairStands(g, never, false)
  await repairStands(g, never, true)
  equal((await g.get([breakTask(never)])).filter((b) => b?.task), [])
})
