import { equal, test, throws } from '@yaks/testing'
import { platformListing, runs } from './command-tools.ts'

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

test("`command` marks a source's words heard, as the source did", async () => {
  let asked: unknown[] = []
  let commands = {
    source: (at: string) => (name: string, args: unknown) => {
      asked.push([at, name, args])
      return Promise.resolve({ text: 'Saved.', heard: true as const })
    },
    workedIn: () => {},
  }
  let { command } = runs(null, {
    reach: { commands: commands as never },
  })
  let [answer] = await command({
    entity: { eid: crypto.randomUUID() },
    call: { args: { app: 'mcp:books', name: 'save', args: { n: 1 } } },
  }, null as never) as Record<string, unknown>[]
  equal(asked, [['mcp:books', 'save', { n: 1 }]])
  equal([answer.content, answer.heard], [{ body: 'Saved.' }, {}])
})
