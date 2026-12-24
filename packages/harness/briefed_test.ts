// A wake with a brief, fired through a composed box graph: its call is made
// once, and a fresh native session is started on the brief with its outcome.
import { compose } from '@yaks/cli/host'
import { type Comp, identityEid } from '@yaks/graph'
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { HARNESS } from '@yaks/session/default'
import { effects } from './effects.ts'
import { at } from './testing.ts'

test('a brief starts one session a firing, given its call outcome, and call_woken leaves the call to it', async () => {
  let config = at()
  let host = await compose(
    { ...config, plugins: [...config.plugins!, '@yaks/wake'] },
    ['graph'],
  )
  let g = host.graph
  let handlers = effects(host)
  let model = identityEid('model', ['gpt-6-astra'])
  let provider = identityEid('provider', ['openai'])
  let fired = '2030-01-01T00:00:00.000Z'
  try {
    await g.apply([
      { entity: { eid: model }, model: { name: 'gpt-6-astra' } },
      { entity: { eid: provider }, provider: { name: 'openai' } },
      { entity: { eid: HARNESS }, using: { provider, model } },
      { entity: { eid: 'plan' }, doc: { title: 'Weekly plan' } },
      {
        entity: { eid: 'w' },
        wake: { at: fired, every: '1d', target: 'plan', brief: 'Check it.' },
        call: { to: toolEid('graph_query'), args: { q: '.doc.title=Weekly' } },
      },
    ], { trusted: true })
    await g.apply([{ entity: { eid: 'w' }, fired: { at: fired } }])
    let owed = (await g.read('.effect.target=w&*'))
      .map((b) => (b.effect as Comp).handler)
    ok(owed.includes('wake_brief'))
    equal(owed.includes('call_woken'), false)
    for (let _ of [1, 2]) {
      await handlers.wake_brief(
        { entity: { eid: 'w' } } as never,
        g,
        {} as never,
        {} as never,
      )
    }
    let runs = await g.read('.occurrence.wake=w&*')
    equal(runs.length, 1)
    ok(runs[0].session && runs[0].native)
    let inputs = await g.read(
      line`.entry.session=${runs[0].entity.eid}&.using&*`,
    )
    equal(inputs.length, 1)
    let body = String((inputs[0].content as Comp).body)
    ok(body.startsWith('Check it.') && body.includes('Call outcome'))
  } finally {
    await host.close()
  }
})
