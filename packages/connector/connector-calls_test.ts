import type { Graph } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { type Calling, type CallingHost, callsOf } from './connector-calls.ts'
import type { ConnectorTool } from './connector-roster.ts'

// A call a restart cut off, asked how it ended: the runs it started, and what
// it answered.
let cutOff = async (name: string, args: Record<string, unknown>) => {
  let runs = 0
  let { sugared } = callsOf<Calling>({
    outlast: () => undefined,
  } as unknown as CallingHost<Calling>)
  let tool = sugared({ env: {}, dir: {}, person: 'ada' } as Calling, {
    name,
    title: name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    run: () => Promise.resolve({ text: `run ${++runs}` }),
  } as unknown as ConnectorTool<Calling>)
  let said = await tool.recover?.(
    { entity: { eid: 'c' }, call: { args } },
    {} as Graph,
  )
  return [runs, said?.map((b) => (b.content as { body: string }).body)]
}
await cutOff('feedback', {})

test('a feedback lookup a restart cut off is run again', async () => {
  equal(await cutOff('feedback', { thread: 't' }), [1, ['run 1']])
})

test('feedback a restart cut off while sending is not sent again', async () => {
  equal(await cutOff('feedback', { text: 'broken' }), [0, []])
  equal(await cutOff('feedback', { thread: 't', text: 'more' }), [0, []])
})

test('app_files a restart cut off is run again only when it read', async () => {
  equal(await cutOff('app_files', { path: 'main.ts' }), [1, ['run 1']])
  equal(await cutOff('app_files', { op: 'history' }), [1, ['run 1']])
  equal(await cutOff('app_files', { path: 'a', content: 'b' }), [0, []])
})

// How an Operator that restarted asks the object its call ran in for the
// answer: to say how the run ended, or as the call itself.
let rejoined = async (idempotent: boolean) => {
  let asked: unknown
  let { sugared } = callsOf<Calling>({
    rejoins: () => true,
    outlast: (
      _: unknown,
      __: unknown,
      ___: unknown,
      o: { recover?: boolean },
    ) => {
      asked = !!o.recover
      return Promise.resolve([])
    },
  } as unknown as CallingHost<Calling>)
  let tool = sugared({ env: {}, dir: {}, person: 'ada' } as Calling, {
    name: 'check',
    title: 'check',
    description: 'check',
    inputSchema: { type: 'object', properties: {} },
    idempotent,
    outlasts: { resumable: true },
    run: () => Promise.resolve({ text: 'ran' }),
    recover: () => Promise.resolve({ text: 'recovered' }),
  } as unknown as ConnectorTool<Calling>)
  await tool.recover?.(
    { entity: { eid: 'c' }, call: { args: {} } },
    {} as Graph,
  )
  return asked
}

test('a rejoined call is asked again where repeating it is safe, and only how it ended where it is not', async () => {
  equal([await rejoined(true), await rejoined(false)], [false, true])
})

test('space news on a connector answer is passed to that call’s transcript', async () => {
  let told: string[] = []
  let { answered } = callsOf<Calling>({
    serve: () => Promise.resolve([]),
    ceiling: () => Promise.resolve(''),
    news: () => Promise.resolve('\nA new tool is available.'),
  } as unknown as CallingHost<Calling>)
  let result = await answered(
    {
      env: {},
      dir: { role: () => Promise.resolve('owner') },
      person: 'ada',
      telling: (words, space) =>
        Promise.resolve(void told.push(space.slug + ':' + words.trim())),
    } as Calling,
    { text: 'Done.', space: { slug: 'chores' } } as Parameters<
      typeof answered
    >[1],
  )
  equal(
    (result[0].content as { body: string }).body,
    'Done.\nA new tool is available.',
  )
  equal(told, ['chores:A new tool is available.'])
})
