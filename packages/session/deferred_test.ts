// tool_load loads deferred tools by name, takes a name already sent as held,
// and refuses one no tool has with the names nearest it, loading the rest.
import { equal, test, throws } from '@yaks/testing'
import { loading } from './deferred.ts'
import { missing } from './tool-context.ts'
import type { Tool } from './react.ts'

let tool = (name: string, deferred = false): Tool => ({
  name,
  description: `${name}.`,
  parameters: {},
  deferred,
  run: () => name,
})
let load = loading([
  tool('notification_send'),
  tool('mail_send', true),
  tool('search', true),
]).find((t) => t.name == 'tool_load')!
let run = (names: string[]) => load.run({ names })

test('a deferred name loads, and a name already sent is held', async () => {
  equal(
    await run(['mail_send']),
    'Loaded mail_send. Your next turn has their schemas.',
  )
  equal(
    await run(['notification_send']),
    'notification_send you hold already.',
  )
})

test('a name no tool has is refused with the tools sharing a word with it', async () => {
  await throws(
    async () => await run(['text_send']),
    'There is no tool called text_send; nearest: notification_send, mail_send.',
  )
})

test('a guessed name finds the tool whose description says what it does', async () => {
  let tools = loading([
    { ...tool('attachment_read', true), description: 'Read a file sent.' },
    { ...tool('operator_retry', true), description: 'Retry the Operator.' },
    { ...tool('operator_remove', true), description: 'Remove the Operator.' },
    { ...tool('connection_attach', true), description: 'Link a service.' },
  ])
  let refusal = (name: string) =>
    throws(
      async () => await tools.at(-1)!.run({ names: [name] }),
      `There is no tool called ${name}; nearest: attachment_read`,
    )
  await refusal('operator_attachment')
  await refusal('file_read')
})

test('a withheld tool is neither offered nor listed, and loading it says why', async () => {
  let tools = loading([
    tool('search'),
    tool('mail_send', true),
    { ...tool('code_mode'), withheld: 'a break holds its reads' },
  ])
  equal(tools.map((t) => t.name), ['search', 'mail_send', 'tool_load'])
  await throws(
    async () => await tools.at(-1)!.run({ names: ['tasks__code_mode'] }),
    'tasks__code_mode is not held in this turn: a break holds its reads. Load one',
  )
})

test('a call naming one it cannot load loads the rest and names the refused one', async () => {
  equal(
    await run(['mail_send', 'app_list', 'search']),
    'Loaded mail_send, search. Your next turn has their schemas. There is no tool called app_list. Load one by a name tool_load lists.',
  )
})

test("a held tool called behind a server's prefix is refused with the name to call", () => {
  let tools = loading([tool('graph_show'), tool('mail_send', true)])
  equal(
    ['tasks__graph_show', 'mcp__tasks__mail_send'].map((n) =>
      missing(n, tools)
    ),
    [
      'There is no tool called tasks__graph_show. Call graph_show.',
      'There is no tool called mcp__tasks__mail_send. Call mail_send.',
    ],
  )
})
