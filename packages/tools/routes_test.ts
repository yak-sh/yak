import { graph, mint, who } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { CallError, executionComputed, runner, toolsDoc } from './mod.ts'
import { toolRoutes, valuedRuns } from './routes.ts'

let vocab = loadVocab([kernelDoc, toolsDoc, provenanceDoc], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed: executionComputed }) })
let caller = mint()
await g.apply([{ entity: { eid: caller }, content: { body: 'caller' } }])
let tool = {
  tool: true,
  description: 'Set a quantity',
  input: { id: { type: 'string' }, count: { type: 'integer' } },
  required: ['id', 'count'],
  applied: true,
  outputSchema: { type: 'object' },
}
let tools = loadTools(
  { $defs: { set: tool } },
  valuedRuns({
    set(_, { id, count }: { id: string; count: number }, call) {
      if (count < 0) throw new CallError('conflict', 'out of stock')
      return { id, count, by: who(call)?.by }
    },
  }),
)
let host = { runner: runner(g, { tools }), who: () => ({ by: caller }) }
let mount = toolRoutes([{
  method: 'PUT',
  path: '/cart/:id/count',
  tool: 'set',
  body: 'json',
  status: 202,
}])
let [route] = mount(host)
let request = (body: string, id = 'a%2Fb') =>
  new Request('https://shop.test/cart/' + id + '/count', {
    method: 'PUT',
    body,
  })

test('a named tool answers raw JSON as its caller with the path taking precedence', async () => {
  let res = await route.handle(request('{"id":"wrong","count":2}'))
  equal(res.status, 202)
  equal(await res.json(), { id: 'a/b', count: 2, by: caller })
})

test('a tool route refuses malformed parameters, invalid JSON and coercion', async () => {
  for (
    let input of [
      request('{"count":1}', '%'),
      request('!'),
      request('[]'),
      request('null'),
      request('{"count":"1"}'),
      request('{"count":1,"extra":true}'),
    ]
  ) {
    let res = await route.handle(input)
    equal(res.status, 400)
    equal(typeof (await res.json()).error, 'string')
  }
})

test('a failed tool keeps its refusal code and message on HTTP', async () => {
  let res = await route.handle(request('{"count":-1}'))
  equal(res.status, 409)
  equal(await res.json(), { error: 'out of stock' })
})

test('a route only admits tools this caller is offered', async () => {
  let [hidden] = mount({ ...host, offers: () => [] })
  equal((await hidden.handle(request('{"count":1}'))).status, 403)
})
