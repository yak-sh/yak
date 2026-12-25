import { equal, test, throws } from '@yaks/testing'
import { completions } from './completions.ts'

let asked: [string, unknown][] = []
let ask = completions(
  { url: 'http://box/v1/', name: 'gemma' },
  (url, init) => {
    asked.push([String(url), JSON.parse(String(init?.body))])
    return Promise.resolve(Response.json({ choices: [] }))
  },
)

test('a request names its model and a bare schema, at the server’s base', async () => {
  let schema = { type: 'object' }
  equal(
    await ask({
      messages: [],
      response_format: { type: 'json_schema', json_schema: schema },
    }),
    { choices: [] },
  )
  equal(asked[0], ['http://box/v1/chat/completions', {
    model: 'gemma',
    messages: [],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'answer', schema },
    },
  }])
})

test('a server’s refusal is thrown with what it said', async () => {
  let refused = completions(
    { url: 'http://box/v1', name: 'gemma' },
    () => Promise.resolve(new Response('invalid image', { status: 400 })),
  )
  await throws(() => refused({}), 'gemma answered 400: invalid image')
})
