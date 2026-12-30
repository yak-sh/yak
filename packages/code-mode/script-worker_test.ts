// A script's nested calls run in the request that made its bridge, though
// workerd delivers each over RPC with no AsyncLocalStorage of its own.
import { AsyncLocalStorage } from 'node:async_hooks'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Result } from '@yaks/code-mode'
import { ambient, type Tally, tallying } from '@yaks/workerd/hops'
import { bridging } from './script-worker.ts'

// Where an RPC call is delivered: outside every request.
let rpc = AsyncLocalStorage.snapshot()

test('a nested call counts on the tally of the request that made the bridge', async () => {
  let tally: Tally = new Map()
  let seen = () =>
    Promise.resolve({
      content: [{ type: 'text' as const, text: String(ambient() == tally) }],
    })
  let target = tallying(
    tally,
    () =>
      bridging(Object)({
        call: seen,
        read: seen,
        file: seen,
        mount: (app) =>
          Promise.resolve([{ app, path: String(ambient() == tally) }]),
        prepare: (work) => work(),
      }),
  )
  assertEquals(
    await Promise.all([
      rpc(() => target.call('yaks', 'graph_query', '{}')),
      rpc(() => target.read('r')),
      rpc(() => target.file('app', '{}')),
    ]).then((all) => all.map((r) => (r as Result).content[0].text)),
    ['true', 'true', 'true'],
  )
  assertEquals(await rpc(() => target.mount('app', ['a'])), [{
    app: 'app',
    path: 'true',
  }])
})
