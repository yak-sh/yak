import { test, throws } from '@yaks/testing'
import { runs } from './space-tools.ts'

test('a channel that reaches no servers connects none', async () => {
  let reach = { servers: { reached: false } } as unknown as Parameters<
    typeof runs
  >[1]['reach']
  let call = { entity: { eid: 'c' }, call: { args: {} } }
  await throws(
    () => runs(null, { reach }).mcp_connect(call, null as never),
    'cannot connect personal MCP servers',
  )
})
