// The platform admin's tracker reads answer only through the tracker they are
// lent, so a store that composes them shows nobody else a bug.
import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { runs } from './platform-tools.ts'
import { bound } from './remote.ts'

let call = (args: Record<string, unknown>) => ({
  entity: { eid: '$call' },
  call: { args },
})
let graph = {} as Graph

test('each read refuses whoever is lent no tracker', async () => {
  for (let [name, run] of Object.entries(runs({}))) {
    let code = await Promise.resolve(run(call({ bug: '4fde03f7' }), graph))
      .then(() => 'answered', (e) => e.code)
    equal([name, code], [name, 'access'])
  }
})

test('a lent tracker is read through its binding', async () => {
  let paths: string[] = []
  let tracker = () =>
    bound({
      fetch: (req) => {
        paths.push(new URL(req.url).pathname)
        return Promise.resolve(Response.json({ rows: [], occurrences: 0 }))
      },
    }, 'secret')
  let [said] = await runs({}, { tracker }).bug_show(
    call({ bug: '4fde03f7' }),
    graph,
  )
  equal(said.content, { body: '{"rows":[],"occurrences":0}' })
  equal(paths, ['/bugs'])
})
