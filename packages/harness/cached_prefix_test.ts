// A transcript keeps the instructions its newest ask sent while the prefix
// that ask cached lasts in the provider's prompt cache; once it has expired, a
// changed context is sent and the conversation is replayed on it.
import { equal, test } from '@yaks/testing'
import { prefixCacheMark, type Reply, type Request } from '@yaks/model'
import { agent } from './agent.ts'
import { begin } from '@yaks/session/begin'
import { harness } from './testing.ts'

// Two turns, the context changing between them, on a provider whose cache
// lasts `retention` seconds from each request, or that says when it expires.
let turns = async (
  retention?: number,
  expires?: string,
  scoped = false,
) => {
  let h = await harness()
  let asked: Request[] = []
  let said = 'Two apps.'
  let model = Object.assign(
    (req: Request): Promise<Reply> => {
      asked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: 'fake',
        items: [{ kind: 'assistant', text: 'ok' }],
        ...expires ? { cacheExpiresAt: expires } : {},
      })
    },
    {
      mark: (reply: Reply, cache?: { requestedAt: number }) => ({
        openai: {
          response_id: reply.id,
          ...prefixCacheMark(reply, cache && { ...cache, retention }),
        },
      }),
    },
  )
  let a = agent({
    h,
    name: 'fake',
    model,
    instructions: () => Promise.resolve(said),
    ...scoped ? { instructionScope: () => said } : {},
  })
  let session = await begin(h.g, 'hello', { using: { model: a.model } })
  await a.idle(session)
  said = 'Three apps.'
  await a.send(session, 'again')
  await a.idle(session)
  await a.close()
  return asked.map((r) => ({
    told: r.instructions,
    // Each input's words, below whatever the host says of when it came.
    said: r.items.flatMap((i) =>
      i.kind == 'user' ? [i.text.split('\n').at(-1)] : []
    ),
  }))
}

test('while the cached prefix lasts, a changed context waits', async () => {
  equal((await turns(300)).map((r) => r.told), ['Two apps.', 'Two apps.'])
})

test('once the cached prefix has expired, the changed context is the prefix and the conversation is replayed on it', async () => {
  equal((await turns(300, '2026-01-01T00:00:00Z')).at(-1), {
    told: 'Three apps.',
    said: ['hello', 'again'],
  })
})

test('a provider that does not say how long its cache lasts is sent the context as it reads now', async () => {
  equal((await turns()).map((r) => r.told), ['Two apps.', 'Three apps.'])
})

test('a changed host scope refreshes instructions while the provider prefix remains warm', async () => {
  equal((await turns(300, undefined, true)).map((r) => r.told), [
    'Two apps.',
    'Three apps.',
  ])
})

// Two turns, a tool reworded and the skills listed changed between them: what
// each request led with.
let led = async (expires?: string) => {
  let h = await harness()
  let asked: Request[] = []
  let listed = 'Skills: one'
  let look = {
    name: 'look',
    description: 'Look.',
    parameters: { type: 'object' },
    run: () => 'seen',
  }
  let model = Object.assign(
    (req: Request): Promise<Reply> => {
      asked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: 'fake',
        items: [{ kind: 'assistant', text: 'ok' }],
        ...expires ? { cacheExpiresAt: expires } : {},
      })
    },
    {
      mark: (reply: Reply, cache?: { requestedAt: number }) => ({
        openai: {
          response_id: reply.id,
          ...prefixCacheMark(reply, cache && { ...cache, retention: 300 }),
        },
      }),
    },
  )
  let a = agent({
    h,
    name: 'fake',
    model,
    tools: [look],
    requestItems: () =>
      Promise.resolve([{ kind: 'instruction', text: listed }]),
  })
  let session = await begin(h.g, 'hello', { using: { model: a.model } })
  await a.idle(session)
  look.description = 'Look around.'
  listed = 'Skills: one, two'
  await a.send(session, 'again')
  await a.idle(session)
  await a.close()
  return asked.map((r) => [
    r.tools.find((t) => t.name == 'look')?.description,
    r.items.flatMap((i) => i.kind == 'instruction' ? [i.text] : [])[0]
      ?.split('\n').at(-1),
  ])
}

test('while the cached prefix lasts, a reworded tool and a changed listing wait', async () => {
  equal(await led(), [['Look.', 'Skills: one'], ['Look.', 'Skills: one']])
})

test('once it has expired, both are sent as they read now', async () => {
  equal(await led('2026-01-01T00:00:00Z'), [
    ['Look.', 'Skills: one'],
    ['Look around.', 'Skills: one, two'],
  ])
})
