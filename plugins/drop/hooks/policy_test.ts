import { equal, test } from '@yaks/testing'
import { due, kept, labelled, named, spoken, stands, tagged } from './policy.js'

let use = (id: string) => ({ tool_use_id: id })
type Said = {
  text: string
  toolUses: { tool_use_id: string }[]
  toolResults?: { tool_use_id: string }[]
  handle?: string
}
let said = (text: string, uses: string[] = [], results?: string[]): Said => ({
  text,
  toolUses: uses.map(use),
  ...(results ? { toolResults: results.map(use) } : {}),
  handle: text || uses.join() || results?.join(),
})
let talk = [
  said('Jeff: look into it'),
  said('', ['t1']),
  said('', [], ['t1']),
  said('Looking.', ['t2']),
  said('', [], ['t2']),
  said('It is fixed.'),
]

test('an archived call leaves with its result; words stay, a mixed message without the call', () => {
  equal(kept(talk, { calls: new Set(['t1', 't2']) }), [
    talk[0],
    { text: 'Looking.', toolUses: [] },
    talk[5],
  ])
})

test('nothing archived that the session holds leaves the very list', () => {
  equal(kept(talk, { calls: new Set(['t9']) }) === talk, true)
})

test('a cache is due a minute after it expired, once per expiry', () => {
  let cache = { isWarm: false, expiresAt: 1_000 }
  equal(due(cache, 60_999, undefined), false)
  equal(due(cache, 61_000, undefined), true)
  equal(due(cache, 61_000, 1_000), false)
  equal(due({ ...cache, isWarm: true }, 61_000, undefined), false)
  equal(due({ isWarm: false }, 61_000, undefined), false)
})

test('what is left stands in place of a summary within half the window', () => {
  let all = ['x'.repeat(100), 'y'.repeat(100)], half = all.slice(0, 1)
  equal(stands(all, half, { tokens: 150_000, window: 200_000 }), true)
  equal(stands(all, all, { tokens: 150_000, window: 200_000 }), false)
  equal(stands(all, half, { window: 200_000 }), false)
})

let CONTINUED = 'This session is being continued from a previous conversation.'
let long = [
  said(CONTINUED),
  said('Jeff: look into it'),
  said('', ['toolu_01aaaaaa']),
  said('', [], ['toolu_01aaaaaa']),
  said(''),
  said('Found it.', ['toolu_01bbbbbb']),
  said('', [], ['toolu_01bbbbbb']),
  said('It is fixed.'),
  said('Jeff: and now?'),
]
// What is left once a summarize call with `input` and the `calls` yak
// archived leave: each message as its words, else its calls' ids.
let summed = (input: Record<string, string>, calls: string[] = []) =>
  kept<Said>([...long, {
    text: '',
    toolUses: [
      { tool_use_id: 'toolu_01ssssss', input } as { tool_use_id: string },
    ],
  }], { calls: new Set(calls), summaries: new Set(['toolu_01ssssss']) })
    .map((m) =>
      m.text ||
      [...m.toolUses, ...m.toolResults ?? []].map((u) => u.tool_use_id).join()
    )

test('a call is labelled by the end of its id, and named by that or its id', () => {
  equal(labelled('toolu_01aaaaaa'), '(call aaaaaa)')
  equal(named({ ids: ['aaaaaa', 'toolu_01bbbbbb', 'l9'], n: 2 }, long), {
    ids: ['toolu_01aaaaaa', 'toolu_01bbbbbb', 'l9'],
    n: 2,
  })
  equal(spoken('Dropping toolu_01aaaaaa.', long), 'Dropping aaaaaa.')
})

test('a summary takes the words from its call through the newest result, and the calls yak archived', () => {
  equal(summed({ from: 'bbbbbb', summary: 's' }, ['toolu_01bbbbbb']), [
    CONTINUED,
    'Jeff: look into it',
    'toolu_01aaaaaa',
    'toolu_01aaaaaa',
    '',
    'It is fixed.',
    'Jeff: and now?',
    'toolu_01ssssss',
  ])
})

test('without a start, a summary starts after Claude’s own and takes its thinking; a call yak kept stays', () => {
  equal(summed({ through: 'bbbbbb', summary: 's' }), [
    CONTINUED,
    'toolu_01aaaaaa',
    'toolu_01aaaaaa',
    'toolu_01bbbbbb',
    'toolu_01bbbbbb',
    'It is fixed.',
    'Jeff: and now?',
    'toolu_01ssssss',
  ])
})

test('a summary whose end is gone already leaves every word', () => {
  equal(summed({ from: 'zzzzzz', summary: 's' }).length, long.length + 1)
})

test('a result ends with its call’s label, but one naming tools holds nothing else', () => {
  let label = { type: 'text', text: '\n(call aaaaaa)' }
  let result = (
    content?: string | { type: string; [k: string]: string }[],
  ) => ({
    type: 'tool_result',
    tool_use_id: 'toolu_01aaaaaa',
    content,
  })
  equal(tagged(result('ok')).content, [{ type: 'text', text: 'ok' }, label])
  equal(tagged(result(undefined)).content, [label])
  let tools = result([{ type: 'tool_reference', tool_name: 'SendMessage' }])
  equal(tagged(tools) === tools, true)
  let text = { type: 'text', text: 'hi' }
  equal(tagged(text) === text, true)
})
