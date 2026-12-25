import { equal, test, throws } from '@yaks/testing'
import { platformListing } from './command-tools.ts'

let tools = [{
  name: 'app_transfer',
  title: 'Move an app',
  inputSchema: {
    type: 'object',
    properties: { app: { type: 'string' }, to: { type: 'string' } },
    required: ['app'],
  },
}] as unknown as Parameters<typeof platformListing>[0]

platformListing(tools, 'app_transfer')

test("commands lists the platform's tools and says what one takes", async () => {
  equal(
    platformListing(tools, '').text?.includes('app_transfer: Move an app'),
    true,
  )
  let one = platformListing(tools, 'app_transfer').text ?? ''
  equal(['app_transfer(', 'to?: string'].map((s) => one.includes(s)), [
    true,
    true,
  ])
  await throws(
    () => platformListing(tools, 'no_such_tool'),
    'no tool no_such_tool',
  )
})
