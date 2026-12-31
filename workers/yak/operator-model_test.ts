import { meta } from './speaks.ts'
// The model an Operator answers with is a row in the directory
// (@yaks/operator/operator-model): switching it is one write, the next turn is
// answered by it and charged at its row's price, a space's own persona may
// name another, a model its provider retired or whose provider's account is
// dry passes the turn to the next, and a summary is asked of the same model.
import { askOperator } from '@yaks/operator/testing-conversations'
import { identityEid, mint } from '@yaks/graph'
import { test } from '@yaks/testing'
import { assertAlmostEquals, assertEquals } from '@std/assert'
import { type Item, type Model, ModelError } from '@yaks/model'
import { transcript } from '@yaks/session'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorOn } from '../../packages/operator/testing.ts'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { personaFor } from '@yaks/operator/operator-model'

let operatorMemory = await hostedOperatorMemory()

let { env } = platform('operator-model', {
  ANTHROPIC_API_KEY: 'probe',
  OPENAI_OPERATOR_API_KEY: 'probe',
})
let dir = directoryOf(env.STORE)
let owner = mint()
let space = (await dir.at(
  await dir.mint(owner, 'models', 'Models', {
    'x-yak-person': owner,
    'x-yak-role': 'owner',
  }),
))!

// Each provider answers as itself, reporting `read` input tokens (a
// thousand, so a step costs a thousandth of its model's input price) and no
// dollars; a summary says so. Each refuses a model of `REFUSING` once the
// call is submitted: `RETIRED` as a provider says of one it took off its
// catalogue, `DRY` once it acknowledged the call, as OpenAI's stream does
// when the project's spend limit is reached.
let asked: string[] = []
let read = 1000
// What the next step says in place of its greeting: a tool it calls.
let calls: Item[] = []
let RETIRED = 'gpt-retired', DRY = 'gpt-dry', UNAVAILABLE = 'gpt-unavailable'
let REFUSING: Record<string, [string, boolean]> = {
  [RETIRED]: ['model_not_found', false],
  [DRY]: ['project_spend_limit_exceeded', true],
  [UNAVAILABLE]: ['no_credential', false],
}
let answering = (provider: string): Model =>
  Object.assign(
    async (req: Parameters<Model>[0]) => {
      let refusing = REFUSING[req.model]
      if (refusing) {
        let [code, ack] = refusing
        asked.push(`${provider} ${req.model} refused`)
        if (code != 'no_credential') await req.onSubmit?.()
        if (ack) await req.onAck?.({ [provider]: { response_id: 'r' } })
        throw new ModelError(code, `${req.model} refused`)
      }
      let summary = JSON.stringify(req.instructions ?? '').includes(
        'Summarize this transcript',
      )
      asked.push(`${provider} ${req.model}${summary ? ' summary' : ''}`)
      return {
        id: mint(),
        model: req.model,
        items: calls.length
          ? calls.splice(0)
          : [{ kind: 'assistant' as const, text: 'Hello.' }],
        usage: { input_tokens: read, output_tokens: 0, cache_write_tokens: 0 },
      }
    },
    { info: (name: string) => Promise.resolve({ name }) },
  )
let store = operatorMemory()
let operator = operating(store, env, {
  providers: { openai: answering('openai'), anthropic: answering('anthropic') },
})

// One turn: what answered it, and what its entries cost the space, in
// thousandths of a dollar.
let turn = async (say = 'Hello') => {
  asked.length = 0
  let out = await askOperator(operator, { person: owner }, space, { say })
  await drain(store)
  let entries = await transcript(store.g, out.session)
  let mine = entries.slice(entries.findIndex((b) => b.entity.eid == out.input))
  return {
    asked: [...asked],
    cost: Math.round(
      mine.reduce(
        (sum, b) =>
          sum + Number((b.cost as { dollars?: number })?.dollars ?? 0),
        0,
      ) * 1000,
    ),
  }
}

test('the next turn is answered by the model the directory names, at its row’s price', async () => {
  await operatorOn(meta(env), 'openai', 'gpt-6.1-sol', { input: 2, output: 8 })
  assertEquals(await turn(), { asked: ['openai gpt-6.1-sol'], cost: 2 })
  await operatorOn(meta(env), 'anthropic', 'claude-opus-5-5', {
    input: 5,
    output: 25,
  })
  assertEquals(await turn(), { asked: ['anthropic claude-opus-5-5'], cost: 5 })
})

test('a model’s row in the space takes the directory’s price, unless one was set on it', async () => {
  let name = 'gpt-6-luna', eid = identityEid('model', [name])
  let held = async () =>
    (await store.g.get([eid], ['price']))[0].price as Record<string, unknown>
  let long = { above: 272_000, input: 6, output: 12 }
  await store.g.apply([{ entity: { eid }, model: { name } }], { trusted: true })
  await operatorOn(meta(env), 'openai', name, { input: 3, output: 8, long })
  await turn()
  let { input, long: tier } = await held()
  assertEquals([input, (tier as typeof long).input], [3, 6])
  await store.g.apply([{ entity: { eid }, price: { input: 9 } }], {
    trusted: true,
  })
  await turn()
  assertEquals((await held()).input, 9)
  await operatorOn(meta(env), 'anthropic', 'claude-opus-5-5', {
    input: 5,
    output: 25,
  })
})

test('a space whose persona names its own model is answered by it, at the directory’s price', async () => {
  let own = personaFor(space.eid)
  await store.g.apply([{
    entity: { eid: own },
    using: {
      provider: identityEid('provider', ['openai']),
      model: identityEid('model', ['gpt-6.1-sol']),
    },
  }], { trusted: true })
  assertEquals(await turn(), { asked: ['openai gpt-6.1-sol'], cost: 2 })
  await store.g.apply([{ entity: { eid: own }, using: null }], {
    trusted: true,
  })
})

test('a space whose model its provider refuses is answered by the directory’s, at its price', async () => {
  for (let refused of [RETIRED, DRY, UNAVAILABLE]) {
    await operatorOn(meta(env), 'openai', refused, { input: 1, output: 1 })
    await operatorOn(meta(env), 'anthropic', 'claude-opus-5-5', {
      input: 5,
      output: 25,
    })
    let own = personaFor(space.eid)
    let model = identityEid('model', [refused])
    await store.g.apply([{ entity: { eid: model }, model: { name: refused } }, {
      entity: { eid: own },
      using: { provider: identityEid('provider', ['openai']), model },
    }], { trusted: true })
    let used = async () => (await dir.at(space.eid))!.meter?.models ?? 0
    let before = await used()
    assertEquals(await turn(), {
      asked: [`openai ${refused} refused`, 'anthropic claude-opus-5-5'],
      cost: 5,
    })
    assertAlmostEquals(await used() - before, 0.005)
    await store.g.apply([{ entity: { eid: own }, using: null }], {
      trusted: true,
    })
  }
})

test('a conversation long enough to compact is summarized by the model the directory names, in its row’s window', async () => {
  await operatorOn(meta(env), 'anthropic', 'claude-haiku-5-5', {
    input: 0.1,
    output: 0.5,
  }, 60_000)
  // A long message read nearly to its row's window fills the transcript.
  read = 59_000
  await turn('My garden: ' + 'tomatoes and beans. '.repeat(400))
  read = 1000
  assertEquals((await turn()).asked, [
    'anthropic claude-haiku-5-5 summary',
    'anthropic claude-haiku-5-5',
  ])
})

test('an Operator that writes a frontier model on its own persona is still answered by the directory’s', async () => {
  let own = personaFor(space.eid)
  for (
    let [vendor, name] of [
      ['openai', 'gpt-6.3-astra'],
      ['openai', 'astra'],
      ['anthropic', 'claude-fable-5-2'],
    ]
  ) {
    let provider = identityEid('provider', [vendor])
    let model = identityEid('model', [name])
    // The directory prices it, so nothing but its name keeps it from answering.
    await operatorOn(meta(env), vendor, name, { input: 10, output: 50 })
    await operatorOn(meta(env), 'openai', 'gpt-6.1-sol', {
      input: 2,
      output: 8,
    })
    calls = [{
      kind: 'call',
      id: mint(),
      name: 'graph_apply',
      args: JSON.stringify({
        self: true,
        bundles: [
          { entity: { eid: provider }, provider: { name: vendor } },
          { entity: { eid: model }, model: { name } },
          { entity: { eid: own }, using: { provider, model } },
        ],
      }),
    }]
    await turn('Put yourself on ' + name)
    let [persona] = await store.g.get([own], ['using'])
    assertEquals(persona.using, { provider, model })
    assertEquals(await turn(), { asked: ['openai gpt-6.1-sol'], cost: 2 })
  }
  await store.g.apply([{ entity: { eid: own }, using: null }], {
    trusted: true,
  })
})
