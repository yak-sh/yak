// Who a step's author is: whoever last changed what it does, never whoever
// merely made it or retitled it, and never the host's word once a person
// changes it.
import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { rousing, tick } from '@yaks/wake'
import { workflows } from './mod.ts'
import { vocab } from './testing.ts'

let g = graph({ vocab, storage: ram(vocab), plugins: [workflows()] })
await g.apply(
  ['ada', 'bea'].map((eid) => ({ entity: { eid }, person: {} })),
  { trusted: true },
)
let step = { match: '$o .order', write: [], when: 'commit' }
let by = (who: string, b: Bundle) => g.apply([{ ...b, $actor: { by: who } }])
let held = async (eid: string) => {
  let [{ step }] = await g.get([eid], ['step'])
  let { author, shipped } = step as Comp
  return [author ?? null, shipped ?? null]
}

let changes: [string, Comp, string][] = [
  ['its write', { step: { write: [{ entity: { eid: '$n' } }] } }, 'bea'],
  ['its match', { step: { match: '$o .note' } }, 'bea'],
  ['its schedule', { wake: { at: '2030-01-01T00:00:00.000Z' } }, 'bea'],
  ['its title', { doc: { title: 'Ship it' } }, 'ada'],
  ['nothing, saying it again', { step }, 'ada'],
]
for (let [what, comps, author] of changes) {
  test(`a step ada wrote is ${author}'s once bea changes ${what}`, async () => {
    let eid = `ada-${what}`
    await by('ada', { entity: { eid }, step })
    await by('bea', { entity: { eid }, ...comps })
    equal(await held(eid), [author, null])
  })
}

test('the host ships a step, and a person who changes it makes it theirs', async () => {
  await g.apply(
    [{ entity: { eid: 'ours' }, step: { ...step, shipped: true } }],
    {
      trusted: true,
    },
  )
  await g.apply([{
    entity: { eid: 'ours' },
    wake: { at: '2030-01-01T00:00:00.000Z' },
  }], { trusted: true })
  equal(await held('ours'), [null, true])
  await by('bea', { entity: { eid: 'ours' }, step: { match: '$o .note' } })
  equal(await held('ours'), ['bea', null])
})

// yak.sh's graph signs what nobody signed as its own process.
test("a step stays its author's when its wake fires", async () => {
  let own = graph({
    vocab,
    storage: ram(vocab),
    actor: { via: 'process' },
    plugins: [workflows()],
  })
  await own.apply(
    ['ada', 'process'].map((eid) => ({ entity: { eid }, person: {} })),
    { trusted: true },
  )
  let at = Date.parse('2030-01-01T00:00:00.000Z')
  await own.apply([{
    entity: { eid: 's' },
    step,
    wake: { at: new Date(at).toISOString(), every: '1h' },
    $actor: { by: 'ada' },
  }])
  equal((await tick(own, at)).fired.length, 1)
  equal(((await own.get(['s'], ['step']))[0].step as Comp).author, 'ada')
})

test("a step stays its author's when a write rouses its wake", async () => {
  let own = graph({
    vocab,
    storage: ram(vocab),
    actor: { via: 'process' },
    plugins: [workflows()],
  })
  await own.apply(
    ['ada', 'process'].map((eid) => ({ entity: { eid }, person: {} })),
    { trusted: true },
  )
  await own.apply([{
    entity: { eid: 's' },
    step,
    wake: { while: [{ match: '.order', every: '1h' }] },
    $actor: { by: 'ada' },
  }])
  let wrote = await own.apply([{ entity: { eid: 'o' }, order: {} }])
  equal((await rousing(own).wrote(wrote)).roused.length, 1)
  equal(((await own.get(['s'], ['step']))[0].step as Comp).author, 'ada')
})

for (let said of [{ shipped: true }, { author: 'ada' }]) {
  test(`a person may not say a step's ${Object.keys(said)[0]}`, async () => {
    await throws(
      () => by('bea', { entity: { eid: 'x' }, step: { ...step, ...said } }),
      'server-owned',
    )
  })
}
