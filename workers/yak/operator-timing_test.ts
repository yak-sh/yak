import { equal, ok, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import type { Model } from '@yaks/model'
import { platform } from './directory-probe.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory } from './operator-testing.ts'
import { operating } from './operator.ts'
import { handleChannels, receive } from './operator-channels.ts'
import { drain } from './operator-store.ts'
import { waitedSince } from './operator-timing.ts'
import { elapsed, type Tally, tallying, traced } from './lib/hops.ts'

let owner = crypto.randomUUID()
let rows: Bundle[] = []
let { env } = platform('operator-timing', {
  OPENAI_OPERATOR_API_KEY: 'probe',
  ERRORS: {
    send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
  },
})
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'timed', 'Timed', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let store = operatorMemory()
let model: Model = Object.assign(async (req: Parameters<Model>[0]) => {
  await req.onSubmit?.()
  req.onFirst?.()
  let called = req.items.some((item) => item.kind == 'result')
  let text = 'Finished.'
  if (called) req.onText?.({ index: 0, text })
  return {
    id: crypto.randomUUID(),
    model: req.model,
    items: called ? [{ kind: 'assistant' as const, text }] : [{
      kind: 'call' as const,
      id: crypto.randomUUID(),
      name: 'tool_load',
      args: JSON.stringify({ names: ['guide'] }),
    }],
    usage: { input_tokens: 1800, cached_tokens: 1400, output_tokens: 3 },
  }
}, {
  info: (name: string) =>
    Promise.resolve({ name, price: { input: 1, output: 1 }, context: 10_000 }),
})
let operator = operating(store, env, { model, name: 'timing-test' })
handleChannels(operator, env)
let request = await receive(store, {
  space: id,
  person: owner,
  channel: 'chat',
}, 'Tell me about this space.')
await drain(store)

test('the Operator associates context, model requests, tools and completion with the accepted message', () => {
  let parts = rows.flatMap((row) =>
    row.turn_part ? [row.turn_part as Comp] : []
  )
  equal(new Set(parts.map((p) => p.turn)), new Set([request]))
  let phases = parts.map((p) => p.phase)
  for (
    let phase of ['wake queued turn', 'context', 'model', 'tool', 'turn end']
  ) {
    ok(phases.includes(phase), `Missing ${phase} from ${phases.join(', ')}`)
  }
  let asks = parts.filter((p) => p.phase == 'model')
  equal(asks.length, 2)
  equal(asks.map((p) => [p.cache, p.cached, p.uncached]), [
    ['warm', 1400, 400],
    ['warm', 1400, 400],
  ])
})

test('a tool names the waits it made, and what its longest of each asked', async () => {
  let tally: Tally = new Map()
  traced(tally)
  let stages = await tallying(tally, async () => {
    await elapsed('directory_wait', () => pause(2), 'before the tool')
    let at = Date.now()
    await elapsed(
      'store_wait',
      () => pause(20),
      'peterson/ancestry /query?q=.a,.b',
    )
    await elapsed('store_wait', () => Promise.resolve(), 'quick')
    return waitedSince(at)
  })
  ok(
    /^store_wait;dur=(\d+);desc="peterson\/ancestry \/query\?q=\.a \.b"$/
      .test(stages ?? ''),
    String(stages),
  )
})

let pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
