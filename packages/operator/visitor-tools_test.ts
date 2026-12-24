import { type Bundle, mint, minted } from '@yaks/graph'
import { equal, match, ok, test, throws } from '@yaks/testing'
import type { VocabDoc } from '@yaks/vocab'
import { commandReply } from '@yaks/connector/app-command'
import { manifest } from '@yaks/platform/manifest'
import { visitorTools } from './visitor-tools.ts'

let words = manifest({
  $defs: {
    program: { properties: { program: { type: 'string' } } },
    author: { floor: 'person' },
    revision: { floor: 'editor' },
    index: { properties: { slug: { type: 'string', identity: true } } },
    publish: { tool: true, worker: '/publish' },
  },
  kinds: {
    program: { with: { doc: true } },
    credit: { is: ['program'], with: { author: true } },
    edit: { is: ['program', 'revision'] },
    letter: { is: ['program', 'deliver'] },
    index: {},
  },
})

let address = (eid: string) => `https://example.test/app/?id=${eid}`
let ctx = {
  session: mint(),
  call: { entity: { eid: mint() } },
  entries: () => Promise.resolve([]),
}
let visitor = (person: string | null, doc: VocabDoc = words) => {
  let rows: Bundle[] = []
  let who = { person, role: null }
  let tools = visitorTools(
    doc,
    'space/app',
    who,
    async (name, tool, _ctx, args) =>
      (await commandReply('space/app', who, name, tool, args, {
        apply: ({ entities }) => {
          rows.push(...entities)
          return Promise.resolve({
            entities: entities.map((b) => b.entity.eid),
            aliases: {},
          })
        },
        query: () => {
          throw new Error('Unexpected read')
        },
      })).text,
    address,
  )
  return { rows, tools }
}

test('even a repeated request naming another row creates a fresh, shareable program', async () => {
  let { tools: [add], rows } = visitor(null)
  let target = mint()
  let args = {
    title: 'Blink',
    program: target,
    alias: 'old',
    entity: { eid: target },
    revision: {},
    $actor: { by: mint() },
  }
  for (let i = 0; i < 2; i++) {
    let result = await add.run(args, ctx)
    let { eid } = rows[i].entity
    ok(minted(eid) && eid != target)
    equal(rows[i], {
      entity: { eid },
      doc: { title: 'Blink' },
      program: { program: target },
    })
    ok(typeof result == 'object' && result.text.includes(address(eid)))
    match(result, {
      with: {
        output: {
          source: ctx.call.entity.eid,
          value: { eid, link: address(eid) },
        },
      },
    })
  }
  ok(rows[0].entity.eid != rows[1].entity.eid)
})

test('the visitor can create a signed credit only when signed in', async () => {
  let guest = visitor(null)
  let reader = visitor(mint())
  for (let { tools } of [guest, reader]) {
    for (let tool of tools) {
      ok(tool.name == 'add_program' || tool.name == 'add_credit')
    }
  }
  equal(guest.tools.some((t) => t.name == 'add_credit'), false)
  let credit = reader.tools.find((t) => t.name == 'add_credit')!
  await throws(() => credit.run({}, ctx), 'title')
  equal(reader.rows, [])
  await credit.run({ title: 'Blink' }, ctx)
  ok(reader.rows[0].author)
  equal(visitor(mint(), { ...words, tools: false }).tools, [])
})
