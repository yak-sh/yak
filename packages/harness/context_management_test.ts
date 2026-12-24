import {
  type Model,
  prefixCacheMark,
  type Reply,
  type Request,
} from '@yaks/model'
import { settle, textOf, transcript } from '@yaks/session'
import { equal, ok, test } from '@yaks/testing'
import { lend, seed } from './agent.ts'
import { begin } from '@yaks/session/begin'
import { here, local } from './local.ts'
import { harness } from './testing.ts'

let answers = (request: Request, text: string): Reply => ({
  id: crypto.randomUUID(),
  model: request.model,
  items: [{ kind: 'assistant', text }],
})

let cold = await harness()
test('a local native conversation keeps the dialogue and leaves answered tool results out of a cold request', async () => {
  let requests: Request[] = []
  let model: Model = Object.assign((request: Request): Promise<Reply> => {
    requests.push(request)
    let reply = answers(request, 'I read the listing.')
    if (requests.length == 1) {
      reply.items = [{ kind: 'call', id: 'list', name: 'list', args: '{}' }]
    }
    return Promise.resolve({
      ...reply,
      cacheExpiresAt: '2026-01-01T00:00:00Z',
    })
  }, {
    mark: (reply: Reply) => ({
      openai: { response_id: reply.id, ...prefixCacheMark(reply) },
    }),
  })
  let a = await local({
    h: cold,
    model,
    name: 'fixture',
    tools: [{
      name: 'list',
      description: 'List the files.',
      parameters: { type: 'object', properties: {} },
      run: () => 'The old listing.',
    }],
  })
  try {
    let session = await a.start('List the files.')
    await a.idle(session)
    await a.send(session, 'What changed?')
    await a.idle(session)
    let first = JSON.stringify(requests[1].items)
    let next = JSON.stringify(requests[2].items)
    ok(first.includes('The old listing.'))
    equal(next.includes('The old listing.'), false)
    for (
      let words of ['List the files.', 'I read the listing.', 'What changed?']
    ) {
      ok(next.includes(words))
    }
    let entries = await a.transcript(session)
    ok(entries.some((b) => b.result && !b.archived))
    equal(entries.some((b) => b.checkpoint), false)
  } finally {
    await a.close()
  }
})

let long = await harness()
test('a local runner prepares the next checkpoint after the reply and drains it before releasing the graph', async () => {
  let release = Promise.withResolvers<void>()
  let model: Model = async (request) => {
    if (request.instructions?.startsWith('Summarize this transcript')) {
      await release.promise
      return answers(request, 'Earlier, they decided on a garden.')
    }
    return {
      ...answers(request, 'I have the garden plan.'),
      usage: { input_tokens: 41_000, output_tokens: 6, total_tokens: 41_006 },
    }
  }
  let { lent } = await here(long, { name: 'fixture', model })
  try {
    let [fixture] = seed({ model: 'fixture' })
    await long.g.apply([fixture], { trusted: true })
    let words = 'Earlier decision. '.repeat(8000)
    let session = await begin(long.g, words, {
      using: { model: fixture.entity.eid },
    })
    await settle(long.g, session, lend(lent))
    let replied = await transcript(long.g, session)
    ok(replied.some((b) => b.output && textOf(b) == 'I have the garden plan.'))
    equal(replied.some((b) => b.checkpoint), false)
    release.resolve()
    await lent.release?.()
    let entries = await transcript(long.g, session)
    equal(entries.find((b) => b.checkpoint)?.content, {
      body: 'Earlier, they decided on a garden.',
    })
    ok(entries.some((b) => textOf(b) == words))
  } finally {
    release.resolve()
    await lent.release?.()
    await long.close()
  }
})
