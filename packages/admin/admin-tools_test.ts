// The platform admin's reads answer only through the directory they are lent,
// so a store that composes them shows nobody else a space's budget or fee.
import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { runs } from './admin-tools.ts'

test('each read refuses whoever is lent no directory', async () => {
  for (let [name, run] of Object.entries(runs({}))) {
    let call = { entity: { eid: '$call' }, call: { args: { space: 'ada' } } }
    let code = await Promise.resolve(run(call, {} as Graph))
      .then(() => 'answered', (e) => e.code)
    equal([name, code], [name, 'access'])
  }
})
