import { clock, equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import type { Host, Meaning } from '@yaks/host'
import { PATH, REWARM, routes } from './routes.ts'
let g = {} as Graph
let door = routes({ graph: g }).find((r) => r.path == '/session/earlier')!
test('earlier words refuse browser-origin requests before reading the graph', async () => {
  let r = await door.handle(
    new Request('http://localhost/session/earlier', {
      method: 'POST',
      headers: { origin: 'https://elsewhere.example' },
      body: '{}',
    }),
  )
  equal(r.status, 403)
})
test('malformed earlier-word input is a caller error, not a graph read', async () => {
  let r = await door.handle(
    new Request('http://localhost/session/earlier', {
      method: 'POST',
      body: 'bad json',
    }),
  )
  equal(r.status, 400)
})
test('a host without a configured person discloses no history', async () => {
  let r = await door.handle(
    new Request('http://localhost/session/earlier', {
      method: 'POST',
      body: JSON.stringify({ words: 'files', before: '2026-01-01T00:00:00Z' }),
    }),
  )
  equal(await r.text(), '')
})

// A prompt hook answered by a host whose person said "keep attachments
// immutable" before, with a memory returned independently of those words.
let said = {
  entity: { eid: 'old' },
  entry: { session: 's' },
  content: { body: 'keep attachments immutable' },
  created: { by: 'ada', at: '2026-01-01T00:00:00Z' },
}
let memory = {
  entity: { eid: 'kept' },
  memory: {},
  doc: { title: 'Keep attachments in files' },
  created: { at: '2026-01-01T00:00:00Z' },
}
let hits = (entity: string) =>
  Promise.resolve([{ entity, similarity: .9, excerpt: '' }])
let prompted = (
  rank: ReturnType<Meaning> = hits('old'),
  prompt = 'immutable attachments',
) => {
  let time = clock(Date.parse('2026-03-01T00:00:00Z'))
  let errors: { name: string; door: unknown }[] = []
  let report: Host['report'] = (e, context) => {
    errors.push({ name: (e as Error).name, door: context?.tags?.door })
  }
  let graph = {
    vocab: {
      comp: (name: string) =>
        name == 'memory' || name == 'entry' ? {} : undefined,
      all: [],
      kindOf: () => 'entry',
    },
    address: (ids: string[]) =>
      Promise.resolve(new Map(ids.map((i) => [i, i]))),
    get: (ids: string[]) =>
      Promise.resolve(
        ids[0] == 'ada'
          ? [{ entity: { eid: 'ada' }, doc: { title: 'Ada' } }]
          : ids[0] == 'kept'
          ? [memory]
          : [said],
      ),
    read: () => Promise.resolve([]),
  } as unknown as Graph
  let hook = routes({
    graph,
    config: { person: 'ada' },
    clock: time,
    report,
    meaning: (_, { within } = {}) =>
      within?.includes('.memory') ? hits('kept') : rank,
  }, { wait: 20 }).find((r) => r.path == PATH)!
  let response = Promise.resolve(hook.handle(
    new Request(`http://localhost${PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        prompt,
      }),
    }),
  )).then(async (r) =>
    (await r.json()).hookSpecificOutput?.additionalContext ?? ''
  )
  return { response, time, errors }
}
test("a prompt's context carries its person's earlier words on the subject", async () => {
  let { response, errors, time } = prompted()
  equal((await response).includes('"keep attachments immutable"'), true)
  await time.advance(20)
  equal(errors, [])
})
test('a prompt reports its deadline while keeping memories completed in time', async () => {
  let late = Promise.withResolvers<Awaited<ReturnType<Meaning>>>()
  let { response, time, errors } = prompted(late.promise)
  await time.advance(20)
  let answered = await response
  equal(answered.includes('Keep attachments in files'), true)
  equal(answered.includes('Earlier words'), false)
  equal(errors, [{ name: 'TimeoutError', door: PATH }])
  late.reject(new Error('ranking failed'))
  await time.advance(0)
  equal(errors, [
    { name: 'TimeoutError', door: PATH },
    { name: 'Error', door: PATH },
  ])
})
test("a background task's notification is nobody's words and recalls nothing", async () => {
  let notice = '<task-notification>\nimmutable attachments</task-notification>'
  equal(await prompted(hits('old'), notice).response, '')
})

test('a web with no prompt for a while recalls once more, until it stops', async () => {
  let time = clock(Date.parse('2026-03-01T00:00:00Z'))
  let asked = 0
  let stopping = new AbortController()
  let graph = {
    vocab: { comp: (name: string) => name == 'entry' ? {} : undefined },
    address: (ids: string[]) =>
      Promise.resolve(new Map(ids.map((i) => [i, i]))),
    get: () => Promise.resolve([]),
    read: () => Promise.resolve([]),
  } as unknown as Graph
  let hook = routes({
    graph,
    config: { person: 'ada' },
    clock: time,
    stopping: stopping.signal,
    early: (make) => void make(),
    meaning: () => (asked++, Promise.resolve([])),
  }).find((r) => r.path == PATH)!
  await time.advance(0)
  equal(asked, 1)
  await time.advance(REWARM - 1)
  equal(asked, 1)
  await time.advance(1)
  await time.advance(0)
  equal(asked, 2)
  // A prompt is a recall: the next warming waits REWARM from it.
  await time.advance(REWARM / 2)
  await hook.handle(
    new Request(`http://localhost${PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        prompt: 'immutable attachments again',
      }),
    }),
  )
  equal(asked, 3)
  await time.advance(REWARM - 1)
  equal(asked, 3)
  await time.advance(1)
  await time.advance(0)
  equal(asked, 4)
  // A prompt that recalls nothing reads nothing: the warming keeps its time.
  await time.advance(REWARM - 1)
  await hook.handle(
    new Request(`http://localhost${PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        prompt: '<task-notification>done</task-notification>',
      }),
    }),
  )
  equal(asked, 4)
  await time.advance(1)
  await time.advance(0)
  equal(asked, 5)
  stopping.abort()
  equal(time.pending(), 0)
})
