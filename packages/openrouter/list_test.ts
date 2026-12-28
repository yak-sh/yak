import { equal, test } from '@yaks/testing'
import { listing } from './list.ts'
import { modelReads } from '@yaks/model'
import { responses } from './mod.ts'
import { messages } from './prompt.ts'

test('native file capabilities follow the selected model catalogue row', async () => {
  let model = responses({
    key: () => 'key',
    fetch: () =>
      Promise.resolve(Response.json({
        data: [
          {
            id: 'vision',
            architecture: { input_modalities: ['text', 'image', 'file'] },
          },
          { id: 'text', architecture: { input_modalities: ['text'] } },
        ],
      })),
  })
  equal(Object.keys(await modelReads(model, 'vision')).sort(), [
    'application/pdf',
    'image/gif',
    'image/jpeg',
    'image/png',
    'image/webp',
  ])
  equal(await modelReads(model, 'text'), {})
  equal(await model.list?.(), [{ name: 'vision' }, { name: 'text' }])
  equal(await model.info?.('vision'), { name: 'vision' })
  equal(
    messages({
      model: 'vision',
      tools: [],
      items: [{
        kind: 'document',
        bytes: new Uint8Array([1, 2]),
        mediaType: 'application/pdf',
        filename: 'report.pdf',
        label: 'Attached report',
      }],
    }),
    [{
      role: 'user',
      content: [
        { type: 'text', text: 'Attached report' },
        {
          type: 'file',
          file: {
            filename: 'report.pdf',
            file_data: 'data:application/pdf;base64,AQI=',
          },
        },
      ],
    }],
  )
})

test('the catalogue keeps each provider output limit independently of context', async () => {
  let models = await listing(() =>
    Promise.resolve(Response.json({
      data: [
        {
          id: 'large',
          context_length: 1_000_000,
          top_provider: { max_completion_tokens: 128_000 },
        },
        {
          id: 'small',
          context_length: 32_000,
          top_provider: { max_completion_tokens: 2048 },
        },
        { id: 'unknown', top_provider: { max_completion_tokens: null } },
      ],
    }))
  )
  equal(models, [
    { name: 'large', context: 1_000_000, output: 128_000 },
    { name: 'small', context: 32_000, output: 2048 },
    { name: 'unknown' },
  ])
})

test('a listed price keeps the rate of an hour-long cache write', async () => {
  let [model] = await listing(() =>
    Promise.resolve(Response.json({
      data: [{
        id: 'm',
        pricing: {
          prompt: '0.000004',
          completion: '0.00002',
          input_cache_write_1h: '0.000008',
        },
      }],
    }))
  )
  equal(model.price, { input: 4, output: 20, cache_write_1h: 8 })
})

test('a context override carries all listed cache and token rates', async () => {
  let [row] = await listing(() =>
    Promise.resolve(Response.json({
      data: [{
        id: 'openai/gpt-6.2-sol',
        pricing: {
          prompt: '0.000002',
          completion: '0.00001',
          input_cache_read: '0.0000001',
          overrides: [{
            min_prompt_tokens: 272_000,
            prompt: '0.000004',
            completion: '0.000015',
            input_cache_read: '0.0000002',
            input_cache_write: '0.000005',
            input_cache_write_1h: '0.000010',
          }],
        },
      }],
    }))
  )
  equal(row.price, {
    input: 2,
    output: 10,
    cached: 0.1,
    long: {
      above: 272_000,
      input: 4,
      output: 15,
      cached: 0.2,
      cache_write: 5,
      cache_write_1h: 10,
    },
  })
})
