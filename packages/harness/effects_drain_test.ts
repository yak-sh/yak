// A draining native worker keeps its provider alive for a request already
// admitted, including a fresh connection after a reset. No request leaves here.
import { type Comp, identityEid } from '@yaks/graph'
import { equal, test, tick } from '@yaks/testing'
import { effects } from './effects.ts'
import { seed } from './agent.ts'
import { memoryHost } from './memory_host.ts'
import { HARNESS } from '@yaks/session/default'

let observed = await (async () => {
  let host = memoryHost({ named: ['@yaks/openai'] })
  let started = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let fetched = 0, closed = 0
  let fake: typeof fetch = async (url) => {
    if (String(url).endsWith('/models')) {
      return Response.json({ data: [{ id: 'drain-model' }] })
    }
    // The model's documentation page, read for its limits: no model request.
    if (String(url).endsWith('/docs/models/drain-model.md')) {
      return new Response('Missing', { status: 404 })
    }
    fetched++
    if (fetched == 1) {
      started.resolve()
      await release.promise
      throw new TypeError('reset while draining')
    }
    return new Response(
      [
        {
          type: 'response.output_item.done',
          item: {
            type: 'message',
            content: [{ type: 'output_text', text: 'finished' }],
          },
        },
        {
          type: 'response.completed',
          response: { id: 'reply', model: 'drain-model', status: 'completed' },
        },
      ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    )
  }
  host.fx.handle(effects(host, {
    env: (name) => name == 'OPENAI_API_KEY' ? 'fixture-key' : undefined,
    http: {
      fetch: fake,
      client: () => ({
        close: () => {
          closed++
        },
      }),
    },
  }))
  let model = identityEid('model', ['drain-model'])
  let work: ReturnType<typeof host.fx.work> | undefined
  let ended = false
  try {
    await host.graph.apply([
      ...seed({ provider: 'openai', model: 'drain-model' }),
      {
        entity: { eid: HARNESS },
        using: { provider: identityEid('provider', ['openai']), model },
      },
      {
        entity: { eid: model },
        // Leave room for the tool roster so this request exercises retry.
        model: { name: 'drain-model', context: 100_000 },
      },
      { entity: { eid: 'session' }, session: {} },
      {
        entity: { eid: 'input' },
        entry: { session: 'session' },
        using: { model },
        content: { body: 'finish the admitted request' },
      },
    ], { trusted: true })
    work = host.fx.work(host.graph, host.stopping)
    await started.promise
    // Told to stop, the worker still holds the connection its request is on.
    let closing = host.close()
    await tick()
    let before = closed
    release.resolve()
    await closing
    ended = true
    await work
    let rows = await host.graph.read('.entry.session=session .output *')
    let output = rows.map((row) => (row.content as Comp)?.body).join('')
    return { before, closed, fetched, output }
  } finally {
    release.resolve()
    await work
    if (!ended) await host.close()
  }
})()

test('native worker drain retains a held model request through transport retry', () => {
  equal(observed, { before: 0, closed: 2, fetched: 2, output: 'finished' })
})
