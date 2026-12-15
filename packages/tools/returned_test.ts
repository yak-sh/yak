// A call that ends is marked so, and the calls still open are found without
// visiting the ones that ended: a call the runner answers wears `returned`,
// one answered before it did is marked by the mover, and the store's open-call
// query never visits the calls that ended.

import { line, sub } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { argsOf, type Bundle, graph, type Tool } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../sqlite/testing.ts'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { idDoc } from '@yaks/id/vocab'
import { callDoc, OPEN, runner, toolDoc, toolEid } from './mod.ts'
import { executionDerived } from './state.ts'
import { returnedRule } from './returned.ts'

let echo: Tool = {
  noun: 'example',
  verb: 'echo',
  description: 'Echo a value',
  inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
  run: (call) => [{
    entity: { eid: '$said' },
    content: { body: String(argsOf(call).value) },
    output: { source: call.entity.eid },
  }],
}

let world = () => {
  let vocab = loadVocab(
    [callDoc, toolDoc, kernelDoc, provenanceDoc, idDoc],
    [kernelKeywords],
  )
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: executionDerived(vocab) })
  s.install()
  let g = graph({ vocab, storage: s })
  let r = runner(g, { tools: [echo], report: () => {} })
  let open = async () =>
    (await g.read(line`${sub(OPEN)}&.execution.state=running`))
      .map((b) => b.entity.eid)
  // What the open-call query costs, in the virtual machine's steps.
  let cost = async () => {
    let before = steps()
    await open()
    return steps() - before
  }
  return { g, r, open, cost }
}

// Answered calls as a store kept them before the runner marked an ending:
// claimed, with a result beside them.
let legacy = (n: number, by: string): Bundle[] =>
  Array.from({ length: n }, () => {
    let call = crypto.randomUUID()
    return [
      { entity: { eid: call }, call: { to: toolEid('example_echo') } },
      { entity: { eid: call }, execution: { by } },
      { entity: { eid: crypto.randomUUID() }, result: { call } },
    ]
  }).flat()

test('a call the runner answers is marked returned and leaves the open calls', async () => {
  let { g, r, open } = world()
  await r.ensure()
  let call = crypto.randomUUID()
  await r.call({
    entity: { eid: call },
    call: { to: toolEid('example_echo'), args: { value: 'hi' } },
  })
  let [row] = await g.get([call])
  equal(!!row.returned, true)
  equal(await open(), [])
})

test('the mover marks calls answered before endings were marked, and the open calls cost nothing of them', async () => {
  let { g, r, open, cost } = world()
  await r.ensure()
  // Whoever holds the claims: any entity will do.
  let holder = toolEid('example_echo')
  let held = crypto.randomUUID()
  await g.apply([
    ...legacy(300, holder),
    { entity: { eid: held }, call: { to: toolEid('example_echo') } },
    { entity: { eid: held }, execution: { by: holder } },
  ])
  equal(await open(), [held])
  equal(await cost() > 10_000, true)
  let found = await g.read(returnedRule.find)
  let moves = (await Promise.all(found.map(async (row) => {
    let evidence = await g.read(
      line`.result.call=${row.entity.eid}&.created.at&.fields=created.at`,
    )
    return returnedRule.move(row, () => evidence)
  }))).flat()
  equal(moves.length, 300)
  await g.apply(moves, { trusted: true })
  equal(await g.read(returnedRule.find), [])
  equal(await open(), [held])
  await g.apply(
    legacy(300, holder).map((b) => b.execution ? { ...b, returned: {} } : b),
  )
  // Six hundred ended calls, and the query takes fewer steps than there are
  // calls: it never visits them.
  equal(await cost() < 600, true)
})
