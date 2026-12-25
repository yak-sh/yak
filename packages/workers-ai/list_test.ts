// Model metadata follows the published page, without any inference call.
import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { modelInfo, pagePrice, resnet } from './list.ts'
import { ModelError, modelReads } from '@yaks/model'
import { workersAi } from './mod.ts'

test('vision input follows the selected model page without an inference call', async () => {
  let model = workersAi({
    run: () => {
      throw new Error('No inference for metadata')
    },
  }, {
    fetch: (url) =>
      Promise.resolve(
        new Response(
          String(url).includes('/vision/')
            ? '| Vision | Yes |'
            : '| Vision | No |',
        ),
      ),
  })
  assertEquals(
    Object.keys(await modelReads(model, '@cf/vendor/vision')).sort(),
    [
      'image/jpeg',
      'image/png',
    ],
  )
  assertEquals(await modelReads(model, '@cf/vendor/text'), {})
  assertEquals(await model.info?.('@cf/vendor/vision'), {
    name: '@cf/vendor/vision',
  })
})

test('documented model image types and limits do not become graph model properties', async () => {
  let model = workersAi({
    run: () => {
      throw new Error('No inference for metadata')
    },
  }, {
    fetch: () =>
      Promise.resolve(
        new Response(`| Vision | Yes |
Optional embedded PNG, JPEG, or WebP images placed before the state (max 4; 4 MiB and 16 megapixels each, 8 MiB total decoded).`),
      ),
  })
  assertEquals(await modelReads(model, '@cf/cloudflare/clef'), {
    'image/png': 4 * 1024 * 1024,
    'image/jpeg': 4 * 1024 * 1024,
    'image/webp': 4 * 1024 * 1024,
  })
  assertEquals(await model.info?.('@cf/cloudflare/clef'), {
    name: '@cf/cloudflare/clef',
  })
})

test('embedding pages price input tokens without charging for the vector output', async () => {
  let info = await modelInfo(
    '@cf/qwen/qwen3-embedding-0.6b',
    () =>
      Promise.resolve(
        new Response(`Text Embeddings • Qwen
| Unit Pricing | $0.0118 per M input tokens |`),
      ),
  )
  assertEquals(info.price, { input: 0.0118, output: 0 })
  assertEquals(
    pagePrice('Text Generation • Vendor\n$0.01 per M input tokens'),
    undefined,
  )
  assertEquals(
    pagePrice('Text Embeddings • Vendor\nNo published price'),
    undefined,
  )
})

test('classification pricing is input-only even without a published context window', async () => {
  let name = '@cf/huggingface/distilbert-sst-2-int8'
  let info = await modelInfo(
    name,
    () =>
      Promise.resolve(
        new Response(`# distilbert-sst-2-int8

Text Classification • Hugging Face

| Model Info | |
| --- | --- |
| Unit Pricing | $0.0263 per M input tokens |`),
      ),
  )
  assertEquals(info, {
    name,
    price: { input: 0.0263, output: 0 },
  })
  assertEquals(
    pagePrice('Text Classification • Hugging Face\nNo published price', name),
    undefined,
  )
  assertEquals(
    pagePrice(
      'Text Classification • BAAI\n| Unit Pricing | $0.00311 per M input tokens |',
      '@cf/baai/bge-reranker-base',
    ),
    undefined,
  )
  assertEquals(
    pagePrice(
      'Text Classification • Hugging Face\n| Unit Pricing | $0.0263 per M input tokens, variable output rate |',
      name,
    ),
    undefined,
  )
})

test('ResNet-50 pricing is per image, not a token rate or any per-request price', async () => {
  let page = (units: string, name = resnet) =>
    modelInfo(
      name,
      () =>
        Promise.resolve(
          new Response(`Image Classification • Microsoft
| Unit Pricing | ${units} |`),
        ),
    )
  assertEquals(await page('$0.00000251 per inference request'), {
    name: resnet,
    imageClassificationPerRequest: 0.00000251,
  })
  for (
    let units of [
      'Not published',
      '$2.51 per M images',
      '$0.00000251 per inference request, plus a variable charge',
    ]
  ) {
    assertEquals(await page(units), { name: resnet })
  }
  assertEquals(
    await page('$0.00000251 per inference request', '@cf/vendor/other'),
    { name: '@cf/vendor/other' },
  )
})

test('the Workers AI catalogue offers speech at its native input rate', async () => {
  let read: string[] = []
  let model = workersAi({
    run: () => Promise.reject(new Error('No inference for metadata')),
    models: () =>
      Promise.resolve([
        { name: '@cf/vendor/chat', task: { name: 'Text Generation' } },
        { name: '@cf/vendor/speaker', task: { name: 'Text-to-Speech' } },
        { name: '@cf/vendor/unbounded', task: { name: 'Text-to-Speech' } },
      ]),
  }, {
    fetch: (url) => {
      read.push(String(url))
      let rate = String(url).includes('/speaker/')
        ? '$0.03 per 1k characters'
        : '$0.000205 per audio minute'
      return Promise.resolve(
        new Response(`Text-to-Speech • Vendor\n| Unit Pricing | ${rate} |`),
      )
    },
  })
  assertEquals(
    (await model.list()).map(({ name, speechPerThousand }) => [
      name,
      speechPerThousand,
    ]),
    [['@cf/vendor/chat', undefined], ['@cf/vendor/speaker', 0.03]],
  )
  assertEquals(read.length, 2)
})

for (let name of ['elevenlabs/music-v2', 'minimax/music-2.6']) {
  test(`${name} metadata falls back to its full provider path`, async () => {
    let urls: string[] = []
    let info = await modelInfo(name, (url) => {
      urls.push(String(url))
      return Promise.resolve(
        urls.length == 1
          ? new Response('Not found', { status: 404 })
          : new Response('Music Generation\nPricing | Per track $0.15'),
      )
    })
    assertEquals(urls, [
      `https://developers.cloudflare.com/workers-ai/models/${
        name.split('/').at(-1)
      }/index.md`,
      `https://developers.cloudflare.com/ai/models/${name}/index.md`,
    ])
    assertEquals(info, { name, modalities: ['audio'] })
  })
}

test('a model page says when its model makes speech or images', async () => {
  let makes = async (task: string) =>
    (await modelInfo(
      '@cf/vendor/' + task.replaceAll(' ', '-'),
      () => Promise.resolve(new Response(`${task} • Vendor`)),
    )).modalities
  assertEquals(
    [
      await makes('Text to Speech'),
      await makes('Text to Image'),
      await makes('Text Generation'),
    ],
    [['audio'], ['image'], undefined],
  )
})

test('native model pages stay first and failed metadata never confirms a model', async () => {
  let urls: string[] = []
  assertEquals(
    await modelInfo('@cf/zai-org/glm-5.3-flash', (url) => {
      urls.push(String(url))
      return Promise.resolve(new Response('Context Window | 100,000 tokens'))
    }),
    { name: '@cf/zai-org/glm-5.3-flash', context: 100000 },
  )
  assertEquals(urls.length, 1)
  await assertRejects(
    () =>
      modelInfo(
        'vendor/missing',
        () => Promise.resolve(new Response('Missing', { status: 404 })),
      ),
    Error,
    '404',
  )
})

test("the model refuses a name with no page as the caller's, as its native door does", async () => {
  let listed = ['@cf/vendor/undocumented']
  let model = workersAi({
    run: () => {
      throw new Error('No inference for metadata')
    },
    models: (params) =>
      Promise.resolve(
        listed.filter((name) => name == params?.search).map((name) => ({
          name,
        })),
      ),
  }, {
    fetch: () => Promise.resolve(new Response('Missing', { status: 404 })),
  })
  for (
    let [name, said] of [
      ['zzz/not-a-model', 'No published price for zzz/not-a-model'],
      ['@cf/zzz/not-a-model', 'Workers AI does not offer @cf/zzz/not-a-model'],
    ]
  ) {
    await assertRejects(() => model.info!(name), ModelError, said)
    await assertRejects(() => modelReads(model, name), ModelError, said)
  }
  // A listed model whose docs are missing is the platform's to hear of.
  let error = await assertRejects(() => model.info!(listed[0]))
  assertEquals(error instanceof ModelError, false)
})

let pricedPage = (input: number) =>
  `$${input} per M input tokens, $2 per M output tokens`

test('model metadata shares concurrent reads within a request, expires and keeps fetch bindings separate', async () => {
  let time = clock(), reads = 0
  let fetcher: typeof fetch = () =>
    Promise.resolve(new Response(pricedPage(++reads)))
  let request = {}
  let read = () =>
    modelInfo('vendor/model', fetcher, { clock: time, scope: () => request })
  let infos = await Promise.all([read(), read()])
  assertEquals(infos.map((info) => info.price?.input), [1, 1])
  assertEquals((await read()).price?.input, 1)
  await time.advance(3_600_000)
  assertEquals((await read()).price?.input, 2)
  assertEquals(reads, 2)
  let other: typeof fetch = () => Promise.resolve(new Response(pricedPage(9)))
  assertEquals(
    (await modelInfo('vendor/model', other, { clock: time })).price?.input,
    9,
  )
})

test('a read under way is shared within one scope, and its answer with every caller', async () => {
  let reads = 0, answer = (_: Response) => {}
  let fetcher: typeof fetch =
    () => (reads++, new Promise((yes) => answer = yes))
  let request = {}
  let read = () => modelInfo('vendor/held', fetcher, { scope: () => request })
  let [first, second] = [read(), read()]
  answer(new Response(pricedPage(4)))
  assertEquals([(await first).price?.input, (await second).price?.input], [
    4,
    4,
  ])
  await modelInfo('vendor/held', fetcher)
  assertEquals(reads, 1)
})

test('a failed metadata fetch is retried and an unpriced page can acquire a price', async () => {
  let time = clock(), reads = 0
  let quick = { ...time, pause: () => Promise.resolve() }
  let fetcher: typeof fetch = () => {
    reads++
    return reads <= 3
      ? Promise.reject(new Error('offline'))
      : Promise.resolve(new Response(reads == 4 ? 'No price' : pricedPage(3)))
  }
  let read = () => modelInfo('vendor/model', fetcher, { clock: quick })
  await assertRejects(read, Error, 'offline')
  assertEquals((await read()).price, undefined)
  assertEquals((await read()).price, undefined)
  assertEquals(reads, 4)
  await time.advance(3_600_000)
  assertEquals((await read()).price?.input, 3)
})

test('embedding input-only pricing can be metered without inventing an output price', async () => {
  let info = await modelInfo(
    '@cf/qwen/qwen3-embedding-0.6b',
    () =>
      Promise.resolve(
        new Response(
          'Text Embeddings • Qwen\nUnit Pricing | $0.0118 per M input tokens',
        ),
      ),
  )
  assertEquals(info.price, { input: 0.0118, output: 0 })
  let incomplete = await modelInfo(
    'text/model',
    () =>
      Promise.resolve(
        new Response(
          'Text Generation\nUnit Pricing | $0.1 per M input tokens',
        ),
      ),
  )
  assertEquals(incomplete.price, undefined)
})

test('the unified model page keeps the native ID when the legacy slug is missing or ambiguous', async () => {
  let name = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
  for (let legacy of [404, 200]) {
    let urls: string[] = []
    let info = await modelInfo(name, (url) => {
      urls.push(String(url))
      return Promise.resolve(
        urls.length == 1
          ? new Response(
            legacy == 404
              ? null
              : 'Model ID\n\n`deepseek-ai/deepseek-v4.1-flash-1017` Copy\n' +
                pricedPage(9),
            { status: legacy },
          )
          : new Response(`Model ID\n\n\`${name}\` Copy\n` + pricedPage(4)),
      )
    })
    assertEquals(urls.map((url) => new URL(url).pathname), [
      '/workers-ai/models/deepseek-v4.1-flash-1017/index.md',
      '/ai/models/%40cf/deepseek-ai/deepseek-v4.1-flash-1017/index.md',
    ])
    assertEquals(info.price, { input: 4, output: 2 })
  }
})
