// What the drawing workflow's rows do over a graph in memory: which step of
// seed.json a builder's take is for, and the app's rule that tells a parent a
// brief ended without drawing.
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { match } from '@yaks/graph/declared'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { printDoc } from '@yaks/print/vocab'
import manifest from './vocab.json' with { type: 'json' }
import seed from './seed.json' with { type: 'json' }

let text = { type: 'string' }
let word = (properties: Record<string, unknown> = {}) => ({
  component: true,
  type: 'object',
  properties,
})
let ref = { type: 'string', ref: 'entity' }
let platform = {
  doc: word({ title: text, body: text }),
  content: word({ body: text }),
  tool: word({ name: text }),
  call: word({ to: ref, source: ref, args: { type: 'object' } }),
  result: word({ call: ref }),
  output: word({ source: ref }),
  exception: word({ value: text }),
  refusal: word(),
  returned: word(),
  interrupted: word(),
  order: word({ quote: ref, buyer: text, status: text }),
  build: word({ for: ref, inputs: text }),
  built: word({ build: ref, artifact: text, inputs: text }),
}
let vocab = loadVocab([
  printDoc,
  manifest as unknown as VocabDoc,
  { $defs: platform } as unknown as VocabDoc,
])

let storage = ram(vocab)
let g = graph({ vocab, storage })
g.install()

let page = crypto.randomUUID(), build = crypto.randomUUID()
let take = (built: Record<string, string>): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  built: { build, ...built },
})
let drawn = take({ artifact: 'a'.repeat(64) }), verdict = take({})
let rows: Bundle[] = [
  { entity: { eid: page }, drawing: { input: 'i' }, scene_review: {} },
  { entity: { eid: build }, build: { for: page } },
  drawn,
  verdict,
]
await g.apply(rows)

// The takes a step of the seed acts on.
let takes = async (title: string) => {
  let row = seed.find((b) =>
    'doc' in b && b.doc?.title == title
  ) as unknown as {
    step: { match: string }
  }
  let m = match(row.step.match)
  let [found] = await storage.tx((tx) => tx.bindings!([m], rows))
  return found.map((b) => b.vars.take)
}

test('a take with a picture is checked or kept, and a check’s verdict is acted on', async () => {
  equal(await takes('Check or keep a drawing'), [drawn.entity.eid])
  equal(await takes('Act on a check'), [verdict.entity.eid])
})

let book = crypto.randomUUID(), call = crypto.randomUUID()
await g.apply([
  { entity: { eid: book }, coloring_book: {}, draw_ask: { id: 'ask' } },
  { entity: { eid: call }, call: {}, draw_call: { ask: 'ask' } },
])

test('a brief that ends and leaves its ask tells the parent to draw again', async () => {
  await g.apply([{ entity: { eid: call }, returned: {} }])
  let [row] = await g.read(whole(`.entity.eid=${book}&.draw_ask`))
  equal(!!(row.draw_ask as { error?: string }).error, true)
})
