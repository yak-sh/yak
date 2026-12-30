// How often each call to Cloudflare is sent, and what its observer hears.
import { equal, test, throws } from '@yaks/testing'
import { type Lent, ModelError, type Spending } from '@yaks/model'
import type { Observation } from '@yaks/outside'
import { system } from '@yaks/fp'
import { pricedAudio } from './audio.ts'
import { markdown } from './documents.ts'
import { embedder } from './embedder.ts'
import { schnellRate } from './image.ts'
import { listing, modelInfo } from './list.ts'
import { workersAi } from './mod.ts'
import { native } from './provider.ts'

let quick = { ...system, pause: () => Promise.resolve() }

// An observer, and what it heard: each event's operation and how it went.
let hearing = () => {
  let heard: string[] = []
  let observe = (e: Observation) => {
    heard.push(
      `${e.operation} ${
        e.kind == 'answered' ? 'answered' : e.transient ? 'down' : 'refused'
      }`,
    )
  }
  return { heard, observe }
}

// Answers each send in turn, the last again and again, and counts them.
let sender = (...answers: (() => unknown)[]) => {
  let sent = { count: 0 }
  // deno-lint-ignore no-explicit-any
  let send = (): Promise<any> =>
    new Promise((done) =>
      done(answers[Math.min(sent.count++, answers.length - 1)]())
    )
  return { sent, send }
}
let fails = (said: string) => () => {
  throw new Error(said)
}
let status = (code: number) => () => new Response('no', { status: code })
let counted = (e: unknown) => (e as { counted?: boolean }).counted === true
let ask = {
  model: '@cf/x/y',
  items: [{ kind: 'user' as const, text: 'hi' }],
  tools: [],
}

test('a model run that fails is sent once, counted when it may pass', async () => {
  for (
    let [said, how] of [
      ['3040: Capacity temporarily exceeded', 'down'],
      ['3048: Unknown internal error', 'down'],
      ['5006: oneOf not met', 'refused'],
    ]
  ) {
    let { sent, send } = sender(fails(said)), { heard, observe } = hearing()
    let error = await throws(() => workersAi({ run: send }, { observe })(ask))
    equal([sent.count, heard, counted(error)], [
      1,
      [`run ${how}`],
      how == 'down',
    ])
  }
})

test('a stream that drops after its first words is not started again', async () => {
  let said: string[] = []
  let { sent, send } = sender(() => {
    let pulls = 0
    return new ReadableStream({
      pull: (to) =>
        pulls++
          ? to.error(new Error('Network connection lost.'))
          : to.enqueue(new TextEncoder().encode('data: {"response":"He"}\n\n')),
    })
  })
  let { heard, observe } = hearing()
  await throws(() =>
    workersAi({ run: send }, { observe })({
      ...ask,
      onText: (d) => said.push(d.text),
    })
  )
  equal([sent.count, said, heard], [1, ['He'], ['run down']])
})

test('a metered run is sent once and refunded when the model is busy', async () => {
  let { sent, send } = sender(fails('3040: Capacity temporarily exceeded'))
  let { heard, observe } = hearing(), settled: number[] = []
  let page = 'Context Window | 1,000 tokens\n' +
    '$1 per M input tokens, $2 per M output tokens'
  let lent = {
    fetch: () => Promise.resolve(new Response(page)),
    observe,
  } as unknown as Lent
  let spending = {
    hold: (quote: (left: number) => unknown) =>
      Promise.resolve({
        value: quote(1),
        settle: (dollars: number) => Promise.resolve(settled.push(dollars)),
      }),
  } as unknown as Spending
  let door = native(lent, { ai: { run: send } }, spending)
  let error = await throws(() =>
    door.run('@cf/x/y', { messages: [{ role: 'user', content: 'hi' }] })
  )
  equal([(error as ModelError).code, counted(error)], ['busy', true])
  equal([sent.count, settled, heard], [1, [0], ['read answered', 'run down']])
})

test('a metered run answers its text as response, whichever shape the model spoke', async () => {
  let page = 'Context Window | 1,000 tokens\n' +
    '$1 per M input tokens, $2 per M output tokens'
  let lent = {
    fetch: () => Promise.resolve(new Response(page)),
  } as unknown as Lent
  let spending = {
    hold: (quote: (left: number) => unknown) =>
      Promise.resolve({ value: quote(1), settle: () => Promise.resolve() }),
  } as unknown as Spending
  let run = (answer: unknown) =>
    native(lent, { ai: { run: sender(() => answer).send } }, spending)
      .run('@cf/x/y', { messages: [{ role: 'user', content: 'hi' }] })
  let chat = (content: string | null) => ({
    choices: [{ message: { content }, finish_reason: 'stop' }],
  })
  equal(await run(chat('Hello')), { ...chat('Hello'), response: 'Hello' })
  equal(await run({ state: 'Completed', result: chat('Hello') }), {
    ...chat('Hello'),
    response: 'Hello',
  })
  equal(await run({ response: 'Hello' }), { response: 'Hello' })
  equal(await run(chat(null)), chat(null))
})

test('a docs page is asked for again while it fails, and once when refused', async () => {
  let reads = async (...answers: (() => unknown)[]) => {
    let { sent, send } = sender(...answers), { heard, observe } = hearing()
    let said = await modelInfo('vendor/m', send, { clock: quick, observe })
      .then(() => 'read', (e) => e.message)
    return [sent.count, said, heard]
  }
  let page = () => new Response('No price')
  equal(await reads(status(503), fails('dropped'), page), [
    3,
    'read',
    ['read down', 'read down', 'read answered'],
  ])
  equal(await reads(status(503)), [
    3,
    'Workers AI model page for vendor/m says 503',
    ['read down', 'read down', 'read down'],
  ])
  equal(await reads(status(403)), [
    1,
    'Workers AI model page for vendor/m says 403',
    ['read refused'],
  ])
})

test('the pricing page and the catalogue are asked for three times at most', async () => {
  let prices = sender(status(500))
  let error = await throws(() => schnellRate(prices.send, { clock: quick }))
  equal([prices.sent.count, (error as Error).message], [
    3,
    'Workers AI pricing page says 500',
  ])
  let models = sender(fails('3048: Unknown internal error'), () => [])
  let ai = { models: models.send }
  equal([await listing(ai, fetch, { clock: quick }), models.sent.count], [
    [],
    2,
  ])
})

test('a generated file is downloaded once and a document converted once', async () => {
  let { heard, observe } = hearing()
  let file = sender(status(503))
  let failed = await throws(() =>
    pricedAudio('elevenlabs/music-v2', {}, { audio: 'https://a.example/x' }, {
      fetch: file.send,
      observe,
    })
  )
  equal([file.sent.count, (failed as ModelError).code], [1, 'media_response'])
  let reader = sender(fails('3040: Capacity temporarily exceeded'))
  let error = await throws(() =>
    markdown({ toMarkdown: reader.send }, 'a.pdf', new Response('a'), observe)
  )
  equal([reader.sent.count, counted(error)], [1, true])
  equal(heard, ['download down', 'toMarkdown down'])
})

test('embeddings over a door that counts its own failures are counted once each', async () => {
  let { heard, observe } = hearing()
  let { sent, send } = sender(
    fails('3040: Capacity temporarily exceeded'),
    () => ({ data: [[1, 0]] }),
  )
  let plain = embedder({ model: 'm', ai: { run: send }, waits: [0], observe })
  equal([...await plain.embed('x')], [1, 0])
  equal([sent.count, heard], [2, ['embed down', 'embed answered']])
  let door = sender(() => {
    throw Object.assign(new Error('3040: busy'), { counted: true })
  })
  heard.length = 0
  let metered = embedder({
    model: 'm',
    ai: { run: door.send },
    waits: [0],
    observe,
  })
  await throws(() => metered.embed('x'))
  equal([door.sent.count, heard], [2, []])
})
