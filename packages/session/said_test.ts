// What the machine's person said to an assistant elsewhere, handed on through
// `POST /session/said`: kept once as their words, which recall then finds, and
// refused from anyone else.

import { equal, test } from '@yaks/testing'
import type { Actor, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { compose } from '@yaks/cli/host'
import { SAID, saidAs, saidIn } from './said.ts'
import { routes } from './routes.ts'
import { recall } from './recall.ts'

let message = {
  id: 'm1',
  conversation: 'c1',
  client: 'ChatGPT',
  words: 'Connect my bank through Plaid for the ledger',
}

let ada = 'ada', bo = 'bo'

// A machine whose person is Ada, asked by whoever `actor` names, and what it
// answered each body.
let hosted = async (actor: (me: string) => Actor | null) => {
  let yak = await compose({
    db: ':memory:',
    numbers: false,
    person: ada,
    plugins: ['@yaks/kernel', '@yaks/provenance', '@yaks/doc', '@yaks/session'],
  }, ['graph'])
  let graph = yak.graph
  await graph.apply([{ entity: { eid: ada } }, { entity: { eid: bo } }])
  let door = routes({
    graph,
    config: { person: ada },
    who: () => actor(yak.me),
  }).find((r) => r.path == SAID)!
  let send = async (body: unknown) =>
    await door.handle(
      new Request(`http://localhost${SAID}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
  return { graph, send }
}

test('their words are kept once as theirs, in a transcript of that conversation', async () => {
  let { graph, send } = await hosted((me) => ({ by: ada, via: me }))
  equal((await send(message)).status, 200)
  equal((await send(message)).status, 200)
  let kept = await graph.read(line`.entry.session=${saidIn('c1')}&*`)
  equal(kept.map((b) => b.entity.eid), [saidAs(message)])
  equal((kept[0].created as { by: string }).by, ada)
  equal(((await graph.get([saidIn('c1')]))[0].session as Comp).id, 'c1')
})

test('recall finds them among the person’s earlier words', async () => {
  let { graph, send } = await hosted((me) => ({ by: ada, via: me }))
  await send(message)
  let said = await recall({ graph, config: { person: ada } }, null)
    .said('Plaid bank ledger', new Date(Date.now() + 1000).toISOString())
  equal(said.includes(message.words), true)
})

test('nobody else’s words are kept', async () => {
  for (
    let actor of [
      () => ({ by: bo }),
      (me: string) => ({ via: me }),
      () => null,
    ]
  ) {
    let { graph, send } = await hosted(actor)
    equal((await send(message)).status, 403)
    equal(await graph.read(line`.entry.session=${saidIn('c1')}`), [])
  }
})

test('a body that is no message is the caller’s mistake', async () => {
  let { send } = await hosted(() => ({ by: ada }))
  equal((await send({ ...message, words: '' })).status, 400)
})
