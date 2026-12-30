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
