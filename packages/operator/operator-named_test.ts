// The names the Operator's work runs under, and what a tab's say starts.
import { equal, test } from '@yaks/testing'
import { named, tabStarts, toolsNamed } from './operator-named.ts'

test('a handler runs under its own name, and keeps what it declares', async () => {
  let running: string[] = [], during: string[] = []
  let handlers = named(
    {
      session_run: Object.assign(() => void during.push(...running), {
        lease: 5,
      }),
    },
    async (name, work) => {
      running.push(name)
      try {
        return await work()
      } finally {
        running.pop()
      }
    },
  )
  await (handlers.session_run as () => Promise<void>)()
  equal([during, running, (handlers.session_run as { lease?: number }).lease], [
    ['session_run'],
    [],
    5,
  ])
})

test('a tool runs under its own name, and keeps its declaration', async () => {
  let ran: string[] = []
  let tool = {
    name: 'graph_query',
    description: 'Query.',
    parameters: {},
    run: (args: Record<string, unknown>) => String(args.q),
  }
  let [one] = toolsNamed([tool], (name, work) => {
    ran.push(name)
    return work()
  })
  equal(await one.run({ q: '.task' }), '.task')
  equal(ran, ['tool graph_query'])
  equal(JSON.stringify(one), JSON.stringify(tool))
  equal(toolsNamed([tool])[0], tool)
})

test('a focused tab warms the Operator and its say is kept as whereabouts', () => {
  let say = (focused: boolean, warm: boolean, working = false) =>
    tabStarts({ tab: { visible: true, focused }, warm }, working)
  equal([
    say(true, false, true),
    say(false, false),
    say(true, true),
    say(true, true, true),
  ], [
    { warm: true, present: true },
    { warm: false, present: true },
    { warm: true, present: false },
    { warm: false, present: false },
  ])
})
