// Every tool reference takes an id or a name through the same input boundary.
import { equal, test, throws } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import {
  type Comp,
  graph,
  mint,
  type NamedTool,
  referenced,
  Refused,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { unnamed } from '@yaks/id'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { kernelDoc } from '@yaks/kernel'
import { aliasDoc, aliases } from '@yaks/alias'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { CallError, resolved, validated } from './args.ts'

test('a selected graph resolves its own tool references', async () => {
  let vocab = loadVocab([kernelDoc, docDoc])
  let g = graph({ storage: ram(vocab), vocab })
  let tool: NamedTool = {
    name: 'scoped_edit',
    description: '',
    scope: ['space'],
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', ref: 'doc' },
        space: { type: 'string' },
      },
    },
    run: () => [],
  }
  let ask = { target: 'remote document', space: 'elsewhere' }
  equal(await resolved(tool, ask, g), ask)
  await assertRejects(
    () => resolved(tool, { target: ask.target }, g),
    CallError,
  )
})

test('argument validation refuses bad input and preserves a declaration defect', async () => {
  let tool: NamedTool = {
    name: 'count',
    description: 'Count',
    inputSchema: {
      type: 'object',
      properties: { count: { type: 'integer' } },
    },
    run: () => [],
  }
  let refusal = await throws(() => validated(tool, { count: 'many' }))
  equal(refusal instanceof CallError, true)
  equal((refusal as CallError).code, 'arguments')
  let broken = { ...tool, inputSchema: { $schema: 'unknown' } }
  let error = await throws(() => validated(broken, {}))
  equal(error instanceof Error && !(error instanceof CallError), true)
})

let vocab = loadVocab([kernelDoc, docDoc, keyDoc, aliasDoc, {
  $defs: {
    person: { component: true, properties: {} },
    filed: {
      component: true,
      properties: { assignee: { type: 'string', ref: 'entity' } },
    },
  },
}], [keyKeywords])

let named = async (
  count: number,
  shell = 'absent',
  alias = false,
  kind = 'person',
) => {
  let storage = ram(vocab)
  let g = graph({ vocab, storage, plugins: [keys(vocab), aliases()] })
  await g.apply([
    ...Array.from({ length: count }, (_, i) => ({
      entity: { eid: `person-${i + 1}` },
      person: {},
      doc: { title: 'Ada' },
    })),
    ...count ? [{ entity: { eid: 'other' }, doc: { title: 'Ada' } }] : [],
  ])
  if (alias) {
    await g.apply([{ entity: { eid: 'person-1' }, alias: { name: 'Ada' } }])
  }
  if (shell != 'absent') {
    await storage.tx((tx) => {
      tx.patch([{
        entity: { eid: 'Ada' },
        ...shell == 'live' ? { person: {} } : {},
      }])
      if (shell == 'deleted') tx.remove([{ eid: 'Ada' }])
    })
  }
  let tool: NamedTool = {
    name: 'person_read',
    description: 'Read a person by id or name',
    readOnly: true,
    inputSchema: { properties: { who: { type: 'string', ref: kind } } },
    run: () => [],
  }
  let ask = (who: string | string[], readOnly = true) =>
    resolved({ ...tool, readOnly }, { who }, g)
  return Object.assign(ask, { g })
}

for (
  let [outcome, count, refusal] of [
    ['one match', 1, ''],
    ['none', 0, 'Ada names no person'],
    ['several', 2, 'person-1'],
  ] as const
) {
  let ask = await named(count)
  test(`tool name resolution: ${outcome}`, async () => {
    for (let readOnly of [true, false]) {
      for (let who of ['Ada', ['Ada']]) {
        if (!refusal) {
          equal(await ask(who, readOnly), {
            who: Array.isArray(who) ? ['person-1'] : 'person-1',
          })
        } else {
          let error = await assertRejects(
            () => ask(who, readOnly),
            CallError,
            refusal,
          )
          if (count > 1) {
            equal(error.message.includes('person-2'), true)
            equal(error.message.includes('other'), false)
          }
        }
      }
    }
  })
}

for (let shell of ['empty', 'deleted']) {
  for (let alias of [false, true]) {
    let ask = await named(1, shell, alias)
    let live = await named(1, 'live', alias)
    await ask.g.apply([{ entity: { eid: 'other' }, doc: { title: 'Other' } }])
    let [task] = await ask.g.apply([{
      entity: { eid: '$task' },
      filed: { assignee: 'Ada' },
    }])
    let eid = mint()
    await ask.g.apply([{ entity: { eid }, person: {} }])
    await ask.g.apply([{ entity: { eid }, $delete: true }])
    test(`name resolution ignores ${shell} word eid before ${alias ? 'alias' : 'title'}`, async () => {
      for (let readOnly of [true, false]) {
        equal(await ask('Ada', readOnly), { who: 'person-1' })
      }
      equal(await referenced(ask.g, ['Ada'], 'person'), ['person-1'])
      equal((await ask.g.get([task.entity.eid]))[0].filed, {
        assignee: 'person-1',
      })
      // A live word identity still takes precedence; a deleted minted eid is
      // still readable by identity.
      equal(await live('Ada'), { who: 'Ada' })
      equal(await ask(eid), { who: eid })
    })
  }
}

for (let shell of ['absent', 'empty', 'deleted']) {
  let ask = await named(0, shell, false, 'entity')
  test(`a write refuses unresolved word refs with ${shell} identity`, async () => {
    let word = shell == 'absent' ? 'Nobodyhere' : 'Ada'
    let error = await assertRejects(() => ask(word), CallError)
    let failure = await assertRejects(
      async () =>
        await ask.g.apply([{
          entity: { eid: '$task' },
          filed: { assignee: word },
        }]),
      Refused,
    )
    equal([failure.message, error.message], [
      `filed.assignee takes an entity's id or name: ${unnamed(word)}`,
      `who takes an entity's id or name: ${unnamed(word)}`,
    ])
    equal(await ask.g.get(['Nobodyhere']), [])
    let applied = await ask.g.apply([
      { entity: { eid: '$person' }, person: {} },
      { entity: { eid: '$task' }, filed: { assignee: '$person' } },
    ])
    equal(
      (applied.find((b) => b.$alias == '$task')?.filed as Comp)?.assignee,
      applied.find((b) => b.$alias == '$person')?.entity.eid,
    )
  })
}

let shapes = await named(1)
let nested: NamedTool = {
  name: 'nested_refs',
  description: 'Resolve nested references',
  run: () => [],
  inputSchema: {
    properties: {
      group: {
        type: ['object', 'array'],
        properties: {
          members: {
            type: 'array',
            items: { type: ['string', 'null'], ref: 'person' },
          },
        },
      },
    },
  },
}
test('nested reference resolution preserves a valid array in an object-or-array schema', async () => {
  equal(await resolved(nested, { group: [] }, shapes.g), { group: [] })
})
test('reference arrays preserve null entries and the caller’s input', async () => {
  let args = { group: { members: ['Ada', null] } }
  equal(await resolved(nested, args, shapes.g), {
    group: { members: ['person-1', null] },
  })
  equal(args, { group: { members: ['Ada', null] } })
})

test('a name or id naming nothing of a kind says the forms it takes', async () => {
  let ask = await named(0)
  for (
    let [who, said] of [
      [
        'jeff/ada',
        'jeff/ada names no person: a person is named by a #… handle, its ' +
        'eid or its exact title',
      ],
      ['P-9', 'P-9 names no person'],
      ['#feedface', unnamed('#feedface', vocab)],
    ]
  ) {
    let error = await assertRejects(() => ask(who), CallError)
    equal(error.message, `who takes a person's id or name: ${said}`)
  }
})

test('a reference to a kind the store keeps none of says so, not an unknown component', async () => {
  let ask = await named(1, 'absent', false, 'project')
  await assertRejects(
    () => ask('Ada'),
    CallError,
    "who takes a project's id or name: Ada names no project: this store " +
      'keeps no project, so leave it out',
  )
})
