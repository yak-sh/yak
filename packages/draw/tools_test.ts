// A drawing is small unless proofed, says what it and its session spent, and
// is refused once the session's budget or its few proofs are spent.
import { equal, test, throws } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { type Bundle, mint } from '@yaks/graph'
import type { ArtifactStore } from '@yaks/blob'
import type { Model, Request } from '@yaks/model'
import { draw } from './tools.ts'

let setup = async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/doc',
      '@yaks/model',
      '@yaks/draw',
    ],
  }, ['graph'])
  let dir = await Deno.makeTempDir()
  let asked: Request[] = []
  // A paid artist that costs $1.50 a drawing; the mock is free.
  let artist = (store: ArtifactStore, mocked: boolean): Promise<Model> =>
    Promise.resolve(async (req) => {
      asked.push(req)
      await store(new Uint8Array([1]), 'image/png')
      return { id: 'r', model: req.model, items: [], cost: mocked ? 0 : 1.5 }
    })
  // Two sessions to draw as, keeping what the tool wrote as the session's.
  let [one, two] = [mint(), mint()]
  await graph.apply(
    [one, two].map((eid) => ({ entity: { eid }, doc: { title: eid } })),
  )
  let n = 0
  let as = async (args: Record<string, unknown>, other = false) => {
    let s = other ? two : one
    let call: Bundle = {
      entity: { eid: 'c' },
      call: {
        args: { prompt: 'a lighthouse', out: `${dir}/${++n}.png`, ...args },
      },
      $actor: { via: s },
    }
    let [said, ...rows] = await draw(call, graph, artist)
    await graph.apply(rows.map((r) => ({ ...r, $actor: { via: s } })))
    return String((said.content as { body: string }).body)
  }
  return { as, asked, dir }
}

test('a drawing is tiny unless proofed, and says what its session spent', async () => {
  let { as, asked } = await setup()
  equal(
    (await as({ size: '2400x3040' })).replace(/\/\S+\//, '/'),
    'Drew /1.png (816x1024, low): $1.50. This session has spent $1.50 of its $5.00 drawing budget.',
  )
  await as({ size: '2400x3040', proof: true })
  equal(asked.map((r) => r.input), [
    { quality: 'low', size: '816x1024', output_format: 'png' },
    { quality: 'max', size: '2400x3040', output_format: 'png' },
  ])
  await as({ mock: true, proof: true })
  equal(asked.at(-1)?.input?.quality, 'low')
})

test('a drawing names a model and a quality, drawn at the full size its model takes', async () => {
  let { as, asked } = await setup()
  let drawn = async (model: string, size: string) => {
    let said = await as({ size, model, quality: 'medium', budget: 40 })
    let { model: sent, input } = asked.at(-1)!
    equal(said.includes(`(${sent}, ${input?.size}, medium)`), true)
    return [sent, input?.quality, input?.size]
  }
  let [flare, nano] = ['gpt-image-2.6-flare', 'gemini-nano-banana-3']
  equal(await drawn(flare, '2400x3040'), [flare, 'medium', '2400x3040'])
  equal(await drawn(nano, '2400x3040'), [nano, 'medium', '1792x2304'])
  equal(await drawn(nano, '1808x2288'), [nano, 'medium', '1792x2272'])
  equal(await drawn(nano, '2560x1600'), [nano, 'medium', '2560x1600'])
})

test('a session is refused past its budget, and another is not', async () => {
  let { as } = await setup()
  for (let i = 0; i < 4; i++) await as({})
  await throws(() => as({}), 'spent $6.00 of its $5.00')
  await as({}, true)
  await as({ budget: 40 })
})

test('a session proofs a few on the default budget, more on one it names', async () => {
  let { as } = await setup()
  for (let i = 0; i < 4; i++) await as({ proof: true, budget: 40 })
  let { as: fresh } = await setup()
  for (let i = 0; i < 3; i++) await fresh({ proof: true })
  await throws(() => fresh({ proof: true }), 'drew 3 pictures at full quality')
})

test('a proof at a size below the model minimum is grown to it, keeping its shape', async () => {
  let { as, asked } = await setup()
  await as({ size: '512x512', proof: true })
  equal(asked.at(-1)?.input, {
    quality: 'max',
    size: '816x816',
    output_format: 'png',
  })
})

test('out is readied before anything is paid: its folder made, a taken path refused', async () => {
  let { as, asked, dir } = await setup()
  let out = `${dir}/new/deep/kite.png`
  await as({ out })
  equal((await Deno.stat(out)).size, 1)
  await throws(() => as({ out }), 'out already exists')
  await throws(
    () => as({ out: `${out}/in-a-file.png` }),
    "can't make the folder",
  )
  equal(asked.length, 1)
})
