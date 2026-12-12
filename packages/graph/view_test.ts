import { graphTests } from './testing.ts'
import { equal, test, throws } from '@yaks/testing'
import { type Components, loadVocab, vocabulary } from '@yaks/vocab'
import { toolsIn, validateToolInput } from '@yaks/vocab/tools'
import { type FieldsOf, type PatchOf, view } from './bundle.ts'
import { graph } from './graph.ts'
import { argsOf } from './tool.ts'

let labels = { type: 'array', items: { type: 'string' } } as const
let doc = vocabulary({
  $defs: {
    print: {
      component: true,
      identity: ['name'],
      required: ['name', 'labels'],
      properties: {
        name: { type: 'string' },
        labels,
        data: { type: 'string', contentEncoding: 'base64' },
        payload: { type: 'object' },
      },
    },
    order: {
      tool: true,
      description: 'Order a print.',
      input: {
        labels,
        copies: { type: 'integer' },
        stock: { type: 'string', enum: ['matte', 'gloss'] },
      },
      required: ['labels', 'copies'],
    },
  },
})
let vocab = loadVocab(doc)
type Prints = Components<typeof doc>
let row = view<Prints>()
let fields = view<FieldsOf<Prints>>()
let [order] = toolsIn(doc)

await graphTests(async ({ test, store }) => {
  let g = graph({ vocab, storage: await store(vocab, { number: false }) })
  let [applied] = await g.apply([{
    entity: { eid: '$art' },
    print: { name: 'art', labels: ['color'], data: new Uint8Array([7]) },
  }])
  let [first] = await g.get([applied.entity.eid])
  let selected = await g.read('.print .fields=print.name')
  let clear: PatchOf<Prints> = { entity: first.entity, print: { data: null } }
  await g.apply([clear])
  let [last] = await g.get([first.entity.eid])

  test('a view keeps bytes and leaves projected and cleared fields absent', () => {
    let print = row(first).print!
    let bytes: Uint8Array | undefined = print.data
    equal(bytes?.at(0), 7)
    equal(print.labels.join(), 'color')
    let [partial] = fields(selected)
    equal(partial.print?.labels, undefined)
    equal(row(last).print?.data, undefined)
  })
})

let args = validateToolInput(order, { labels: 'color', copies: '3' })
test('typed arguments expose the values converted and validated by the runner', async () => {
  let call = { entity: { eid: 'a' }, call: { args } }
  let { labels, copies, stock } = argsOf<typeof doc.$defs.order>(call)
  equal(labels.join(), 'color')
  equal(copies + 1, 4)
  equal(stock, undefined)
  await throws(() => validateToolInput(order, { ...args, stock: 'other' }))
})
