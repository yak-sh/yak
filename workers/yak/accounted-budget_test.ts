import {
  assertAlmostEquals,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { mint } from '@yaks/graph'
import {
  type Mark,
  type Model,
  ModelError,
  type ModelResult,
  type ModelResults,
} from '@yaks/model'
import { test } from '@yaks/testing'
import { directoryOf, stamp } from './directory.ts'
import { accounted } from './meter.ts'
import { monthOf } from '@yaks/platform/meter'
import { metered } from './metered.ts'
import { platform } from './testing.ts'
import { receiptEid, reservation, settled } from './model-spend.ts'
import { line } from '@yaks/query'
import { meta } from './speaks.ts'

let p = platform('accounted budget')
let dir = directoryOf(p.env.STORE)
let fixture = async (models = 0, dollars = 0.2) => {
  let eid = mint()
  await stamp(p.env, {
    entities: [{
      entity: { eid },
      space: { slug: 'budget-' + eid, store: eid },
      budget: { dollars },
      starter: { dollars: 0 },
      meter: { month: monthOf(new Date()), models },
    }],
  })
  return {
    space: (await dir.at(eid))!,
    used: async () => (await dir.at(eid))!.meter!.models,
  }
}
let boundary = await fixture(0.1985)
let failed = await fixture()
let prepared = await fixture()
let unknown = await fixture()
let over = await fixture()
let searching = await fixture()
let req = { model: 'bounded', items: [], tools: [], tokens: 2000 }
let info = () =>
  Promise.resolve({
    name: 'bounded',
    context: 1000,
    output: 2000,
    price: { input: 1, output: 1 },
  })
let withModel = (space: typeof boundary.space, raw: Model) =>
  accounted(p.env, () => Promise.resolve(space), raw)

test('Fast reserves the higher token price and settles the tier that served the reply', async () => {
  let { space, used } = await fixture()
  for (let serviceTier of ['standard', 'fast'] as const) {
    let call = mint()
    let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
      assertEquals(ask.serviceTier, 'fast')
      assertAlmostEquals((await reservation(p.env, call))!.dollars, 0.006)
      await ask.onSubmit!()
      return {
        id: 'tiered',
        model: ask.model,
        items: [],
        serviceTier,
        usage: { input_tokens: 100, output_tokens: 5 },
      }
    }, { info })
    let reply = await withModel(space, raw)({
      ...req,
      call,
      serviceTier: 'fast',
    })
    assertAlmostEquals(reply.cost!, serviceTier == 'fast' ? 0.00021 : 0.000105)
  }
  assertAlmostEquals(await used(), 0.000315)
})

for (
  let [output, requested, expected] of [
    [32_000, undefined, 32_000],
    [128_000, undefined, 65_536],
    [2048, undefined, 2048],
    [32_000, 8000, 8000],
    [2048, 8000, 2048],
    [128_000, 200_000, 65_536],
    [undefined, undefined, 1000],
  ]
) {
  let { space } = await fixture()
  test(`hosted output ${output} requested ${requested} reaches the provider as ${expected}`, async () => {
    let seen: number | undefined
    let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
      seen = ask.tokens
      await ask.onSubmit!()
      return {
        id: 'answer',
        model: ask.model,
        items: [],
        usage: { input_tokens: 1, output_tokens: 1 },
      }
    }, { info: async () => ({ ...await info(), output }) })
    await withModel(space, raw)({ ...req, tokens: requested })
    assertEquals(seen, expected)
  })
}

for (
  let [what, listed, ask, says] of [
    [
      'no context window',
      { price: { input: 1, output: 1 } },
      {},
      'lists no context window',
    ],
    ['no price', { context: 1000 }, {}, 'has no listed price'],
    ['speech', { context: 1000, price: { input: 1, output: 1 } }, {
      modalities: ['speech'],
    }, 'speech output'],
  ] as const
) {
  let { space, used } = await fixture()
  test(`a model with ${what} is refused saying why, before anything is held`, async () => {
    let asked = 0
    let raw: Model = Object.assign(() => {
      asked++
      throw new Error('not reached')
    }, { info: () => Promise.resolve({ name: 'bounded', ...listed }) })
    let no = await assertRejects(
      () => withModel(space, raw)({ ...req, ...ask } as Parameters<Model>[0]),
      ModelError,
    )
    assertStringIncludes(no.message, says)
    assertStringIncludes(no.message, "can't be known")
    assertEquals([asked, await used()], [0, 0])
  })
}

let large = await fixture(0.1985)
test('a large catalogue output limit still shrinks to the remaining space budget', async () => {
  let seen = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    seen = ask.tokens!
    await ask.onSubmit!()
    return {
      id: 'answer',
      model: ask.model,
      items: [],
      usage: { input_tokens: 1000, output_tokens: ask.tokens },
    }
  }, { info: async () => ({ ...await info(), output: 128_000 }) })
  await withModel(large.space, raw)({ ...req, tokens: undefined })
  assertEquals(seen > 0 && seen <= 500, true)
  assertEquals(await large.used() <= 0.2, true)
})

// An anchored turn's history is the provider's to count: held at the
// window, two such turns would take more than $2.
let ending = await fixture(18, 20)
test('two anchored turns counted by their provider both run on the last $2', async () => {
  let held: number[] = []
  let go: () => void
  let both = new Promise<void>((done) => go = done)
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    held.push(ask.tokens!)
    if (held.length == 2) go()
    await both
    await ask.onSubmit!()
    return {
      id: 'answer',
      model: ask.model,
      items: [],
      usage: { input_tokens: 90_000, output_tokens: 2000 },
    }
  }, {
    info: () =>
      Promise.resolve({
        name: 'sol',
        context: 500_000,
        price: { input: 2, output: 10, cached: 0.1, cache_write: 2.5 },
      }),
    count: () => Promise.resolve(90_000),
  })
  let turn = { model: 'sol', items: [], tools: [], anchor: 'resp_1' }
  let model = withModel(ending.space, raw)
  await Promise.all([model(turn), model(turn)])
  assertEquals(held, [65_536, 65_536])
  assertAlmostEquals(await ending.used(), 18 + 2 * (0.225 + 0.02), 1e-9)
})

// The history its provider counted bounds an anchored turn's input, so a
// space with room for that bound holds it without asking for a count.
let roomy = await fixture(0, 3)
test('an anchored turn whose history is known is held at its bound, with no count', async () => {
  let counts = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    return {
      id: 'answer',
      model: ask.model,
      items: [],
      usage: { input_tokens: 90_000, output_tokens: 2000 },
    }
  }, {
    info: () =>
      Promise.resolve({
        name: 'sol',
        context: 500_000,
        price: { input: 2, output: 10, cached: 0.1, cache_write: 2.5 },
      }),
    count: () => Promise.resolve(void counts++).then(() => 90_000),
  })
  let turn = { model: 'sol', items: [], tools: [], anchor: 'resp_1' }
  let model = withModel(roomy.space, raw)
  await model({ ...turn, history: 88_000 })
  // Unknown history bounds it at the window, more than half of what is left.
  await model(turn)
  assertEquals(counts, 1)
})

let rejected = await fixture()
let checkpoint = await fixture()
let question = await fixture(0.1985)
let rawQuestion = await fixture(0.199985)
let rawBoundary = await fixture(0.19995)
let batch = await fixture(0.19975)
let nested = await fixture()
let binding = (
  space: typeof boundary.space,
  output: number,
  context: number,
) => {
  let asked: Record<string, unknown>[] = []
  let ai = metered({
    STORE: p.env.STORE,
    MODEL_FETCH: () =>
      Promise.resolve(
        new Response(
          `Context Window | ${context} tokens\nUnit Pricing | $1 per M input tokens, $${output} per M output tokens`,
        ),
      ),
    AI: {
      run: (_model, input) => {
        let body = input as Record<string, unknown>
        asked.push(body)
        return Promise.resolve({
          usage: {
            input_tokens: context * Number(body.n ?? 1),
            output_tokens: Number(body.max_tokens ?? 0) * Number(body.n ?? 1),
          },
        })
      },
    },
  }, () => Promise.resolve(space))
  return {
    asked,
    run: (input: Record<string, unknown>) => ai.run('@cf/bounded', input),
  }
}
let choices = binding(rawBoundary.space, 1, 10)
let embeds = binding(batch.space, 0, 100)
let requests = binding(nested.space, 1, 10)
let questions = binding(rawQuestion.space, 1, 10)

test('hosted provider gets an affordable output cap before its paid call', async () => {
  let seen = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    seen++
    assertEquals(ask.tokens! <= 500, true)
    await ask.onSubmit!()
    return {
      id: 'answer',
      model: ask.model,
      items: [],
      usage: { input_tokens: 1000, output_tokens: ask.tokens },
    }
  }, { info })
  let model = withModel(boundary.space, raw)
  await model(req)
  assertEquals(await boundary.used() <= 0.2, true)
  await assertRejects(() => model(req), ModelError)
  assertEquals(seen, 1)
})

// What `req` most likely costs, nothing measured: its few tokens of text.
let likely = 0.000006
// The estimate a call nothing measured keeps.
let guess = async (call: string) => {
  let [row] = await meta(p.env).query(line`.entity.eid=${receiptEid(call)}`)
  return (row.model_estimate as { dollars: number }).dollars
}

test('an ambiguous paid provider failure frees its hold and counts nothing until it is measured', async () => {
  let call = mint()
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    throw new Error('transport lost after submit')
  }, { info })
  await assertRejects(
    () => withModel(failed.space, raw)({ ...req, call }),
    Error,
    'transport lost',
  )
  assertAlmostEquals(await failed.used(), 0, 1e-12)
  assertAlmostEquals(await guess(call), likely, 1e-12)
  assertEquals(await reservation(p.env, call), undefined)
  await settled(p.env, call, 0.0015)
  assertAlmostEquals(await failed.used(), 0.0015)
})

test('a provider preparation refusal releases its unsubmitted reservation', async () => {
  let raw: Model = Object.assign(
    () => Promise.reject(new ModelError('input', 'bad input')),
    { info },
  )
  await assertRejects(() => withModel(prepared.space, raw)(req), ModelError)
  assertAlmostEquals(await prepared.used(), 0)
})

test('an answer with missing token counts frees its hold and claims no measured cost', async () => {
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    return {
      id: 'unknown',
      model: ask.model,
      items: [],
      usage: { input_tokens: 1 },
    }
  }, { info })
  let call = mint()
  let reply = await withModel(unknown.space, raw)({ ...req, call })
  assertAlmostEquals(await unknown.used(), 0)
  assertEquals(reply.cost, undefined)
  assertEquals(await reservation(p.env, call), undefined)
})

test('measured provider cost above a quote is delivered and fully accounted', async () => {
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    return { id: 'over', model: ask.model, items: [], cost: 0.004 }
  }, { info })
  let reply = await withModel(over.space, raw)(req)
  assertEquals(reply.cost, 0.004)
  assertAlmostEquals(await over.used(), 0.004)
})

test('a model that searches reserves its tools’ most and is charged each search it ran', async () => {
  let held = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    held = await searching.used()
    return {
      id: 'searched',
      model: ask.model,
      items: [],
      usage: { input_tokens: 1500, output_tokens: 100, web_searches: 2 },
    }
  }, {
    info: () =>
      Promise.resolve({
        name: 'bounded',
        context: 1000,
        output: 2000,
        price: { input: 1, output: 1, web_search: 0.01 },
      }),
    hosted: { searches: 4, input: 1000 },
  })
  await withModel(searching.space, raw)(req)
  assertAlmostEquals(held, 0.002 + 0.04 + 0.002)
  assertAlmostEquals(await searching.used(), 0.0015 + 0.0001 + 0.02)
})

let keeping = [await fixture(), await fixture()]
test('a request holds the hour cache write tariff only when it asks to keep its prefix an hour', async () => {
  let held: number[] = []
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    held.push(await keeping[held.length].used())
    return {
      id: 'kept',
      model: ask.model,
      items: [],
      usage: { input_tokens: 1000, output_tokens: 10 },
    }
  }, {
    info: () =>
      Promise.resolve({
        name: 'bounded',
        context: 1000,
        output: 2000,
        price: { input: 1, output: 1, cache_write: 2, cache_write_1h: 4 },
      }),
  })
  await withModel(keeping[0].space, raw)(req)
  await withModel(keeping[1].space, raw)({ ...req, cacheRetention: 3600 })
  assertAlmostEquals(held[0], 0.002 + 0.002)
  assertAlmostEquals(held[1], 0.004 + 0.002)
  // Input the provider did not classify is charged at the tariff it was held at.
  assertAlmostEquals(await keeping[0].used(), 0.002 + 0.00001)
})

test('raw multiple choices and completion-token aliases share one affordable bound', async () => {
  await choices.run({ n: 2, max_tokens: 1000, max_completion_tokens: 1000 })
  assertEquals(choices.asked.length, 1)
  let input = choices.asked[0]
  assertEquals(input.max_tokens, input.max_completion_tokens)
  assertEquals(Number(input.max_tokens) <= 15, true)
  assertEquals(await rawBoundary.used() <= 0.2, true)
})

test('an embedding batch reserves the context bound for every text', async () => {
  await assertRejects(
    () => embeds.run({ text: ['one', 'two', 'three'] }),
    ModelError,
  )
  assertEquals(embeds.asked.length, 0)
  assertAlmostEquals(await batch.used(), 0.19975)
})

test('an unbounded nested raw request batch is refused before purchase', async () => {
  await assertRejects(
    () => requests.run({ requests: [{ messages: [], max_tokens: 100_000 }] }),
    ModelError,
  )
  assertEquals(requests.asked.length, 0)
  assertEquals(await nested.used(), 0)
})

test('a media checkpoint keeps the maximum until the final cost settles', async () => {
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    await ask.onMedia!({
      call: ask.call!,
      id: 'media',
      model: ask.model,
      input: {},
      response: {},
      cost: 0.001,
    })
    return { id: 'final', model: ask.model, items: [], cost: 0.002 }
  }, { info })
  let seen = 0
  await withModel(checkpoint.space, raw)({
    ...req,
    onMedia: async () => {
      seen++
      assertAlmostEquals(await checkpoint.used(), 0.003)
    },
  })
  assertEquals(seen, 1)
  assertAlmostEquals(await checkpoint.used(), 0.002)
})

test('structured questions cannot rely on an output cap their binding ignores', async () => {
  let seen = 0
  let raw: Model = Object.assign(() => {
    seen++
    return Promise.reject(new Error('must not buy'))
  }, { info })
  await assertRejects(
    () => withModel(question.space, raw)({ ...req, tokens: 1, questions: {} }),
    ModelError,
  )
  await assertRejects(
    () => questions.run({ state: [], questions: {}, max_tokens: 1 }),
    ModelError,
  )
  assertEquals(seen, 0)
  assertEquals(questions.asked.length, 0)
})

test('an explicit Workers AI input refusal refunds the unpurchased call', async () => {
  let ai = metered({
    STORE: p.env.STORE,
    MODEL_FETCH: () =>
      Promise.resolve(
        new Response(
          'Context Window | 100 tokens\nUnit Pricing | $1 per M input tokens, $1 per M output tokens',
        ),
      ),
    AI: {
      run: () => Promise.reject(new Error("5006: Error: oneOf at '/' not met")),
    },
  }, () => Promise.resolve(rejected.space))
  await assertRejects(() => ai.run('@cf/refusing', {}), Error, '5006:')
  assertAlmostEquals(await rejected.used(), 0)
})

let delivered = await fixture()
let lostDelivery = await fixture()
let savedMedia = await fixture()
let uncertainDelivery = await fixture()
let storage = () => {
  let values = new Map<string, ModelResult>()
  let results: ModelResults = {
    read: (call) => Promise.resolve(values.get(call)),
    save: (call, result) => {
      values.set(call, structuredClone(result))
      return Promise.resolve()
    },
  }
  return results
}

test('a completed model result is durable before settlement and recovers the same settled charge', async () => {
  let results = storage()
  let call = mint()
  let purchases = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    purchases++
    await ask.onSubmit!()
    return { id: 'receipt', model: ask.model, items: [], cost: 0.0015 }
  }, { info })
  let durable: ModelResults = {
    read: results.read,
    save: async (call, result) => {
      assertEquals((await reservation(p.env, call))?.dollars, 0.003)
      await results.save(call, result)
    },
  }
  let paid = () =>
    accounted(
      p.env,
      () => Promise.resolve(delivered.space),
      raw,
      undefined,
      undefined,
      'test',
      durable,
    )
  let reply = await paid()({ ...req, call })
  assertEquals((await paid().result!(call))?.reply, reply)
  assertEquals((await paid().result!(call))?.reply.cost, 0.0015)
  assertAlmostEquals(await delivered.used(), 0.0015)
  assertEquals(purchases, 1)
})

test('a result checkpoint interrupted before settlement finishes billing on recovery without generation', async () => {
  let results = storage()
  let call = mint()
  let purchases = 0
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    purchases++
    await ask.onSubmit!()
    return {
      id: 'receipt',
      model: ask.model,
      items: [],
      usage: { input_tokens: 100, output_tokens: 5 },
    }
  }, { info })
  let interrupted: ModelResults = {
    read: results.read,
    save: async (call, result) => {
      await results.save(call, result)
      throw new Error('interrupted after result checkpoint')
    },
  }
  let paid = () =>
    accounted(
      p.env,
      () => Promise.resolve(lostDelivery.space),
      raw,
      undefined,
      undefined,
      'test',
      interrupted,
    )
  await assertRejects(
    () => paid()({ ...req, call }),
    ModelError,
    'interrupted after result checkpoint',
  )
  assertEquals((await reservation(p.env, call))?.dollars, 0.003)
  let saved = await paid().result!(call)
  await paid().result!(call)
  assertAlmostEquals(saved!.reply.cost!, 0.000105)
  assertEquals(saved?.reply.costReported, false)
  assertAlmostEquals(await lostDelivery.used(), 0.000105)
  assertEquals(await reservation(p.env, call), undefined)
  assertEquals(purchases, 1)
})

test('an interrupted image delivery resumes from its private receipt without another generation', async () => {
  let results = storage()
  let call = mint()
  let purchases = 0
  let deliveries = 0
  let receipt: Awaited<ReturnType<Model>> | undefined
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    purchases++
    await ask.onSubmit!()
    receipt = {
      id: call,
      model: ask.model,
      items: [],
      artifacts: [{
        address: 'saved-picture',
        call,
        media_type: 'image/png',
        size: 12,
      }],
      cost: 0.0015,
    }
    throw new Error('interrupted after saving the media receipt')
  }, {
    info,
    recover: (id: string) => {
      if (id !== call || !receipt) {
        return Promise.reject(new ModelError('media_missing'))
      }
      deliveries++
      return Promise.resolve(receipt)
    },
  })
  let paid = () =>
    accounted(
      p.env,
      () => Promise.resolve(savedMedia.space),
      raw,
      undefined,
      undefined,
      'test',
      results,
    )
  await assertRejects(
    () => paid()({ ...req, call }),
    Error,
    'interrupted after saving the media receipt',
  )
  assertEquals(await paid().result!(mint()), undefined)
  assertEquals((await paid().result!(call))?.reply, receipt)
  assertEquals((await paid().result!(call))?.reply, receipt)
  assertAlmostEquals(await savedMedia.used(), 0.0015)
  assertEquals(purchases, 1)
  assertEquals(deliveries, 1)
})

test('a call cut off after its provider acknowledged it collects the held response without another generation', async () => {
  let { space, used } = await fixture()
  let results = storage()
  let pending = new Map<
    string,
    Parameters<NonNullable<ModelResults['acknowledge']>>[1]
  >()
  let durable: ModelResults = {
    ...results,
    pending: (call) => Promise.resolve(pending.get(call)),
    acknowledge: (call, evidence) => {
      pending.set(call, evidence)
      return Promise.resolve()
    },
  }
  let call = mint()
  let purchases = 0
  let sent = Promise.withResolvers<void>()
  let reply = { id: 'held', model: 'bounded', items: [], cost: 0.0015 }
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    purchases++
    await ask.onSubmit!()
    await ask.onAck!({ test: { response_id: 'held' } })
    sent.resolve()
    return await new Promise<never>(() => {})
  }, {
    info,
    retrieve: (mark: Mark) =>
      Promise.resolve(mark.test.response_id == 'held' ? reply : undefined),
  })
  let paid = () =>
    accounted(
      p.env,
      () => Promise.resolve(space),
      raw,
      undefined,
      undefined,
      'test',
      durable,
    )
  void paid()({ ...req, call })
  await sent.promise
  // The replacement host holds only what was saved.
  assertEquals((await paid().result!(call))?.reply.id, 'held')
  assertEquals((await paid().result!(call))?.reply.id, 'held')
  assertAlmostEquals(await used(), 0.0015)
  assertEquals(purchases, 1)
})

test('an uncertain provider outcome has no completed result and counts nothing', async () => {
  let results = storage()
  let call = mint()
  let raw: Model = Object.assign(async (ask: Parameters<Model>[0]) => {
    await ask.onSubmit!()
    throw new Error('lost provider answer')
  }, {
    info,
    recover: () => Promise.reject(new ModelError('media_incomplete')),
  })
  let paid = accounted(
    p.env,
    () => Promise.resolve(uncertainDelivery.space),
    raw,
    undefined,
    undefined,
    'test',
    results,
  )
  await assertRejects(
    () => paid({ ...req, call }),
    Error,
    'lost provider answer',
  )
  assertEquals(await paid.result!(call), undefined)
  assertEquals(await reservation(p.env, call), undefined)
  assertAlmostEquals(await uncertainDelivery.used(), 0, 1e-12)
  assertAlmostEquals(await guess(call), likely, 1e-12)
})
