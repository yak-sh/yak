// A brief's session run to its end on a host in memory, with a scripted
// provider: `wake_list` says how each run ended, and a knock says one failed.
import { type Comp, identityEid } from '@yaks/graph'
import { HARNESS } from '@yaks/session/default'
import { equal, ok, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { effects } from './effects.ts'
import { seed } from './agent.ts'
import { loadTools } from '@yaks/graph/tools'
import { wakes } from '@yaks/wake'
import { runs as wakeRuns } from '@yaks/wake/tools'
import { wakeDoc } from '@yaks/wake/vocab'
import { memoryHost } from './memory_host.ts'

let fired = '2030-01-01T00:00:00.000Z'

let answered = (text: string) =>
  new Response(
    [
      {
        type: 'response.output_item.done',
        item: { type: 'message', content: [{ type: 'output_text', text }] },
      },
      {
        type: 'response.completed',
        response: { id: 'reply', model: 'brief-model', status: 'completed' },
      },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  )

// The provider refuses the brief that says so, and answers every other.
let provider: typeof fetch = async (url, init) => {
  if (String(url).endsWith('/models')) {
    return Response.json({ data: [{ id: 'brief-model' }] })
  }
  if (String(url).includes('/docs/models/')) {
    return new Response('Missing', { status: 404 })
  }
  let asked = await new Response(init?.body).text()
  return asked.includes('Refuse this brief')
    ? Response.json({ error: { message: 'no such brief' } }, { status: 400 })
    : answered('Checked.')
}

let { runs, knocks } = await (async () => {
  let host = memoryHost({
    named: ['@yaks/openai'],
    docs: [wakeDoc],
    plugins: () => [wakes()],
    tools: (host) => [
      ...loadTools(wakeDoc, wakeRuns(host)),
      {
        name: 'broken',
        description: 'Fail.',
        run: () => {
          throw new Error('weekly import broke')
        },
      },
    ],
  })
  let g = host.graph
  host.fx.handle(effects(host, {
    env: (name) => name == 'OPENAI_API_KEY' ? 'fixture-key' : undefined,
    http: { fetch: provider, client: () => ({ close: () => {} }) },
  }))
  let model = identityEid('model', ['brief-model'])
  let wake = (eid: string, brief: string, call?: Comp) => ({
    entity: { eid },
    wake: { at: '2031-01-01T00:00:00.000Z', every: '1d', target: 'me', brief },
    ...call ? { call } : {},
  })
  try {
    await g.apply([
      ...seed({ provider: 'openai', model: 'brief-model' }),
      {
        entity: { eid: HARNESS },
        using: { provider: identityEid('provider', ['openai']), model },
      },
      {
        entity: { eid: model },
        model: { name: 'brief-model', context: 100_000 },
      },
      { entity: { eid: 'me' }, session: {} },
      wake('good', 'Check it.'),
      wake('refused', 'Refuse this brief.'),
      wake('broken', 'Check the call.', { to: toolEid('broken'), args: {} }),
    ], { trusted: true })
    await g.apply(
      ['good', 'refused', 'broken'].map((eid) => ({
        entity: { eid },
        fired: { at: fired },
      })),
      { trusted: true },
    )
    await host.fx.work(g)
    await host.fx.idle()
    await host.runner.ensure()
    let listed = await host.runner.call({
      entity: { eid: crypto.randomUUID() },
      call: { to: toolEid('wake_list'), args: {} },
      $actor: { via: 'me' },
    })
    let knocks = await g.read('.knock ?doc')
    let runs = new Map(
      listed.filter((b) => b.occurrence).map((b) => [
        String((b.occurrence as Comp).wake),
        b,
      ]),
    )
    return { runs, knocks }
  } finally {
    await host.close()
  }
})()

test('wake_list says a brief its session finished completed', () => {
  ok(runs.get('good')?.completed)
  equal(runs.get('good')?.failed, undefined)
})

test('wake_list says a brief its session could not finish failed, and why', () => {
  let failed = runs.get('refused')?.failed as Comp | undefined
  ok(String(failed?.reason).includes('no such brief'))
})

test('only the brief its session could not finish knocks whom its wake reaches', () => {
  equal(knocks.map((b) => (b.knock as Comp).target), ['me'])
  ok(String((knocks[0].doc as Comp).body).includes('no such brief'))
})

test('a run whose call failed is failed, though its session finished', () => {
  ok(runs.get('broken')?.failed)
  equal(runs.get('broken')?.completed, undefined)
})
