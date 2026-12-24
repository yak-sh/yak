import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { PENDING, project } from './project.ts'

for (let source of [undefined, 'ask']) {
  for (let anchor of [undefined, 'ask']) {
    test(`replay calls and results (source: ${source}, anchor: ${anchor})`, () => {
      let entries = [
        {
          entity: { eid: 'call' },
          call: {
            to: 'echo',
            id: 'item_0',
            args: {},
            ...source ? { source } : {},
          },
        },
        {
          entity: { eid: 'result' },
          result: { call: 'call' },
          content: { body: 'done' },
        },
      ]
      let items = project(entries, entries, new Map(), { anchor })
      assertEquals(items, [
        ...anchor && source == anchor ? [] : [{
          kind: 'call' as const,
          id: 'item_0',
          name: 'tool',
          args: '{}',
        }],
        {
          kind: 'result',
          id: 'item_0',
          output: 'From the tool (call item_0):\ndone',
        },
      ])
    })
  }
}

test("a reply's thought is the person's to read, never sent back to a model", () => {
  let entries = [
    { entity: { eid: 'a' }, entry: { seq: 1 }, content: { body: 'Hi' } },
    {
      entity: { eid: 'b' },
      entry: { seq: 2 },
      content: { body: 'They said hi.' },
      reasoning: {},
      output: {},
    },
    {
      entity: { eid: 'c' },
      entry: { seq: 3 },
      content: { body: 'Hello!' },
      output: {},
    },
  ]
  assertEquals(
    project(entries, entries, new Map()).map((i) => i.kind),
    ['user', 'assistant'],
  )
})

// Each request's items must open with the last request's, or the provider's
// cache finds nothing of it. `through` is where each ask's reading ended.
let requests = (entries: Bundle[]) =>
  entries.filter((b) => b.ask).map((ask) => {
    let end = entries.findIndex((b) =>
      b.entity.eid == (ask.ask as { through: string }).through
    )
    let seen = entries.slice(0, end + 1)
    return project(seen, seen, new Map(), { resultUpdatesAsUser: true })
  })
let transcriptOf = (rows: Record<string, unknown>[]) =>
  rows.map(({ eid, ...comps }, i) => ({
    entity: { eid },
    entry: { session: 's', seq: i + 1 },
    ...comps,
  })) as Bundle[]
let call = (id: string, source: string) => ({
  eid: id,
  call: { to: 'echo', id, args: {}, source },
  tool_async: {},
})
let pends = (id: string) => ({
  eid: `${id}-pending`,
  tool_progress: { call: id },
  content: { body: PENDING },
})
let lands = (id: string) => ({
  eid: `${id}-final`,
  result: { call: id },
  content: { body: id },
})
let ask = (eid: string, through: string) => ({ eid, ask: { through } })
let says = (source: string) => ({
  eid: `${source}-said`,
  output: { source },
  content: { body: source },
})

for (
  let [name, during] of [
    ['', []],
    [', and another Pending lands as it is asked', [pends('c')]],
  ] as const
) {
  test(`a request that ends on a Pending keeps its late results ahead of its reply${name}`, () => {
    let sent = requests(transcriptOf([
      { eid: 'in', content: { body: 'go' } },
      ask('ask1', 'in'),
      call('a', 'ask1'),
      pends('a'),
      ask('ask2', 'a-pending'),
      call('b', 'ask2'),
      call('c', 'ask2'),
      lands('a'),
      pends('b'),
      ...during,
      ask('ask3', 'b-pending'),
      says('ask3'),
      call('d', 'ask3'),
      lands('d'),
      ask('ask4', 'd-final'),
    ]))
    for (let i = 1; i < sent.length; i++) {
      assertEquals(sent[i].slice(0, sent[i - 1].length), sent[i - 1])
    }
  })
}
