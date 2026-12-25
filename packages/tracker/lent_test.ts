// The tracker a host lends one caller's view is the only one its tools read,
// whatever source the call or the config names.
import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { valueIn } from '@yaks/tools/value'
import { bound } from './remote.ts'
import { runs } from './tools.ts'

let call = (args: Record<string, unknown>) => ({
  entity: { eid: '$call' },
  call: { args },
})
let graph = {} as Graph

test('the errors report refuses whoever is lent no tracker', async () => {
  let code = await Promise.resolve()
    .then(() => runs().admin_errors(call({}), graph))
    .then(() => 'answered', (e) => e.code)
  equal(code, 'access')
})

for (let args of [{}, { source: 'box' }]) {
  test(`a lent tracker is read through its binding, asked ${JSON.stringify(args)}`, async () => {
    let paths: string[] = []
    let tracker = () =>
      bound({
        fetch: (req) => {
          let { pathname } = new URL(req.url)
          paths.push(pathname)
          return Promise.resolve(Response.json(
            pathname == '/scopes'
              ? { scopes: [] }
              : new URL(req.url).searchParams.has('bug')
              ? { rows: [], occurrences: 0 }
              : [],
          ))
        },
      }, 'secret')
    let { bug_show, bug_list } = runs({}, { tracker })
    equal(
      valueIn(await bug_show(call({ bug: '4fde03f7', ...args }), graph)),
      { source: 'yaks.app', rows: [], occurrences: 0 },
    )
    equal(valueIn(await bug_list(call(args), graph)), {
      source: 'yaks.app',
      rows: [],
    })
    equal(paths.sort(), ['/bugs', '/bugs', '/scopes'])
  })
}
