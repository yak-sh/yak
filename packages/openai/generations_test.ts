// A GPT Image model named to the `openai` provider asks the Image API for one
// image, keeps a receipt, stores the bytes in the lent store and answers its
// cost at OpenAI's published rates, held beforehand within a bound.

import { test } from '@yaks/testing'
import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertRejects,
} from '@std/assert'
import {
  type Lent,
  listPrice,
  type MediaReceipt,
  ModelError,
  modelReads,
  type Request,
} from '@yaks/model'
import {
  generations,
  imageCost,
  imageQuote,
  imageTokens,
} from './generations.ts'
import { providers } from './provider.ts'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let usage = {
  input_tokens: 12,
  input_tokens_details: { text_tokens: 12, image_tokens: 0 },
  output_tokens: 823,
}

let posted = async (request: globalThis.Request) => {
  if (!request.headers.get('content-type')?.startsWith('multipart/')) {
    return request.body ? await request.json() : {}
  }
  let form = await request.formData()
  let images = await Promise.all(
    form.getAll('image[]').map(async (value) => {
      assert(value instanceof File)
      return {
        type: value.type,
        data: new Uint8Array(await value.arrayBuffer()).toBase64(),
      }
    }),
  )
  form.delete('image[]')
  return { ...Object.fromEntries(form), images }
}

let harness = (
  answer: (request: globalThis.Request) => Response,
  room?: () => Promise<void>,
) => {
  let sent: { url: string; body: Record<string, unknown> }[] = []
  let stored: { bytes: Uint8Array; type: string }[] = []
  let receipts = new Map<string, MediaReceipt>()
  // Every receipt as it was saved, in order: a process that died between
  // two saves left the earlier one.
  let saves: MediaReceipt[] = []
  let lent: Lent = {
    fetch: async (url, init) => {
      let request = new globalThis.Request(url, init)
      sent.push({
        url: String(url),
        body: await posted(request.clone()),
      })
      return answer(request)
    },
    key: () => Promise.resolve(undefined),
    refresh: () => Promise.resolve(undefined),
    store: Object.assign((bytes: Uint8Array, type: string) => {
      stored.push({ bytes, type })
      return Promise.resolve({
        address: 'a1',
        media_type: type,
        size: bytes.length,
      })
    }, { room }),
    env: (name) => name == 'OPENAI_API_KEY' ? 'sk-test' : undefined,
    receipts: {
      read: (call) => Promise.resolve(receipts.get(call)),
      save: (r) => {
        saves.push(r)
        return Promise.resolve(void receipts.set(r.call, r))
      },
    },
  }
  return { model: providers(lent).openai, sent, stored, receipts, saves }
}
let ok = () =>
  new Response(
    JSON.stringify({ data: [{ b64_json: png }], output_format: 'png', usage }),
  )
let ask = (model: string, input?: Record<string, unknown>): Request => ({
  model,
  call: 'c1',
  items: [{ kind: 'user', text: 'A yak in gouache' }],
  tools: [],
  ...input ? { input } : {},
})

test('OpenAI calculator output tokens', () => {
  assertEquals(imageTokens('gpt-image-2.6-flare', 1024, 1024, 'low'), 823)
  assertEquals(imageTokens('gpt-image-2.5-sunburst', 1024, 1024, 'low'), 196)
})

test('a GPT Image model makes one stored image and answers its cost', async () => {
  let h = harness(ok)
  let reply = await h.model(
    ask('gpt-image-2.6-sunburst', { size: '1024x1024', quality: 'low' }),
  )
  assertEquals(h.sent[0].url, 'https://api.openai.com/v1/images/generations')
  assertEquals(h.sent[0].body, {
    model: 'gpt-image-2.6-sunburst',
    prompt: 'A yak in gouache',
    n: 1,
    size: '1024x1024',
    quality: 'low',
    output_format: 'png',
  })
  assertEquals(h.stored[0].type, 'image/png')
  assertEquals(reply.artifacts?.[0].address, 'a1')
  assertAlmostEquals(reply.cost!, (12 * 5 + 823 * 30) / 1e6)
  assertEquals(reply.costReported, false)
  assert(h.receipts.get('c1')?.reply)
  assert(!JSON.stringify(reply).includes(png))
})

test('the hold bounds the cost; an unset size and quality hold the largest', () => {
  let held = imageQuote(
    ask('gpt-image-2.6-flare', { size: '1024x1024', quality: 'low' }),
    1,
  )!
  assert(held.dollars >= imageCost(usage))
  let largest = imageQuote(ask('gpt-image-2.6-flare'), 10)!
  assertAlmostEquals(largest.dollars, (16 * 5 + 2 * 23719 * 30) / 1e6)
  assertEquals(imageQuote(ask('gpt-image-2.6-flare'), 0.1), null)
})

test('a recovered image is delivered from its receipt without asking again', async () => {
  let h = harness(ok)
  await h.model(ask('gpt-image-2.5-flare'))
  // The process died after the image came back, before it was delivered.
  h.receipts.set('c1', h.saves[0])
  let reply = await h.model.recover!('c1')
  assertEquals(h.sent.length, 1)
  assertEquals(reply.artifacts?.length, 1)
  assertEquals(
    h.stored.map(({ bytes }) => bytes.toBase64()),
    [png, png],
  )
})

test('a receipt keeps no reference pixels, and no base64 once its image is delivered', async () => {
  let h = harness(ok)
  let reference = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
  let req = ask('gpt-image-2.5-flare')
  await h.model({
    ...req,
    items: [
      { kind: 'image', bytes: reference, mediaType: 'image/png', label: 'Ada' },
      ...req.items,
    ],
  })
  assert(String(h.sent[0].body.images).length > 0)
  let [first, last] = h.saves
  assertEquals((first.input as { images: unknown }).images, [
    { media_type: 'image/png', bytes: reference.length },
  ])
  assertEquals(JSON.stringify(first).includes(png), true)
  assertEquals(JSON.stringify(last).includes(png), false)
  assertEquals(last.reply?.artifacts?.length, 1)
})

test('settings an image model does not take, and a refused prompt, are bad requests', async () => {
  let h = harness(() =>
    new Response(JSON.stringify({ error: { code: 'moderation_blocked' } }), {
      status: 400,
    })
  )
  for (
    let input of [{ output_format: 'svg' }, { n: 3 }, { quality: 'ultra' }, {
      size: 'big',
    }]
  ) {
    let e = await assertRejects(() =>
      h.model(ask('gpt-image-2.6-flare', input))
    )
    assertEquals((e as { code: string }).code, 'bad_request')
  }
  assertEquals(h.sent.length, 0)
  let e = await assertRejects(() => h.model(ask('gpt-image-2.6-flare')))
  assertEquals((e as { code: string }).code, 'bad_request')
})

test("a refusal carries OpenAI's parameter and message", async () => {
  let error = { code: 'invalid_value', param: 'size', message: 'Bad size.' }
  let h = harness(() => Response.json({ error }, { status: 400 }))
  let e = await assertRejects(() => h.model(ask('gpt-image-2.6-flare')))
  assertEquals(
    (e as Error).message,
    'OpenAI refused the image (400, invalid_value, param size): Bad size.',
  )
})

test('a store with no room refuses before the image is asked or paid for', async () => {
  let full = () => Promise.reject(new ModelError('space_full', 'full'))
  let h = harness(ok, full)
  let e = await assertRejects(() => h.model(ask('gpt-image-2.6-flare')))
  assertEquals([(e as ModelError).code, h.sent.length], ['space_full', 0])
})

test('text models keep their token pricing and listing', async () => {
  let { model } = harness((request) => {
    assertEquals(request.url, 'https://api.openai.com/v1/models')
    return Response.json({ data: [{ id: 'gpt-5', context_length: 400000 }] })
  })
  assertEquals(model.quote!(ask('gpt-5'), 1), undefined)
  assertEquals(await model.list!(), [{ name: 'gpt-5', context: 400000 }])
  assertEquals(await model.info!('gpt-5'), {
    name: 'gpt-5',
    context: 400000,
    price: listPrice('gpt-5'),
  })
  assertEquals((await model.info!('gpt-image-2.6-flare'))?.modalities, [
    'image',
  ])
})

test('image references and their labels reach the edits door; recovery buys nothing twice', async () => {
  let h = harness(ok)
  let req = ask('gpt-image-2.6-flare', { quality: 'low', size: '1024x1024' })
  req.items.unshift({
    kind: 'image',
    mediaType: 'image/png',
    label: 'Character sheet: preserve appearance',
    bytes: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
  })
  req.items.unshift({ kind: 'user', text: 'Old prompt ignored' })
  req.items.push({
    kind: 'image',
    mediaType: 'image/png',
    label: 'Previous page: different composition',
    bytes: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
  })
  let quoted = imageQuote(req, 1)!
  assert(quoted.dollars > imageQuote(ask(req.model, req.input), 1)!.dollars)
  assert(quoted.dollars < 0.2)
  await h.model(req)
  assertEquals(h.sent[0].url, 'https://api.openai.com/v1/images/edits')
  assertEquals(h.sent[0].body.images, [{
    type: 'image/png',
    data: png,
  }, { type: 'image/png', data: png }])
  assertEquals(h.sent[0].body.n, '1')
  assertEquals(h.sent[0].body.size, '1024x1024')
  assertEquals(h.sent[0].body.quality, 'low')
  assertEquals(
    h.sent[0].body.prompt,
    'Reference image 1: Character sheet: preserve appearance\n\nReference image 2: Previous page: different composition\n\nA yak in gouache',
  )
  assertEquals(
    (await modelReads(h.model, req.model))['image/png'],
    14 * 1024 * 1024,
  )
  await h.model.recover!('c1')
  assertEquals(h.sent.length, 1)
})

test('invalid references refuse before submission instead of generating without them', async () => {
  let h = harness(ok)
  let req = ask('gpt-image-2.6-flare')
  req.items.push({
    kind: 'image',
    bytes: new Uint8Array([1]),
    mediaType: 'image/png',
    label: 'broken',
  })
  let failure = await assertRejects(() => h.model(req), ModelError)
  assertEquals(failure.code, 'bad_request')
  assertEquals(h.sent.length, 0)
})

// The Image API answering each of `answers` in turn, then images, on a clock
// that jumps to the end of every wait.
let refusing = async (
  answers: (() => Response)[],
  extra: Partial<Request> = {},
) => {
  let now = 0, sent: { at: number; body: string }[] = []
  let model = generations({
    clock: {
      now: () => now,
      after: (ms, wake) => {
        now += ms
        wake()
        return () => {}
      },
    },
    credential: () => Promise.resolve({ token: 'k', base: 'https://o.test' }),
    fetch: async (url, init) => {
      let body = await new globalThis.Request(url, init).text()
      sent.push({ at: now, body })
      return (answers[sent.length - 1] ?? ok)()
    },
    media: {
      store: (bytes, media_type) =>
        Promise.resolve({ address: 'a1', media_type, size: bytes.length }),
    },
  })
  let req = ask('gpt-image-2.6-flare')
  let got = await model({ ...req, ...extra }).catch((e) => e as ModelError)
  return { got, sent, at: sent.map((s) => s.at) }
}
let failing = (status: number, error = {}, headers = {}) => () =>
  Response.json({ error }, { status, headers })

test('a refusal that may pass is asked again, its references sent whole', async () => {
  let broken = failing(500, { type: 'server_error', message: 'Sorry' })
  let image = {
    kind: 'image' as const,
    mediaType: 'image/png',
    label: 'Sheet',
    bytes: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
  }
  let items = [image, ...ask('').items]
  let { got, sent, at } = await refusing([broken, broken], { items })
  assert(!(got instanceof Error))
  assertEquals(at, [0, 1000, 5000])
  let sizes = sent.map((s) => s.body.length)
  assert(sizes[0] > 0)
  assertEquals(sizes, [sizes[0], sizes[0], sizes[0]])

  let slow = failing(429, {}, { 'retry-after': '20' })
  assertEquals((await refusing([slow])).at, [0, 20_000])
})

test('a refusal that stays, or that a caller guards, is thrown', async () => {
  let broken = failing(500, { message: 'Sorry' })
  let out = await refusing([broken, broken, broken])
  assertEquals(out.at.length, 3)
  assert(out.got instanceof ModelError)
  assertEquals([out.got.code, out.got.retry], ['http_500', { after: 0 }])

  let guarded = await refusing([broken], {
    onSubmit: () => Promise.resolve(),
  })
  assert(guarded.got instanceof ModelError)
  assertEquals(guarded.at, [0])

  let quota = await refusing([failing(429, { code: 'insufficient_quota' })])
  assert(quota.got instanceof ModelError)
  assertEquals([quota.at, quota.got.retry], [[0], undefined])

  let dropped = await refusing([() => {
    throw new TypeError('reset')
  }])
  assert(dropped.got instanceof ModelError)
  assertEquals([dropped.at, dropped.got.code], [[0], 'transport'])
})
