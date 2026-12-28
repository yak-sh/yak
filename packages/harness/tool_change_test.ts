// While a provider still caches a session's prefix, its tool list is sent as it
// was: a change is told at the end of the conversation, and a tool told that
// way is called through `tool_call`.
import { equal, ok, test } from '@yaks/testing'
import {
  type Item,
  prefixCacheMark,
  type Reply,
  type Request,
} from '@yaks/model'
import { begin } from '@yaks/session/begin'
import { agent } from './agent.ts'
import { memory } from './memory.ts'

let tool = (name: string, description = name) => ({
  name,
  description,
  parameters: { type: 'object', properties: { to: { type: 'string' } } },
  run: (args: Record<string, unknown>) => `${name} ran for ${args.to}`,
})

let calls = (name: string, args: object): Item[] => [
  { kind: 'call', id: 'c1', name, args: JSON.stringify(args) },
]

// A turn holding `before`, then one holding `after` that opens with `call`:
// every request they made.
let changed = async (
  before: ReturnType<typeof tool>[],
  after: ReturnType<typeof tool>[],
  call?: Item[],
  expires?: string,
) => {
  let h = memory()
  let asked: Request[] = []
  let held = before
  let model = Object.assign(
    (req: Request): Promise<Reply> => {
      asked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: 'fake',
        items: asked.length == 2 && call
          ? call
          : [{ kind: 'assistant', text: 'ok' }],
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
    instructions: 'Two apps.',
    remote: () => Promise.resolve(held),
  })
  let session = await begin(h.g, 'hello', { using: { model: a.model } })
  await a.idle(session)
  held = after
  await a.send(session, 'again')
  await a.idle(session)
  await a.close()
  return asked
}

let words = (req: Request) =>
  req.items.map((i) => 'text' in i ? i.text : '').join('\n')
let answers = (req: Request) =>
  req.items.flatMap((i) => i.kind == 'result' ? [i.output] : []).join('\n')

let removed = await changed(
  [tool('look'), tool('spend')],
  [tool('look')],
  calls('spend', { to: 'ada' }),
)

test('a removed tool stays in the warm list, is told as gone, and refuses a call', () => {
  let [before, after, last] = removed
  equal(JSON.stringify(after.tools), JSON.stringify(before.tools))
  equal(after.items.slice(0, before.items.length), before.items)
  ok(
    words(after).includes(
      'No longer yours; a call to one is refused:\n- spend',
    ),
  )
  ok(answers(last).includes('spend is no longer one of your tools'))
  ok(!answers(last).includes('spend ran'))
})

let added = await changed(
  [tool('look')],
  [tool('look'), tool('mail')],
  calls('tool_call', { name: 'mail', args: { to: 'ada' } }),
)

test('a tool given mid-session is told with its schema and called by name', () => {
  let [before, after, last] = added
  equal(JSON.stringify(after.tools), JSON.stringify(before.tools))
  ok(words(after).includes('"name":"mail","description":"mail","parameters"'))
  ok(answers(last).includes('mail ran for ada'))
})

test('a call made by name is sent again as the model wrote it, and the change is told once', () => {
  let last = added[2]
  let made = last.items.find((i) => i.kind == 'call')
  equal(made && 'name' in made && made.name, 'tool_call')
  equal(made && 'args' in made && JSON.parse(made.args), {
    name: 'mail',
    args: { to: 'ada' },
  })
  equal(words(last).split('Your tools changed.').length, 2)
})

let guessed = await changed(
  [tool('look')],
  [tool('look')],
  calls('tool_call', { name: 'tool_load', args: { names: ['mail'] } }),
)

test('a session with no tool_load is told its tools are all it has', () => {
  let said = answers(guessed[2])
  ok(said.includes('There is no tool called tool_load'))
  ok(said.includes('The tools you were given are all this session has.'))
  ok(!said.includes('Load one by a name'))
})

let reworded = await changed([tool('look')], [tool('look', 'Look around.')])

test('a reworded tool is told as it now reads', () => {
  let [before, after] = reworded
  equal(JSON.stringify(after.tools), JSON.stringify(before.tools))
  ok(words(after).includes('"description":"Look around."'))
})

let cold = await changed(
  [tool('look')],
  [tool('look'), tool('mail')],
  undefined,
  '2026-01-01T00:00:00Z',
)

test('once the cache has expired the list is sent as it reads now, with nothing told', () => {
  let after = cold[1]
  ok(after.tools.some((t) => t.name == 'mail'))
  ok(!words(after).includes('Your tools changed.'))
})
