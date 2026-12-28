// An app's recorded calls, claimed by yak-steps and run by the kernel over the
// store's door.
import type { Bundle } from '@yaks/graph'
import type { Dispatch } from '@yaks/store/door'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { cleanup, equal, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { parseTools } from '@yaks/tools/declared'
import { appStore, storeName } from '../directory.ts'
import { seeded, signedPlatform as platform } from '../testing.ts'
import { ADA, ADA_OWNS } from '../../../packages/identity/testing.ts'
import { bindSteps } from './testing.ts'

let words = {
  $defs: {
    order: {
      tool: true,
      description: 'Place an order',
      worker: '/order',
      input: { item: { type: 'string' } },
    },
    look: {
      tool: true,
      description: 'Look an order up',
      worker: '/look',
      readOnly: true,
      input: { item: { type: 'string' } },
    },
  },
}

let rig = async (
  heard: (effect: string) => void | Promise<never>,
  answer: (path: string) => Promise<Response>,
) => {
  let p = platform()
  cleanup(() => p[Symbol.asyncDispose]())
  let { env } = p
  let rooms = bindSteps(env, heard)
  let { space, app } = await seeded(env, 'private')
  env.DISPATCH = {
    get: () => ({
      fetch: (req: Request) => answer(new URL(req.url).pathname),
    }),
  } as Dispatch
  let store = appStore(env.STORE, space, app, env)
  let sent = await store('/tools', {
    method: 'POST',
    body: JSON.stringify(parseTools(words, [])),
  }, ADA_OWNS)
  equal(sent.status, 200, await sent.text())
  let graph = metaOf(store, KERNEL)
  let read = async (q: string): Promise<Bundle[]> =>
    await graph.query(q as never, { trusted: true, live: true })
  let asked = async (
    tool: string,
    more: Record<string, unknown> = {},
    person = ADA,
  ) => {
    let eid = crypto.randomUUID()
    await graph.apply([{
      entity: { eid },
      call: { to: toolEid(tool), args: { item: 'tea' } },
      ...more,
    }], { ...KERNEL, 'x-yak-person': person })
    return eid
  }
  let turn = async () => {
    await p.object(storeName(space, app)).alarm()
    await p.settled()
    await rooms()
  }
  let ended = (call: string) =>
    until(async () => {
      await turn()
      return (await read(`.result.call=${call}&*`))[0]
    }, { label: 'the call ended', timeout: 20_000 })
  return { read, asked, turn, ended }
}

test('a call whose holder is gone is run once by yak-steps, or ended where it may have run', async () => {
  let heard: string[] = [], paths: string[] = []
  let r = await rig((effect) => void heard.push(effect), (path) => {
    paths.push(path.split('/').pop()!)
    return Promise.resolve(Response.json({ found: true }))
  })
  // Claimed as each is written, by a holder that never answers.
  let left = () => ({ execution: { by: crypto.randomUUID() } })
  let look = await r.asked('look', left())
  let order = await r.asked('order', left())
  await r.ended(look)
  await r.ended(order)
  await r.turn()
  equal(paths, ['look'])
  equal(heard.includes('call_ready'), true)
  let [cut] = await r.read(`.entity.eid=${order}&*`)
  equal(!!cut.interrupted, true)

  // Asked by somebody with no access to the app: refused, and never sent.
  let refused = await r.asked('order', {}, crypto.randomUUID())
  await r.ended(refused)
  let [fault] = await r.read(`.output.source=${refused}&*`)
  equal([!!fault?.refusal, !!fault?.exception], [true, false])
  equal(paths, ['look'])
})

test('a tool still running as the kernel goes silent is not started again', async () => {
  let orders = 0
  let started = Promise.withResolvers<void>()
  let slow = Promise.withResolvers<Response>()
  let silent = false
  let r = await rig((effect) => {
    if (effect != 'call_ready' || silent) return
    silent = true
    return started.promise.then(() => {
      throw new Error('the kernel stopped answering')
    })
  }, () => {
    orders++
    started.resolve()
    return slow.promise
  })
  let order = await r.asked('order')
  await r.ended(order)
  equal(orders, 1)
  let [cut] = await r.read(`.entity.eid=${order}&*`)
  equal(!!cut.interrupted, true)
  // Its late answer changes nothing.
  slow.resolve(Response.json({ placed: true }))
  await r.turn()
  equal((await r.read(`.result.call=${order}&*`)).length, 1)
  equal(orders, 1)
})
