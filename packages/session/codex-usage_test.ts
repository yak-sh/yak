import * as io from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { assertEquals } from '@std/assert'
import { identityEid } from '@yaks/graph'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { codexRequests } from './codex-usage.ts'
import { codexRolloutReader } from './readers.ts'
import { receiptOf } from './reach.ts'
import { locked, store } from './testing.ts'

let at = (sec: number) =>
  `2026-12-15T16:21:${String(sec).padStart(2, '0')}.000Z`
let used = (input: number, cached: number, output: number) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  output_tokens: output,
  total_tokens: input + output,
})
let record = (sec: number, turn: string, id: string, input: number) => ({
  type: 'token_usage_record',
  timestamp: at(sec),
  payload: {
    turn_id: turn,
    response_id: id,
    model: 'gpt-6.3-astra',
    usage: used(input, input - 2, 1),
    turn_token_usage: used(90, 80, 5),
    thread_token_usage: used(800, 700, 50),
  },
})
let count = (sec: number, total: number) => ({
  type: 'event_msg',
  timestamp: at(sec),
  payload: {
    type: 'token_count',
    info: {
      total_token_usage: used(total, 0, 2),
      last_token_usage: used(10, 7, 1),
    },
  },
})

test('Codex rollout counts responses, not their mirrored total or rate samples', () => {
  let read = codexRolloutReader()
  assertEquals(read(record(1, 't1', 'a', 10)).entries[0].usage, {
    input_tokens: 10,
    cached_tokens: 8,
    output_tokens: 1,
    total_tokens: 11,
  })
  assertEquals(read(count(2, 100)).entries, [])
  assertEquals(read(count(3, 100)).entries, [])
})

test('older Codex rollouts count each changed total using only last-call counts', () => {
  let read = codexRolloutReader()
  assertEquals(
    [count(1, 50), count(2, 50), count(3, 60)].flatMap((e) =>
      read(e).entries.map((c) => c.usage.input_tokens)
    ),
    [10, 10],
  )
})

let g = locked(store())
await g.apply([
  { entity: { eid: 's' }, session: { id: 'thread' } },
  { entity: { eid: 'q' }, entry: { session: 's' }, content: { body: 'go' } },
  {
    entity: { eid: 'end' },
    entry: { session: 's' },
    stop: {},
    ask: { through: 'q' },
  },
])
let path = `${memory()}/log.jsonl`
io.writeTextFileSync(
  path,
  [
    record(1, 't1', 'first', 30),
    record(2, 't2', 'second', 20),
    count(3, 100),
    record(4, 't2', 'third', 40),
  ].map((e) => JSON.stringify(e)).join('\n'),
)

test('read a resumed Codex attempt without rebilling earlier calls or hiding the stop', async () => {
  try {
    let read = () =>
      codexRequests(g, 's', path, {
        since: at(2),
        ask: ({ turn }) => turn == 't2' ? { through: 'q' } : undefined,
      })
    assertEquals(await read(), 2)
    assertEquals(await read(), 2)
    assertEquals(
      (await g.rows(
        line`.entry.session=s .ask .usage .order=entry.seq .fields=usage.input_tokens,ask.through,ask.to`,
      )).map(({ eid: _, ...b }) => b),
      [20, 40].map((n) => ({
        'usage.input_tokens': n,
        'ask.through': 'q',
        'ask.to': identityEid('model', ['gpt-6.3-astra']),
      })),
    )
    assertEquals((await receiptOf(g, 's', 'q'))?.entity.eid, 'end')
  } finally {
    io.removeSync(path)
  }
})
