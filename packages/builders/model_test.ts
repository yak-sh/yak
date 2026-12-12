import { assertEquals } from '@std/assert'
import { type Binding, type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolRow } from '@yaks/tools'
import { test } from '@yaks/testing'
import { modelTool, modelToolEid } from './model.ts'
import { ids, workshop } from './testing.ts'

let desk = async (
  binding: Binding = { entities: [], vars: {} },
  template = 'Make a sound',
  rows: Bundle[] = [],
) => {
  let vocab = workshop()
  let g = graph({ storage: ram(vocab), vocab })
  let call: Bundle = {
    entity: { eid: 'model-call' },
    call: {
      to: modelToolEid(),
      args: {
        key: 'one-attempt',
        binding,
        template,
        using: { model: ids.model },
      },
    },
  }
  let tool = modelTool()
  await g.apply([
    toolRow(tool),
    { entity: { eid: ids.model }, model: { name: 'builder-test' } },
    call,
    ...rows,
  ])
  return { g, call, tool }
}

test('replaying a model builder call keeps one session and its prompt', async () => {
  let { g, call, tool } = await desk()
  // Two reads before either commits still produce the same durable work.
  let [first, racing] = await Promise.all([
    tool.run(call, g),
    tool.run(call, g),
  ])
  assertEquals(racing, first)
  await g.apply(first)
  await g.apply(racing)
  let sessions = await g.read('.session&*')
  let entries = await g.read('.entry&*')
  assertEquals(sessions.length, 1)
  assertEquals(entries.length, 1)
  assertEquals(await tool.run(call, g), [])
  assertEquals(await g.read('.session&*'), sessions)
  assertEquals(await g.read('.entry&*'), entries)
})

test('replaying a legacy model builder call keeps its recorded session', async () => {
  let { g, call, tool } = await desk()
  await g.apply([
    { entity: { eid: 'old-session' }, session: { source: call.entity.eid } },
    {
      entity: { eid: 'old-prompt' },
      entry: { session: 'old-session', seq: 1 },
      content: { body: 'Original request' },
    },
  ])
  let before = await g.read('.session|.entry&*')
  assertEquals(await tool.run(call, g), [])
  assertEquals(await g.read('.session|.entry&*'), before)
})

test('a template sends named images and image lists as handles in prompt order', async () => {
  let art = (n: string, media_type: string): Bundle => {
    let address = n.repeat(64)
    return {
      entity: { eid: address },
      artifact: { address, media_type, size: 1 },
    }
  }
  let [sheet, page, pdf, one, two] = [
    art('a', 'image/png'),
    art('b', 'image/webp'),
    art('c', 'application/pdf'),
    art('d', 'image/jpeg'),
    art('e', 'image/png'),
  ]
  let vars = {
    sheet: sheet.entity.eid,
    page: page.entity.eid,
    pdf: pdf.entity.eid,
    photos: [two.entity.eid, one.entity.eid],
  }
  let { g, call, tool } = await desk(
    { entities: [], vars },
    'Draw $photos like $sheet with $pdf',
    [sheet, page, pdf, one, two],
  )
  let rows = await tool.run(call, g)
  await g.apply(rows)
  let entries = await g.read('.entry&.order=entry.seq&*')
  assertEquals(
    entries.map((row) => [
      (row.entry as Comp).seq,
      (row.content as Comp).body,
      row.attachment,
    ]),
    [
      [1, '@4', { artifact: vars.photos[0], audience: 'model' }],
      [2, '@5', { artifact: vars.photos[1], audience: 'model' }],
      [3, '@1', { artifact: vars.sheet, audience: 'model' }],
      [4, 'Draw ["@4","@5"] like @1 with @3\n\nInputs: (none)\n', undefined],
    ],
  )
})
